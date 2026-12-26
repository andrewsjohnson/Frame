import { FrameError } from './parser.mjs'
import { mount, equal } from './machine.mjs'
import { createResourceCache } from './pool.mjs'
import { checkTests, plainSpaces } from './test-syntax.mjs'
// prettier-ignore
import { nextSort, pagerParts, readerText, rowIds, rowSelectLabel, toggleRow, toggleRows } from './controls.mjs'
import { timeBuiltins } from './time.mjs'

const pickers = {
  date: { shape: /^\d{4}-\d\d-\d\d$/, read: timeBuiltins.toDate, example: '"2026-03-08"' },
  time: { shape: /^\d\d:\d\d(:\d\d)?$/, read: timeBuiltins.toTimeOfDay, example: '"14:30"' },
  datetime: {
    shape: /^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d)?$/,
    read: timeBuiltins.toDateTime,
    example: '"2026-03-08T14:30"'
  }
}
export { parseTests, checkTests } from './test-syntax.mjs'

// Yield one turn so every promise continuation (including shared reads and
// follow-up invalidations) runs before the next observation. This never
// advances Frame time or relies on a fixed number of promise continuations.
function settle() {
  return new Promise((done) => {
    const { port1, port2 } = new MessageChannel()
    port1.onmessage = () => {
      port1.close()
      port2.close()
      done()
    }
    port2.postMessage(0)
  })
}
function clock(start = 0) {
  const queue = new Map()
  let now = start,
    serial = 0
  return {
    now: () => now,
    elapsed: () => now - start,
    setTimeout(run, ms = 0) {
      const id = ++serial
      queue.set(id, { id, run, at: now + ms })
      return id
    },
    clearTimeout(id) {
      queue.delete(id)
    },
    async advance(ms, refresh) {
      const target = now + ms
      for (let count = 0; ; count++) {
        refresh()
        let next
        // Map insertion order breaks ties at the same virtual instant.
        for (const task of queue.values())
          if (task.at <= target && (!next || task.at < next.at)) next = task
        if (!next) break
        if (count >= 4096) throw Error('Too many scheduled reads in one test step')
        queue.delete(next.id)
        now = next.at
        next.run()
        await settle()
      }
      now = target
    }
  }
}
// The controls a program can turn off.
const switchable = ['Button', 'Select', 'TextField', 'Toggle', 'Slider', 'Palette']
function show(value) {
  const s = value === null ? 'none' : String(JSON.stringify(value))
  return s.length > 210 ? s.slice(0, 207) + '…' : s
}
// Some words on a Time are written only by a browser, from the present moment
// and the reader's zone. A test supplies both, so it sees what a reader would.
const readerWords = (node, reader) =>
  node.kind === 'Time' && node.args.text === null
    ? readerText(node.args, reader.now(), reader.zone)
    : node.args.text
function describe(node, reader) {
  const { kind, args } = node
  const label =
    (kind === 'Time' ? plainSpaces(readerWords(node, reader)) : args.text) ??
    args.label ??
    args.alt ??
    (kind === 'Spinner' ? 'Loading…' : undefined)
  return {
    kind,
    label,
    ...(switchable.includes(kind) ? { enabled: args.enabled !== false } : {})
  }
}
function display({ kind, label, enabled }) {
  return (
    kind +
    '(' +
    (label === undefined ? '' : show(label)) +
    ')' +
    (enabled === false ? ' [disabled]' : '')
  )
}

// A minimal host for the same checked widget tree used by the React renderer.
// A keyed child keeps its machine until its view key disappears. Slot contents
// continue to forward their bindings and events to the original owner.
function tree(ir, options) {
  const instances = new Map()
  let stubReact = false
  let dirty = true,
    root,
    widgets = []
  function create(name, props, path) {
    if (instances.size >= 512) throw Error('Too many mounted components')
    const m = mount(ir, { ...options, name, props, instancePath: path })
    instances.set(path, m)
    m.subscribe(() => {
      dirty = true
    })
    return m
  }
  function refresh() {
    if (!dirty) return
    const visible = new Set(['root'])
    widgets = []
    function visit(nodes, owner, base) {
      for (const v of nodes) {
        if (v.react && stubReact) continue
        if (v.react)
          throw Error(
            'Tests need a Frame view. React control ' +
              v.hostName +
              ' requires a React host. To omit host components, append stub react to mount.'
          )
        if (v.slot || v.component) {
          const path = base + JSON.stringify([v.kind, v.id, v.key])
          if (v.slot) {
            visit(v.slot.nodes ?? [], v.slot.owner, path)
            continue
          }
          visible.add(path)
          const child = instances.get(path)
          if (child) child.setProps(v.args)
          const m = child ?? create(v.kind, v.args, path)
          visit(m.getSnapshot().view, m, path)
        } else {
          const item = { node: v, owner, ...describe(v, options.reader) }
          widgets.push(item)
          // A field's own error reads as error text, straight after the field.
          if (['TextField', 'Select'].includes(v.kind) && v.args.error) {
            const node = { kind: 'ErrorText', args: { text: v.args.error }, children: [] }
            widgets.push({ node, owner, ...describe(node, options.reader) })
          }
          // A pager reads as its two buttons and the page between them.
          if (v.kind === 'Pager') {
            const x = pagerParts(v.args)
            const part = (kind, args) => {
              const node = { kind, args, children: [] }
              widgets.push({ node, owner, ...describe(node, options.reader) })
            }
            const go = (to) => () => owner.bind(v.args.value.path, to)
            part('Button', { label: x.previous, enabled: x.page > 1, onPress: go(x.page - 1) })
            part('Text', { text: x.status })
            part('Button', { label: x.next, enabled: x.page < x.pages, onPress: go(x.page + 1) })
          }
          // A header that sorts reads as a button with the column's name.
          if (v.kind === 'Table')
            for (const [i, col] of (v.args.cols ?? []).entries()) {
              if (!col.sort) continue
              const onPress = () => {
                const next = nextSort(v.args, col.sort)
                owner.bind(v.args.sort.path, next.by)
                owner.bind(v.args.descending.path, next.down)
              }
              const node = { kind: 'Button', args: { label: v.args.headers[i], onPress }, children: [] }
              widgets.push({ node, owner, ...describe(node, options.reader) })
            }
          // A checkbox that chooses rows reads as a button with its name.
          const chooser = (label, next) => {
            const onPress = () => owner.bind(v.args.selected.path, next())
            const node = { kind: 'Button', args: { label, onPress }, children: [] }
            widgets.push({ node, owner, ...describe(node, options.reader) })
          }
          if (v.kind === 'Table' && v.args.selected)
            chooser(v.args.selectAllLabel ?? 'Select all rows', () =>
              toggleRows(v.args.selected.value, rowIds(v.children))
            )
          if (v.kind === 'TableRow' && v.args.selected)
            chooser(rowSelectLabel(v), () => toggleRow(v.args.selected.value, v.args.id))
          const start = widgets.length
          visit(v.children, owner, base)
          if (['Button', 'Link'].includes(v.kind) && v.children.length)
            item.label = widgets
              .slice(start)
              .map((w) => w.label)
              .filter(Boolean)
              .join(' ')
        }
      }
    }
    visit(root.getSnapshot().view, root, 'root')
    for (const [path, m] of instances)
      if (!visible.has(path)) {
        instances.delete(path)
        m.dispose()
      }
    dirty = false
  }
  // Materialize the view the test just saw. Never retain a live machine,
  // action, slot owner or writable binding for playback.
  function capture() {
    function copy(nodes, base) {
      return nodes
        .filter((v) => !v.react)
        .map((v) => {
          const { kind, id, key, site, part, appearance, skin, mode } = v
          const path = base + JSON.stringify([kind, id, key])
          if (v.slot) return { kind, id, key, args: {}, slot: { nodes: copy(v.slot.nodes ?? [], path) } }
          if (v.component) {
            const sub = instances.get(path).getSnapshot()
            return { kind, id, key, args: {}, recorded: true, children: copy(sub.view, path) }
          }
          const { onPress, onSubmit, ...args } = v.args
          // A field's value is a live binding. A Time's is the moment itself.
          if (args.value && typeof args.value === 'object') args.value = { value: args.value.value }
          // Record the words this run saw, so a replay never asks its own clock.
          if (kind === 'Time') args.text = readerWords(v, options.reader)
          return {
            kind,
            id,
            key,
            site,
            part,
            appearance,
            skin,
            mode,
            args,
            children: copy(v.children, base)
          }
        })
    }
    return copy(root.getSnapshot().view, 'root')
  }
  return {
    capture,
    start(step) {
      stubReact = !!step.stubReact
      root = create(step.name, step.args, 'root')
    },
    get root() {
      return root.getSnapshot()
    },
    get widgets() {
      return widgets
    },
    refresh,
    // Relative words change as time passes, with no change in the program.
    touch() {
      dirty = true
    },
    dispose() {
      for (const m of instances.values()) m.dispose()
      instances.clear()
    }
  }
}

async function runCase(ir, item, trace, signal) {
  // A case starts at the Unix epoch, read in UTC, unless its mount says otherwise.
  const opening = item.steps.find((s) => s.k === 'mount')
  const reader = { zone: opening?.zone ?? 'UTC', now: () => time.now() }
  const time = clock(opening?.now ? Date.parse(opening.now) : 0),
    calls = [],
    handles = new Map(),
    mutations = [],
    steps = []
  let assertions = 0,
    current = item,
    error,
    hostError
  const issue = (message, code = 'R1300', hint = '') => {
    throw new FrameError(code, message, current.at, hint)
  }
  function adapter(decl) {
    return (args, ctx) =>
      new Promise((resolve, reject) => {
        calls.push({
          name: decl.name,
          args,
          signal: ctx.signal,
          fail: ctx.fail,
          write: !!decl.mutation,
          typed: !!decl.failureType,
          resolve,
          reject
        })
      })
  }
  const registry = (write) =>
    Object.fromEntries(
      ir.sources
        .filter((s) => !!s.mutation === write && s.placement !== 'server')
        .map((d) => [d.name, adapter(d)])
    )
  // Every case starts with an independent seed.
  let seed = 1
  const app = tree(ir, {
    reader,
    capabilities: {
      time: time.now,
      random: () => {
        seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
        return seed / 4294967296
      }
    },
    resourceCache: createResourceCache({ now: time.now }),
    resourceClock: time,
    focusTarget: {},
    sources: registry(false),
    actions: registry(true),
    onError: (e) => {
      hostError = e
    },
    onMutation: (e) => mutations.push(e),
    store: {
      write() {
        hostError = Error('store.write requires a storage host. Test a typed server action instead.')
        throw hostError
      }
    }
  })
  function widget(step) {
    const same = app.widgets.filter((w) => w.kind === step.widget)
    const matches = same.filter((w) => step.label === undefined || w.label === step.label)
    const expected = display({ kind: step.widget, label: step.label })
    if (step.mode === 'absent') {
      if (matches.length) issue('Expected no ' + expected + ', found ' + matches.length, 'R1301')
    } else if (!matches.length) {
      issue(
        'Expected ' +
          expected +
          ', found ' +
          (same.slice(0, 4).map(display).join(', ') || 'no ' + step.widget),
        'R1301'
      )
    } else if (step.mode !== 'present') {
      if (matches.length !== 1) issue('Expected one ' + expected + ', found ' + matches.length, 'R1302')
      if (matches[0].enabled !== (step.mode === 'enabled'))
        issue(
          'Expected ' +
            step.mode +
            ' ' +
            expected +
            ', found ' +
            (matches[0].enabled ? 'enabled' : 'disabled'),
          'R1301'
        )
    }
  }
  function expect(s) {
    assertions++
    if (s.kind === 'widget') return widget(s)
    const actual =
      s.kind === 'calls'
        ? calls.filter((c) => c.name === s.name).length
        : s.kind === 'signal'
          ? handles.get(s.name).signal.aborted
          : s.kind === 'state'
            ? app.root.state[s.name]
            : app.root.status[s.name][s.field]
    const label =
      s.kind === 'calls'
        ? 'calls to ' + s.name
        : s.name.replace('$', '.') + (s.field ? '.' + s.field : '')
    if (!equal(actual, s.value))
      issue('Expected ' + label + ' to be ' + show(s.value) + ', found ' + show(actual), 'R1301')
  }
  async function act(s) {
    const kind = { press: 'Button', enter: 'TextField', choose: 'Select' }[s.k]
    const choices = app.widgets.filter((w) => w.kind === kind)
    const matches = choices.filter((w) => w.label === s.label)
    if (matches.length !== 1)
      issue(
        'Expected one ' + kind + ' labeled ' + show(s.label) + ', found ' + matches.length,
        'R1302',
        choices.length
          ? 'Visible labels include ' +
              choices
                .slice(0, 6)
                .map((x) => show(x.label))
                .join(', ')
          : 'No ' + kind + ' is visible.'
      )
    const { node, owner, enabled } = matches[0]
    const args = node.args
    if (kind === 'Select') {
      if (!enabled) issue('Cannot choose from disabled Select(' + show(s.label) + ')', 'R1302')
      // Offer what a person sees, including the entry that clears the field.
      const offered = [
        ...(args.clearable ? [{ value: null, text: args.placeholder ?? 'None' }] : []),
        ...args.choices
      ]
      const found = offered.filter((choice) => choice.text === s.value)
      if (found.length !== 1)
        issue(
          'Expected one option ' + show(s.value) + ' in ' + show(s.label) + ', found ' + found.length,
          'R1302',
          'Options include ' +
            offered
              .slice(0, 6)
              .map((choice) => show(choice.text))
              .join(', ')
        )
      owner.bind(args.value.path, found[0].value)
    } else if (kind === 'TextField') {
      if (!enabled) issue('Cannot enter into disabled TextField(' + show(s.label) + ')', 'R1302')
      if (args.lines == null && /[\r\n]/.test(s.value))
        issue('This TextField accepts a single line', 'R1302', 'Set lines on the field to accept more.')
      // A browser's date and time pickers give complete text or none at all,
      // so a test cannot enter what a person could not.
      const picker = pickers[args.kind]
      if (picker && s.value !== '' && !(picker.shape.test(s.value) && picker.read(s.value)))
        issue(
          'A ' + args.kind + ' field gives text such as ' + picker.example + ', or none',
          'R1302',
          'Enter "" for a field that is empty or not yet complete.'
        )
      if (args.maxLength != null && [...s.value].length > args.maxLength)
        issue(
          'TextField(' + show(s.label) + ') takes at most ' + args.maxLength + ' characters',
          'R1302'
        )
      // "enter" replaces the field and commits it, including blur-only edits.
      if (!args.commitOnBlur || !args.required || s.value.trim()) owner.bind(args.value.path, s.value)
    } else {
      if (!enabled) issue('Cannot press disabled Button(' + show(s.label) + ')', 'R1302')
      const event = args.onPress
      // Do not await the action. Its reply may be released by a later step.
      Promise.resolve(typeof event === 'function' ? event() : owner.dispatch(event)).catch((e) => {
        hostError = e
      })
      await settle()
    }
  }
  function take(step) {
    const available = calls.filter((c) => !c.handle && !c.signal.aborted && c.name === step.name)
    const call = available.find((c) => equal(c.args, step.args))
    if (!call)
      issue(
        'Expected pending ' +
          step.name +
          ' ' +
          show(step.args) +
          ', found ' +
          (available
            .slice(0, 4)
            .map((c) => show(c.args))
            .join(', ') || 'none'),
        'R1303',
        'Check the arguments or advance the virtual clock through the debounce window.'
      )
    call.handle = step.handle
    handles.set(step.handle, call)
  }
  async function answer(step) {
    const call = handles.get(step.handle)
    call.done = true
    const { value } = step
    if (call.write)
      call.resolve(
        step.k === 'resolve'
          ? { ok: true, value }
          : call.typed
            ? { ok: false, failure: value }
            : { ok: false, error: value }
      )
    else if (step.k === 'resolve') call.resolve(value)
    else if (call.fail) {
      try {
        call.fail(value)
      } catch (reason) {
        call.reject(reason)
      }
    } else call.reject(new Error(value))
    await settle()
  }
  try {
    for (const s of item.steps) {
      current = s
      if (signal?.aborted) throw Error('Test run cancelled')
      const mark = mutations.length
      switch (s.k) {
        case 'mount':
          app.start(s)
          break
        case 'expect':
          expect(s)
          break
        case 'press':
        case 'enter':
        case 'choose':
          await act(s)
          break
        case 'take':
          take(s)
          break
        case 'resolve':
        case 'reject':
          await answer(s)
          break
        case 'advance':
          break
        default:
          throw Error('Unknown test instruction')
      }
      await time.advance(s.k === 'advance' ? s.ms : 0, app.refresh)
      // The moment has moved, so the words that count from it have too.
      if (s.k === 'advance') {
        app.touch()
        app.refresh()
      }
      if (hostError) throw hostError
      if (trace)
        steps.push({
          at: s.at,
          k: s.k,
          elapsed: time.elapsed(),
          mutations: mutations.slice(mark),
          ...(['mount', 'press', 'enter', 'choose', 'resolve', 'reject', 'advance'].includes(s.k)
            ? { view: app.capture() }
            : {}),
          widgets: app.widgets.slice(0, 60).map((w) => describe(w.node, reader))
        })
    }
    const pending = calls.find((c) => !c.done && !c.signal.aborted)
    if (pending)
      issue(
        'Unanswered ' + (pending.handle ?? pending.name) + ' at the end of the test',
        'R1304',
        pending.handle
          ? 'Resolve or reject ' + pending.handle + '.'
          : 'Capture ' + pending.name + ' with let and take, then resolve or reject it.'
      )
  } catch (e) {
    error =
      e instanceof FrameError && e.code.startsWith('R13')
        ? e
        : new FrameError('R1300', e.message || String(e), current.at)
  } finally {
    app.dispose()
  }
  return {
    name: item.name,
    at: item.at,
    ok: !error,
    assertions,
    elapsed: time.elapsed(),
    ...(error ? { error } : {}),
    ...(trace ? { steps } : {})
  }
}

// Check the entire suite before running anything. Runtime failures are isolated
// so a bad case cannot suppress useful diagnostics from the remaining cases.
export async function runTests(text, ir, { trace = false, signal } = {}) {
  const suite = checkTests(text, ir)
  const results = []
  for (const item of suite.cases) {
    if (signal?.aborted) throw new Error('Test run cancelled')
    results.push(await runCase(ir, item, trace, signal))
  }
  if (signal?.aborted) throw new Error('Test run cancelled')
  const passed = results.filter((x) => x.ok).length
  return { passed, failed: results.length - passed, results }
}
