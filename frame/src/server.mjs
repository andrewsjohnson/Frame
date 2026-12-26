import { mount, normalize, recoverResource } from './machine.mjs'
import { resourceSnapshot, readRecoverable, resourceFailure } from './resources.mjs'
import { emitCSS, styleAttributes } from './design.mjs'
import { drawImage, drawLink, drawTable, drawTableRow, drawTime } from './controls.mjs'

// One request per page render. A key identifies a typed call, never a user
// or a session. Neither resolved values nor in-flight work survive the request.
export function createServerRequest(graph, options = {}) {
  const { server, client, roots } = graph
  const calls = new Map()
  const signal = options.signal ?? new AbortController().signal
  const sources = options.sources ?? {}
  let count = 0
  const check = () => {
    if (signal.aborted) throw signal.reason ?? new Error('Render cancelled')
  }
  const provider = (name) => (Object.hasOwn(sources, name) ? sources[name] : undefined)
  const key = (d, args) => JSON.stringify([d.value.name, d.contract ?? null, args])

  // A host may ignore its signal. Stop waiting even then. Share one abort
  // listener across parallel reads, removing it when no work is in flight.
  const waiting = new Set()
  function cancel() {
    for (const reject of waiting) reject(signal.reason ?? Error('Render cancelled'))
    waiting.clear()
  }
  function cancellable(task) {
    if (!options.signal) return task
    return new Promise((resolve, reject) => {
      if (!waiting.size) signal.addEventListener('abort', cancel, { once: true })
      waiting.add(reject)
      task.then(resolve, reject).finally(() => {
        waiting.delete(reject)
        if (!waiting.size) signal.removeEventListener('abort', cancel)
      })
    })
  }

  function read(program, decl, args) {
    check()
    const source = decl.value.name
    const id = key(decl, args)
    if (calls.has(id)) return calls.get(id)
    if (calls.size >= 512) throw Error('Frame server render exceeds 512 reads')
    const validateResult = (raw) => normalize(program, decl.result, raw)
    const context = {
      signal,
      source,
      resource: decl.name,
      id: Symbol(decl.name),
      refresh: false,
      validateResult
    }
    const promise = cancellable(
      Promise.resolve().then(async () => {
        check()
        const fn = provider(source)
        options.onRead?.({ source, args, resource: decl.name })
        try {
          if (typeof fn !== 'function') throw Error('No server provider for ' + source)
          const raw = decl.recover
            ? await readRecoverable(
                decl,
                (ctx) => fn(args, ctx),
                context,
                (t, v) => normalize(program, t, v),
                options.resourceClock
              )
            : await fn(args, context)
          check()
          return { args, value: { tag: 'Ready', values: [validateResult(raw)] } }
        } catch (err) {
          check()
          if (decl.recover) {
            const value = resourceFailure(err, decl, (d, reason) => recoverResource(program, d, reason))
            if (value.tag === 'Ready') return { args, value, fallback: true }
          }
          options.onError?.(err, { source, resource: decl.name })
          // A provider message may contain database details. Never put it
          // in either the HTML fallback or serialized client props.
          return { args, value: { tag: 'Failed', values: ['Request failed'] } }
        }
      })
    )
    calls.set(id, promise)
    return promise
  }

  // Evaluate a component with no timers, subscriptions or writes. Resolve
  // independent reads together. A derived argument can depend on a prior
  // resource, so recompute it before scheduling the next wave.
  function begin(program, name, props) {
    check()
    if (++count > 512) throw Error('Frame server render exceeds 512 components')
    const definition = program.components.find((c) => c.name === name)
    if (!definition || definition.react) throw Error('Unknown Frame component ' + name)
    const fields = definition.fields.filter((f) => f.k === 'resource')
    const resolved = Object.create(null)
    function evaluate() {
      const m = mount(program, {
        name,
        props,
        restoreResources: true,
        previous: { resources: resolved },
        deferResources: true
      })
      try {
        return m.getSnapshot()
      } finally {
        m.dispose()
      }
    }
    const initial = evaluate()
    async function settle() {
      let state = initial
      check()
      const pending = new Set(fields)
      const deferred = new Set()
      while (pending.size) {
        const names = new Set([...pending].map((d) => d.name))
        function waits(field, dependencies, visited = new Set()) {
          if (visited.has(field)) return false
          visited.add(field)
          return state.metrics[field]?.reads.some((path) => {
            const first = path.split('.')[0]
            return dependencies.has(first) || waits(first, dependencies, visited)
          })
        }
        const wave = [...pending].filter((d) => !waits(d.name, names))
        if (!wave.length) throw Error('Cyclic Frame resource dependencies')
        await Promise.all(
          wave.map(async (d) => {
            // A missing public provider defers this read to the browser.
            // Don't issue dependent requests with its Loading placeholder.
            if (
              program === client &&
              (typeof provider(d.value.name) !== 'function' || waits(d.name, deferred))
            )
              deferred.add(d.name)
            else resolved[d.name] = await read(program, d, state.resources[d.name].args)
            pending.delete(d)
          })
        )
        check()
        state = evaluate()
      }
      return state
    }
    return { initial, fields, settle }
  }
  function component(name, inputs = {}) {
    return begin(server, name, inputs)
  }
  async function island(name, inputs = {}) {
    if (!roots.includes(name)) throw Error('Unknown Frame client entry')
    const definition = client.components.find((d) => d.name === name)
    // Only declared data inputs cross the boundary. Optional defaults are
    // evaluated inside the receiving module, never serialized as code.
    const data = Object.fromEntries(
      definition.params
        .filter((p) => Object.hasOwn(inputs, p.name))
        .map((p) => {
          if (/^(?:View\??|Paths|Action(?:<.*>)?|Binding<.*>|Style<.*>|\(.*)$/.test(p.type))
            throw TypeError('Cannot transfer ' + p.type + ' to a client component')
          return [p.name, normalize(client, p.type, inputs[p.name])]
        })
    )
    const seen = new Map()
    async function visit(componentName, props) {
      const job = begin(client, componentName, props)
      const state = await job.settle()
      for (const d of job.fields) {
        const result = state.resources[d.name]
        const row = resourceSnapshot(d, result)
        if (row) seen.set(key(d, result.args), row)
      }
      const jobs = []
      function descend(nodes) {
        for (const v of nodes) {
          if (v.react) continue // The external React host controls its JSX.
          if (v.component) jobs.push(visit(v.kind, v.args))
          else descend(v.children)
        }
      }
      descend(state.view)
      await Promise.all(jobs)
    }
    await visit(name, data)
    check()
    // Stable ordering regardless of which sibling finished first.
    const resources = [...seen.keys()].sort().map((id) => seen.get(id))
    return { name, inputs: data, resources }
  }
  return {
    component,
    island,
    get reads() {
      return calls.size
    }
  }
}

// React's renderer owns the transport. Async server children suspend under
// independent boundaries. No hooks or React DOM imports run in this module.
export function createServerPage(React, graph, Island, options = {}) {
  const h = React.createElement
  const { server, roots } = graph
  if (!server.entry) throw Error('A server component must be the Frame entry')
  if (roots.length && !Island) throw Error('Expected a React client entry')
  async function Await({ load }) {
    return await load()
  }
  function fallback() {
    return h('span', { role: 'status' }, options.loadingLabel ?? 'Loading…')
  }
  function suspend(key, placeholder, load) {
    return h(React.Suspense, { key, fallback: placeholder }, h(Await, { load }))
  }
  return function FramePage(inputs = {}) {
    const request = createServerRequest(graph, options)
    const design = server.design
    function draw(v, loading = false, inline = false) {
      const key = v.kind + ':' + v.id + ':' + (v.key ?? '')
      if (v.component) {
        if (loading) return null
        if (roots.includes(v.kind)) {
          return suspend(key, fallback(), async () => {
            const props = await request.island(v.kind, v.args)
            return h(Island, props)
          })
        }
        return section(v.kind, v.args, key)
      }
      const attrs = styleAttributes(
        design,
        v.appearance,
        v.skin ?? (v.mode ? design?.primary : null),
        v.mode
      )
      attrs.key = key
      attrs.className = 'frame-' + v.kind.toLowerCase() + (attrs.className ? ' ' + attrs.className : '')
      if (v.mode) attrs['data-frame-mode'] = v.mode
      if (v.skin) attrs['data-frame-theme'] = v.skin
      if (v.part) attrs['data-frame-part'] = v.part
      if (!design && v.args.gap != null) attrs.style.gap = v.args.gap
      switch (v.kind) {
        case 'Title':
          return h('h' + (v.args.level ?? 2), attrs, v.args.text)
        case 'Text':
          return h('span', attrs, v.args.text)
        case 'ErrorText':
          return h('span', { ...attrs, role: 'alert' }, v.args.text)
        case 'Spinner':
          return h('span', { ...attrs, role: 'status' }, v.args.label ?? 'Loading…')
        case 'Link':
          return drawLink(h, v, attrs, options.Link, (node) => draw(node, loading, true))
        case 'Image':
          return drawImage(h, v.args, attrs)
        case 'Time':
          return drawTime(h, v.args, attrs)
        case 'Row':
        case 'Grid':
        case 'Column':
          return h(
            inline ? 'span' : 'div',
            attrs,
            v.children.map((node) => draw(node, loading, inline))
          )
        case 'Table':
          return drawTable(h, v, attrs, undefined, (row) => draw(row, loading, false))
        case 'TableRow':
          return drawTableRow(h, v, attrs, undefined, (cell) => draw(cell, loading, false))
        default:
          throw Error('Unsupported Frame server view ' + v.kind)
      }
    }
    function section(name, props, key) {
      const job = request.component(name, props)
      const body = (s, loading = false) =>
        h(
          'div',
          { key, className: 'frame-component', 'data-frame': name },
          s.view.map((v) => draw(v, loading))
        )
      if (!job.fields.length) return body(job.initial)
      return suspend(key, body(job.initial, true), async () => body(await job.settle()))
    }
    const classes = design ? design.scope + '-root ' + design.scope + '-t-' + design.primary : undefined
    return h(
      'div',
      { 'data-frame-server': server.entry, className: classes },
      options.stylesheet === false
        ? null
        : h('style', { 'data-frame-css': server.entry }, emitCSS(server)),
      section(server.entry, inputs, 'root')
    )
  }
}
