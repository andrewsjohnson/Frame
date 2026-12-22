import { styleAtom, styleScalar, mergeStyles, displayArgument } from './design.mjs'
import { FrameError } from './parser.mjs'
import { createMutationManager } from './mutations.mjs'
import { createResourceManager, retryDelay } from './resources.mjs'
import { trace } from './trails.mjs'
import { frameFragment, hostFragment, isFragment } from './interop.mjs'

const freeze = Object.freeze
export function equal(a, b) {
  if (a === b) return true
  // Never walk React internals. Two independently produced Frame fragments
  // may close over different bindings even if their visible text is equal.
  if (isFragment(a) || isFragment(b))
    return isFragment(a) && isFragment(b) && !a.nodes && !b.nodes && Object.is(a.value, b.value)
  if (
    !a ||
    !b ||
    typeof a !== 'object' ||
    typeof b !== 'object' ||
    Array.isArray(a) !== Array.isArray(b) ||
    (a.kind === 'Paths' && Array.isArray(a.lines)) ||
    (b.kind === 'Paths' && Array.isArray(b.lines))
  )
    return false
  const keys = Object.keys(a)
  return (
    keys.length === Object.keys(b).length && keys.every((k) => Object.hasOwn(b, k) && equal(a[k], b[k]))
  )
}
function read(object, path) {
  for (const key of path)
    object = key?.[rowKey] ? object.find((x) => x[key.field] === key.key) : object[key]
  return object
}
// A row address follows its stable key, including when a stale control
// fires after the list has moved. An absent key can never edit its successor.
const rowKey = Symbol('row')
function setPath(obj, [k, ...tail], v) {
  if (k?.[rowKey]) {
    const i = obj.findIndex((x) => x[k.field] === k.key)
    if (i < 0) throw Error('This item is no longer in the list')
    const items = obj.slice()
    items[i] = setPath(obj[i], tail, v)
    return freeze(items)
  }
  return freeze({ ...obj, [k]: tail.length ? setPath(obj[k], tail, v) : v })
}
function pathName(path) {
  let name = ''
  for (const k of path) name += k?.[rowKey] ? '[' + JSON.stringify(k.key) + ']' : (name ? '.' : '') + k
  return name
}
function binary(op, a, b) {
  switch (op) {
    case '+':
      return typeof a === 'number' ? (a + b) | 0 : a + b
    case '-':
      return (a - b) | 0
    case '*':
      return Math.imul(a, b)
    case '/':
      if (!b) throw Error('Division by zero')
      return (a / b) | 0
    case '%':
      if (!b) throw Error('Division by zero')
      return a % b | 0
    case '<':
      return a < b
    case '<=':
      return a <= b
    case '>':
      return a > b
    case '>=':
      return a >= b
    case '==':
      return equal(a, b)
    case '!=':
      return !equal(a, b)
    case '..':
      if (a > b) throw Error('Range must ascend')
      return freeze([a, b])
  }
}
function listValue(xs) {
  if (xs.length > 2048) throw Error('List exceeds 2048 items')
  return freeze(xs)
}
function selectArm(node, value, env) {
  const arm = node.arms.find((a) => a.name === value.tag)
  const block = { ...env }
  arm.names.forEach((n, i) => {
    block[n] = value.values[i]
  })
  return { arm, block }
}
const lib = {
  filter: (xs, keep) => listValue(xs.filter((x) => keep(x))),
  map: (xs, transform) => listValue(xs.map((x) => transform(x))),
  reduce: (xs, initial, combine) => xs.reduce((acc, x) => combine(acc, x), initial),
  sortBy: (xs, key) => {
    const indexed = xs.map((value) => ({ value, k: key(value) }))
    indexed.sort((a, b) => (a.k < b.k ? -1 : a.k > b.k ? 1 : 0))
    return listValue(indexed.map((x) => x.value))
  },
  contains: (text, part) => text.includes(part),
  trim: (text) => text.trim(),
  lower: (text) => {
    const s = text.toLowerCase()
    if (s.length > 65536) throw Error('Text exceeds 65536 characters')
    return s
  },
  reverse: (xs) => freeze([...xs].reverse()),
  rotate: (xs) => (xs.length ? freeze([...xs.slice(1), xs[0]]) : xs),
  append: (xs, x) => listValue([...xs, x]),
  count: (xs) => xs.length,
  remove: (xs, x) => freeze(xs.filter((v) => !equal(v, x))),
  min: Math.min,
  max: Math.max,
  clamp: (x, lo, hi) => Math.min(hi, Math.max(lo, x)),
  trace
}
const scalarModules = new WeakMap()
function loadScalarModule(ir) {
  if (!ir.wasm) return null
  if (!scalarModules.has(ir)) {
    try {
      const bytes = Uint8Array.from(atob(ir.wasm.base64), (c) => c.charCodeAt(0))
      const module = new WebAssembly.Module(bytes)
      scalarModules.set(ir, new WebAssembly.Instance(module).exports)
    } catch {
      scalarModules.set(ir, null)
    }
  }
  return scalarModules.get(ir)
}
// This interpreter only accepts the first-order data emitted by the local
// verifier. Operands are already normalized primitives. Keep JS arithmetic
// semantics until the declared Frame result is checked at the boundary.
function checkedExpression(plan, inputs) {
  const [op, x, y, z] = plan
  if (op === 'arg') return inputs[x]
  if (op === 'literal') return x
  const left = checkedExpression(x, inputs)
  if (op === 'if') return checkedExpression(left ? y : z, inputs)
  const right = checkedExpression(y, inputs)
  switch (op) {
    case '+':
      return left + right
    case '-':
      return left - right
    case '*':
      return left * right
    case '===':
      return left === right
    case '!==':
      return left !== right
    case '<':
      return left < right
    case '>':
      return left > right
    case '<=':
      return left <= right
    case '>=':
      return left >= right
    default:
      throw Error('Invalid checked expression')
  }
}
function jsResult(ir, f, value) {
  try {
    return normalize(ir, f.result, value)
  } catch (error) {
    throw TypeError('Invalid JavaScript result from ' + f.js.exportName + ': ' + error.message)
  }
}
function engine(ir, extensions, useWasm, readHost) {
  const kernels = useWasm ? loadScalarModule(ir) : null
  const pure = { ...lib, ...extensions }
  const fns = new Map(ir.functions.map((f) => [f.name, f]))
  let fuel = 0,
    permittedReads = []
  function apply(f, args) {
    if (f.js) {
      const name = f.js.exportName
      if (f.js.effects?.length) throw Error(name + ' requires a JavaScript action step')
      const inputs = f.params.map((p, i) => normalize(ir, p.type, args[i]))
      if (f.js.plan) return jsResult(ir, f, checkedExpression(f.js.plan, inputs))
      const invoke = f.implementation
      if (typeof invoke !== 'function')
        throw Error('Build an ES module to call JavaScript function ' + name)
      const output = invoke(...inputs)
      if (typeof output?.then === 'function') {
        Promise.resolve(output).catch(() => {})
        throw TypeError(name + ' returned a promise. Use a source and resource for async work.')
      }
      return jsResult(ir, f, output)
    }
    if (kernels && Object.hasOwn(kernels, f.name)) return kernels[f.name](...args)
    return evaluate(f.value, Object.fromEntries(f.params.map((p, i) => [p.name, args[i]])))
  }
  // Mapped modules give each source offset its own generated call site.
  // Keep the ordinary evaluator direct and preserve the deepest failing node.
  const sites = ir.frameSites
  const evaluate = sites
    ? (e, env, onRead) => {
        const site = sites[e.at]
        return site ? site.invoke(diagnose, e, env, onRead) : compute(e, env, onRead)
      }
    : compute
  function diagnose(e, env, onRead) {
    try {
      return compute(e, env, onRead)
    } catch (cause) {
      const error =
        cause instanceof FrameError
          ? cause
          : new FrameError('R0001', cause?.message ?? 'Expression failed', e.at)
      const location = sites[error.at]?.location
      if (location && !error.frame) error.frame = { ...location }
      throw error
    }
  }
  function compute(e, env, onRead) {
    if (--fuel < 0) throw Error('Work limit reached during this update')
    const run = (x) => evaluate(x, env, onRead)
    switch (e.k) {
      case 'perform':
        if (!readHost || !permittedReads.some((op) => op.name === e.name))
          throw new FrameError('R2001', 'A host operation needs a matching performed action step', e.at)
        return readHost(e, run)
      case 'function': {
        const f = fns.get(e.name)
        return (...args) => apply(f, args)
      }
      case 'lambda': {
        // Capture immutable roots once, tracking exact field reads even
        // when this closure escapes or the input collection is empty.
        const captured = {}
        for (const path of e.captures) {
          captured[path[0]] = env[path[0]]
          onRead?.(path, read(env, path))
        }
        return (...args) => {
          const local = { ...captured }
          e.params.forEach((p, i) => {
            local[p.name] = args[i]
          })
          return evaluate(e.body, local)
        }
      }
      case 'project':
        return run(e.base)[e.field]
      case 'invoke':
        return run(e.callee)(...e.args.map((a) => run(a.value)))
      case 'styleAtom':
        return styleAtom(e, run, ir.design)
      case 'compoundCSS': {
        const xs = e.vals.map((v) => v.css ?? styleScalar(v.type, run(v.expr)))
        return e.stroke ? xs[0] + ' solid ' + xs[1] : 'blur(' + xs[0] + ')'
      }
      case 'style':
        return Object.freeze({ kind: 'Style', items: Object.freeze(e.rules.map(run)) })
      case 'styleList':
        return mergeStyles(e.items.map(run))
      case 'request':
        return freeze(Object.fromEntries(e.args.map((a) => [a.name, run(a.value)])))
      case 'list':
        return listValue(e.items.map(run))
      case 'match': {
        const { arm, block } = selectArm(e, run(e.value), env)
        return evaluate(
          arm.body,
          block,
          onRead &&
            ((path, value) => {
              if (!arm.names.includes(path[0])) onRead(path, value)
            })
        )
      }
      case 'literal':
        return e.value
      case 'ref': {
        const v = read(env, e.path)
        onRead?.(e.path, v)
        return v
      }
      case 'format': {
        const s = e.parts
          .map((x) => (typeof x === 'string' ? x : String(run(x)) + (x.type === 'Length' ? 'px' : '')))
          .join('')
        if (s.length > 65536) throw Error('Text exceeds 65536 characters')
        return s
      }
      case 'bind': {
        let path = e.ref.path
        if (e.row) {
          const [item, ...tail] = path
          const field = e.row.field
          const step = freeze({ [rowKey]: true, field, key: env[item][field] })
          path = [...e.row.source, step, ...tail]
        }
        return { path: freeze(path), value: run(e.ref) }
      }
      case 'unary':
        return e.op === '!' ? !run(e.a) : -run(e.a) | 0
      case 'binary': {
        const a = run(e.a)
        if (e.op === '&&') return a && run(e.b)
        if (e.op === '||') return a || run(e.b)
        const result = binary(e.op, a, run(e.b))
        if (typeof result === 'string' && result.length > 65536)
          throw Error('Text exceeds 65536 characters')
        return result
      }
      case 'call': {
        const args = e.args.map((a) => run(a.value))
        if (e.target === 'variant') return freeze({ tag: e.name, values: freeze(args) })
        if (e.target === 'builtin') {
          if (e.name === 'trace') fuel -= Math.max(0, args[0]) * 150
          return pure[e.name](...args)
        }
        if (e.target === 'fn') return apply(fns.get(e.name), args)
        return freeze(Object.fromEntries(e.args.map((a, i) => [a.name, args[i]])))
      }
    }
  }
  function run(e, env, onRead, reads = []) {
    const previous = permittedReads
    permittedReads = reads
    try {
      return evaluate(e, env, onRead)
    } catch (err) {
      if (err instanceof FrameError) throw err
      throw new FrameError('R0001', err.message, e.at)
    } finally {
      permittedReads = previous
    }
  }
  return {
    run,
    exports: kernels ? Object.keys(kernels) : [],
    reset: () => {
      fuel = 200000
    }
  }
}

export function normalize(program, t, v, prior) {
  // Prior values of this same field have already passed this validation.
  if (prior !== undefined && v === prior) return prior
  if ((t === 'Int' || t === 'Length') && Number.isInteger(v) && v === (v | 0)) return v
  if (t === 'Bool' && typeof v === 'boolean') return v
  if ((t === 'Action' || t.startsWith('Action<')) && typeof v === 'function') return v
  if (t === 'String' && typeof v === 'string' && v.length <= 65536) return v
  if (t === 'Color' && typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v)) return v.toLowerCase()
  if (t === 'Paths' && v?.kind === 'Paths' && Array.isArray(v.lines)) return v
  const base = t.split('<')[0],
    arg = t.slice(base.length + 1, -1)
  if (base === 'Binding' && typeof v?.write === 'function')
    return freeze({ value: normalize(program, arg, v.value), write: v.write, current: v.current })
  if (base === 'List' && Array.isArray(v) && v.length <= 2048)
    return listValue(Array.from(v, (x, i) => normalize(program, arg, x, prior?.[i])))
  const sum = program.unions?.find((u) => u.name === base)
  if (sum && v && Array.isArray(v.values)) {
    const variant = sum.variants.find((a) => a.name === v.tag)
    if (variant && variant.types.length === v.values.length) {
      const values = variant.types.map((type, i) => {
        const actual = sum.param
          ? type.replace(/[a-zA-Z_]\w*/g, (k) => (k === sum.param ? arg : k))
          : type
        return normalize(program, actual, v.values[i])
      })
      return freeze({ tag: v.tag, values: freeze(values) })
    }
  }
  const def = program.records.find((d) => d.name === t)
  if (
    def &&
    v &&
    typeof v === 'object' &&
    !Array.isArray(v) &&
    Object.keys(v).length === def.params.length &&
    def.params.every((f) => Object.hasOwn(v, f.name))
  )
    return freeze(
      Object.fromEntries(
        def.params.map((f) => [f.name, normalize(program, f.type, v[f.name], prior?.[f.name])])
      )
    )
  throw TypeError('Expected a ' + t + ' value')
}
const initialStatus = freeze({ pending: false, error: null })

// Only the checked variant and pure helpers enter this detached evaluation.
// No instance, state or pending request can be captured by shared recovery.
export function recoverResource(ir, decl, reason) {
  const { arm, block } = selectArm(decl.recover, reason, {})
  const { run, reset } = engine(ir, undefined, false)
  reset()
  const result = run(arm.body, block)
  if (arm.fail) return { tag: 'Failed', values: [result || 'Request failed'] }
  return { tag: 'Ready', values: [normalize(ir, decl.result, result)] }
}

// One instance per mounted component. Snapshots remain stable until the next commit.
export function mount(ir, options = {}) {
  if (![1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16].includes(ir.version))
    throw Error('Unsupported Frame IR version')
  let c = ir.components.find((x) => x.name === (options.name || ir.entry))
  if (!c) throw Error('No component with that name')
  if (c.react) throw new FrameError('R1002', 'A React control must be rendered by the host', c.at)
  // Resolve permissions once per instance, without sampling during render.
  const providers = {}
  for (const action of c.actions)
    for (const step of action.steps) {
      const reads = step.hostReads ?? (step.value?.k === 'perform' ? [step.value] : [])
      for (const op of reads) {
        const key = op.effect === 'Time' ? 'time' : 'random'
        const configured = options.capabilities?.[key]
        if (configured !== undefined && typeof configured !== 'function')
          throw new FrameError(
            'R2001',
            'Host disabled ' + op.effect + ' for ' + c.name,
            op.at ?? step.at
          )
        providers[key] = configured ?? (key === 'time' ? Date.now : Math.random)
      }
    }
  let { run, reset, exports: wasm } = engine(ir, options.builtins, options.wasm !== false, readHost)
  let props,
    state = freeze({}),
    status = freeze({}),
    snapshot,
    cache = new Map(),
    disposed = false
  const listeners = new Set(),
    writes = new Set(),
    tasks = new Map()
  const forward = new Map()
  const slotOwner = freeze({ bind, dispatch })
  function eventRef(name, type) {
    if (!forward.has(name))
      forward.set(
        name,
        type === 'Action' ? () => dispatch(name) : (...payload) => dispatch(name, ...payload)
      )
    return forward.get(name)
  }
  let fields = c.fields.filter((x) => x.k === 'state')
  const bound = new Set(c.params.filter((p) => p.type.startsWith('Binding<')).map((p) => p.name))
  function values(input, latest = false) {
    if (!bound.size) return input
    const data = { ...input }
    for (const name of bound)
      data[name] = latest && input[name].current ? input[name].current() : input[name].value
    return data
  }
  function resolveProps(input) {
    const result = {}
    for (const p of c.params) {
      const supplied = Object.hasOwn(input, p.name) ? input[p.name] : undefined
      const v = supplied === undefined && p.init ? run(p.init, {}) : supplied
      if (p.type === 'View?' && v === undefined) {
        result[p.name] = null
        continue
      }
      if (v === undefined && !(p.type === 'View' && Object.hasOwn(input, p.name)))
        throw new FrameError(
          'R0002',
          'Missing input ' + p.name,
          p.at,
          'Supply props or give the parameter a default.'
        )
      result[p.name] =
        p.type === 'View' || p.type === 'View?' ? hostFragment(v) : normalize(ir, p.type, v)
    }
    for (const p of c.modelInputs || []) result[p.name] = run(p.value, values(result))
    return freeze(result)
  }
  reset()
  props = resolveProps(options.props || {})
  for (const a of c.actions) {
    // Checkpoints hold the visible values and public errors, never a live request.
    const failure = options.restoreResources && options.previous?.failures?.[a.name]
    status = setPath(
      status,
      [a.name],
      typeof failure === 'string' ? freeze({ pending: false, error: failure }) : initialStatus
    )
  }
  const defaults = {}
  for (const f of fields) {
    const prev = options.previous
    let v,
      used = false
    if (options.hot) defaults[f.name] = run(f.value, values(props))
    const pristine = options.hot && prev?.defaults && equal(prev.state[f.name], prev.defaults[f.name])
    if (
      !pristine &&
      prev?.name === c.name &&
      Object.hasOwn(prev.state, f.name) &&
      prev.types[f.name] === f.type
    ) {
      try {
        v = normalize(ir, f.type, prev.state[f.name])
        used = true
      } catch {
        /* shape changed */
      }
    }
    if (!used) v = options.hot ? defaults[f.name] : run(f.value, values(props))
    state = setPath(state, [f.name], v)
  }
  const types = freeze(Object.fromEntries(fields.map((f) => [f.name, f.type])))
  function updateResource(decl, value, details = {}) {
    if (disposed) return false
    const before = snapshot.resources[decl.name]?.value
    const after = details.revalidate ? before : (value ?? freeze({ tag: 'Loading', values: freeze([]) }))
    commit(
      state,
      status,
      props,
      {
        kind: 'resource',
        name:
          decl.name +
          ' · ' +
          (details.invalidation
            ? 'Invalidate'
            : details.revalidate
              ? 'Refresh'
              : (value?.tag ?? 'Retry')),
        at: c.fields.find((x) => x.name === decl.name).at,
        detail: { name: decl.name, before, after }
      },
      { name: decl.name, value, ...details }
    )
    return true
  }
  const manager = createResourceManager(
    options,
    equal,
    (type, value) => normalize(ir, type, value),
    updateResource,
    (decl, reason) => recoverResource(ir, decl, reason)
  )
  const mutations = ir.sources?.some((s) => s.mutation)
    ? createMutationManager(options, {
        snapshot: () => snapshot,
        check: (t, v) => normalize(ir, t, v),
        invalidate: (name) => manager.invalidate(name),
        publish(changes, next, event, install) {
          const stateAfter = Object.keys(changes).length ? freeze({ ...state, ...changes }) : state
          commit(
            stateAfter,
            setPath(status, [event.mutation.action], next),
            props,
            event,
            undefined,
            install
          )
        }
      })
    : null
  function retry(name) {
    const field = c.fields.find((x) => x.k === 'resource' && x.name === name)
    if (!field) throw Error('Unknown resource ' + name)
    // An explicit retry after a failed background refresh keeps its last
    // accepted value on screen. Initial failures still return to Loading.
    const data = snapshot.resources[name]
    if (field.observeStatus && data.value.tag === 'Ready')
      return updateResource(field, undefined, { revalidate: true })
    return updateResource(field)
  }
  function callback(e, env, component) {
    if (e.target === 'cancel') return () => cancel(e.path[0])
    if (e.target === 'retry') return () => retry(e.path[0])
    if (e.target === 'event') {
      const args = e.args.map((x) => run(x.value, env))
      return () => dispatch(e.name, ...args)
    }
    return component ? eventRef(e.path[0], e.type) : e.path[0]
  }
  let rendered, repaintNodes, repaintProgram
  function render(nodes, env, prefix = '') {
    const list = []
    // In live mode an unrelated label inserted above a child should not
    // change its mounting site. Count siblings of the same kind separately.
    const sites = new Map()
    nodes.forEach((v, i) => {
      const kind = v.k === 'widget' ? v.name : v.k
      const ordinal = sites.get(kind) || 0
      sites.set(kind, ordinal + 1)
      const id = prefix + (options.hot ? kind + '#' + ordinal : i)
      if (++rendered > 4096) throw new FrameError('R0601', 'View exceeds 4096 nodes', v.at)
      if (v.k === 'for') {
        if (v.binding) {
          const all = new Set()
          for (const x of read(env, v.binding.source)) {
            const id = x[v.binding.field]
            if (all.has(id))
              throw new FrameError(
                'R0602',
                'Duplicate list key ' + JSON.stringify(id) + ' in writable source',
                v.key.at
              )
            all.add(id)
          }
        }
        const keys = new Set()
        for (const item of run(v.list, env)) {
          const block = { ...env, [v.item]: item }
          const key = JSON.stringify(run(v.key, block))
          if (keys.has(key))
            throw new FrameError(
              'R0602',
              'Duplicate list key ' + key,
              v.key.at,
              'Choose a unique, stable key for each item.'
            )
          keys.add(key)
          list.push(...render(v.children, block, id + 'f' + key.length + ':' + key + '/'))
        }
        return
      }
      if (v.k === 'match') {
        const { arm, block } = selectArm(v, run(v.value, env), env)
        list.push(...render(arm.body, block, id + 'm' + arm.name + '/'))
        return
      }
      if (v.k === 'if') {
        const test = run(v.test, env),
          ok = v.capture ? test !== null : test
        const block = ok && v.capture ? { ...env, [v.capture]: test } : env
        list.push(...render(ok ? v.yes : v.no, block, id + (ok ? 'y' : 'n')))
        return
      }
      if (v.k === 'slot') {
        const fragment = env[v.name]
        if (fragment)
          list.push({
            kind: 'Slot',
            id,
            site: v.at,
            key: null,
            slot: fragment,
            slotName: v.name,
            args: {},
            children: fragment.nodes ?? []
          })
        return
      }
      const previousNode = repaintNodes?.get(id)
      const args = Object.fromEntries(
        v.args.map(({ name, value }) => {
          if (
            previousNode &&
            !(updateCaptions && displayArgument(v, name)) &&
            Object.hasOwn(previousNode.args, name) &&
            !value.type?.includes('Style<')
          )
            return [name, previousNode.args[name]]
          if (value.type === 'Action' || value.type?.startsWith('Action<'))
            return [name, callback(value, env, v.component)]
          const data = run(value, env)
          if (value.k === 'bind' && v.component) {
            const write = (next, gesture, tail = []) => bind([...data.path, ...tail], next, gesture)
            const current = () => {
              const [root, ...tail] = data.path
              if (!bound.has(root)) return read(state, data.path)
              const parent = props[root]
              return read(parent.current ? parent.current() : parent.value, tail)
            }
            return [name, freeze({ value: data.value, write, current })]
          }
          return [name, data]
        })
      )
      // Evaluate content where it is written. Its bindings and events keep
      // targeting this instance even when several layouts forward the slot.
      for (const slot of v.slots ?? []) {
        const nodes = render(slot.children, env, id + '@' + slot.name + '/')
        args[slot.name] = frameFragment(freeze(nodes), slotOwner, (repaintProgram ?? ir).design)
      }
      const appearance = v.appearance ? mergeStyles(v.appearance.map((x) => run(x, env))) : null
      for (const item of appearance?.items ?? [])
        if (!item.when && ['gap', 'height'].includes(item.name) && typeof item.value === 'number')
          args[item.name] = item.value
      const key = v.key ? JSON.stringify(run(v.key, env)) : null
      list.push({
        kind: v.name,
        site: v.at,
        insert: v.insert,
        hasParens: v.hasParens,
        trailing: v.trailing,
        arguments:
          v.args.length +
          (v.appearance?.length ?? 0) +
          (v.part ? 1 : 0) +
          (v.skin ? 1 : 0) +
          (v.mode ? 1 : 0),
        appearance,
        part: v.part,
        skin: v.skin,
        mode: v.mode,
        id,
        key,
        args,
        component: v.component || false,
        ...(v.react ? { react: true, hostName: v.hostName } : {}),
        children: v.children ? render(v.children, env, id + '.') : []
      })
    })
    return list
  }
  function commit(newState = state, newStatus = status, newProps = props, event, change, install) {
    if (disposed) return
    reset()
    const env = { ...values(newProps), ...newState, ...newStatus },
      derived = {},
      metrics = {},
      nextCache = new Map(),
      planned = new Map(),
      resources = {}
    for (const d of c.fields) {
      if (d.k === 'state') continue
      let item = cache.get(d.name)
      if (!item || item.deps.some((dep) => !equal(dep.value, read(env, dep.path)))) {
        const deps = []
        const value = run(d.value, env, (path, value) => deps.push({ path, value }))
        item = { value, deps, runs: (item?.runs || 0) + 1 }
      }
      nextCache.set(d.name, item)
      let value = item.value
      if (d.k === 'resource') {
        const slot = manager.plan(d, item.value, change)
        planned.set(d.name, slot)
        resources[d.name] = slot.data
        const data = slot.data
        value = d.observeStatus
          ? freeze({ ...data.value, refreshing: data.refreshing, refreshError: data.refreshError })
          : data.value
      }
      env[d.name] = derived[d.name] = value
      metrics[d.name] = { runs: item.runs, reads: [...new Set(item.deps.map((x) => x.path.join('.')))] }
    }
    rendered = 0
    const view = render(c.views, env)
    const before = snapshot
    if (mutations && state !== newState && !event?.mutation)
      mutations.supersede(Object.keys(newState).filter((k) => !equal(state[k], newState[k])))
    install?.()
    state = newState
    status = newStatus
    props = newProps
    cache = nextCache
    snapshot = freeze({
      name: c.name,
      design: ir.design,
      wasm,
      ...(options.hot ? { defaults: freeze(defaults) } : {}),
      state,
      props,
      types,
      derived: freeze(derived),
      resources: freeze(resources),
      metrics,
      status,
      view,
      revision: (snapshot?.revision ?? -1) + 1
    })
    manager.install(planned)
    // Only record successful transactions. Mounting, derived work and prop
    // forwarding are consequences of an event and don't create more steps.
    if (event) options.onStateChange?.(event, before, snapshot, options.instancePath)
    if (before && before.status !== status) options.onStatusChange?.()
    listeners.forEach((fn) => fn())
  }
  // Stage the new appearance before notifying any observers. A rejected
  // expression cannot replace the current program or start an operation.
  let updateCaptions = false
  function prepareStyles(next, captions = false) {
    const nextComponent = next.components.find((x) => x.name === c.name)
    const nextEngine = engine(next, options.builtins, options.wasm !== false, readHost)
    const env = { ...values(props), ...state, ...status, ...snapshot.derived }
    const derived = { ...snapshot.derived },
      updated = new Map(cache)
    const prior = run
    let view
    function remember(nodes) {
      for (const v of nodes) {
        repaintNodes.set(v.id, v)
        if (v.slot) continue
        remember(v.children)
        for (const value of Object.values(v.args))
          if (isFragment(value) && value.nodes) remember(value.nodes)
      }
    }
    try {
      updateCaptions = captions
      repaintProgram = next
      repaintNodes = new Map()
      remember(snapshot.view)
      run = nextEngine.run
      nextEngine.reset()
      for (const d of nextComponent.fields) {
        if (d.k !== 'let' || !d.type.includes('Style<')) continue
        const deps = []
        const value = run(d.value, env, (path, value) => deps.push({ path, value }))
        env[d.name] = derived[d.name] = value
        updated.set(d.name, { value, deps, runs: (cache.get(d.name)?.runs ?? 0) + 1 })
      }
      rendered = 0
      view = render(nextComponent.views, env)
    } finally {
      run = prior
      updateCaptions = false
      repaintNodes = null
      repaintProgram = null
    }
    return () => {
      ir = next
      c = nextComponent
      fields = c.fields.filter((x) => x.k === 'state')
      run = nextEngine.run
      reset = nextEngine.reset
      cache = updated
      snapshot = freeze({
        ...snapshot,
        design: next.design,
        derived: freeze(derived),
        view,
        revision: snapshot.revision + 1
      })
      return () => listeners.forEach((fn) => fn())
    }
  }
  commit()
  if (!options.deferResources) manager.activate()
  function bind(path, v, gesture) {
    if (disposed) return
    if (typeof path === 'string') path = path.split('.')
    const root = path[0]

    for (const k of path)
      if (
        !k?.[rowKey] &&
        (typeof k !== 'string' ||
          !/^[A-Za-z_]\w*(?:\$\w+)?$/.test(k) ||
          ['constructor', 'prototype', '__proto__'].includes(k))
      )
        throw Error('Invalid field')
    if (bound.has(root)) return props[root].write(v, gesture, path.slice(1))
    if (!Object.hasOwn(types, root)) throw Error('Not a writable field')
    const next = setPath(state, path, v)
    const value = normalize(ir, types[root], next[root], state[root])
    if (!equal(state[root], value))
      commit(setPath(state, [root], value), status, props, {
        kind: 'bind',
        name: pathName(path),
        detail: path.some((k) => k?.[rowKey])
          ? { before: read(state, path), after: read(value, path.slice(1)) }
          : undefined,
        at: fields.find((f) => f.name === root).at,
        gesture
      })
  }
  function readHost(op, evaluate) {
    if (op.name === 'clock.now') {
      const ms = providers.time()
      if (!Number.isSafeInteger(ms) || Math.abs(ms) > 8640000000000000)
        throw new FrameError(
          'R2002',
          'Time provider must return valid integer epoch milliseconds',
          op.at
        )
      return new Date(ms).toISOString()
    }
    if (op.name !== 'random.int') throw new FrameError('R2002', 'Unknown host operation', op.at)
    const [min, max] = op.args.map((a) => evaluate(a.value))
    if (min > max) throw new FrameError('R2002', 'random.int needs min <= max', op.at)
    const unit = providers.random()
    if (!Number.isFinite(unit) || unit < 0 || unit >= 1)
      throw new FrameError('R2002', 'Random provider must return a number in [0, 1)', op.at)
    return min + Math.floor(unit * (max - min + 1))
  }
  function captureLocal(s, start, locals) {
    const reads = s.hostReads ?? (s.value.k === 'perform' ? [s.value] : [])
    return run(s.value, { ...start, ...locals }, undefined, reads)
  }
  function sendMutation(a, step, start, locals) {
    const decl = ir.sources.find((s) => s.mutation && s.name === step.value.name)
    const proposed = a.steps.find((s) => s.k === 'optimistic')
    const accepted = a.steps.find((s) => s.k === 'edit')
    reset()
    for (const s of a.steps) if (s.k === 'let') locals[s.name] = captureLocal(s, start, locals)
    const capture = { ...start, ...locals }
    const input = Object.fromEntries(step.value.args.map((p) => [p.name, run(p.value, capture)]))
    function patch(block, env) {
      const result = {}
      for (const x of block?.changes ?? []) {
        const field = x.target.path[0]
        result[field] = normalize(ir, types[field], run(x.value, { ...env, ...result }))
      }
      return result
    }
    const optimistic = proposed ? patch(proposed, capture) : undefined
    return mutations.dispatch({
      action: a.name,
      at: step.at,
      decl,
      input,
      optimistic,
      confirmed: accepted?.changes.map((x) => x.target.path[0]) ?? [],
      reject(reason) {
        reset()
        const { arm, block } = selectArm(step.recover, reason, capture)
        return run(arm.body, block)
      },
      resolve(reply) {
        reset()
        const env = { ...capture, ...optimistic }
        if (step.name) env[step.name] = reply
        return patch(accepted, env)
      }
    })
  }
  // One owner per action per instance. Abort is advisory for a host. The
  // race also releases dispatch when a host ignores its signal forever.
  function startTask(a) {
    const controller = new AbortController()
    let release
    const stopped = new Promise((resolve) => {
      release = resolve
    })
    const task = {
      latest: a.latest,
      signal: controller.signal,
      wait: (value) => Promise.race([stopped, value]),
      stop() {
        release()
        controller.abort()
      }
    }
    const previous = tasks.get(a.name)
    tasks.set(a.name, task)
    // An abort listener can synchronously dispatch another action.
    previous?.stop()
    return task
  }
  function cancel(name) {
    const task = tasks.get(name)
    if (disposed || !task?.latest) return false
    tasks.delete(name)
    try {
      commit(state, setPath(status, [name], initialStatus))
    } finally {
      task.stop()
    }
    return true
  }
  function prepareRead(step, env, action, task, current) {
    const call = step.value
    const provider = Object.hasOwn(options.sources ?? {}, call.name) && options.sources[call.name]
    if (typeof provider !== 'function') throw Error('No host provider registered for ' + call.name)
    const input = freeze(Object.fromEntries(call.args.map((p) => [p.name, run(p.value, env)])))
    const validateResult = (raw) => normalize(ir, step.type, raw)
    const context = () => ({
      signal: task.signal,
      id: Symbol(call.name),
      source: call.name,
      resource: action,
      action,
      refresh: false,
      validateResult
    })
    if (!step.recover)
      return async () => {
        if (!current()) return
        const raw = await task.wait(provider(input, context()))
        if (current() && !task.signal.aborted) return validateResult(raw)
      }
    return async () => {
      // Each case has its own finite budget for this read, even when a
      // provider alternates different kinds of failure across attempts.
      const retries = new Map()
      for (let attempt = 1; current() && !task.signal.aborted; attempt++) {
        const marker = {}
        let payload, raw
        function fail(reason) {
          payload = reason
          throw marker
        }
        try {
          raw = await task.wait(provider(input, { ...context(), attempt, fail }))
        } catch (error) {
          if (!current() || task.signal.aborted) return
          // Only the capability issued to this attempt can report a domain
          // failure. Arbitrary exceptions never become cases or UI strings.
          if (error !== marker) throw Error('Request failed')
          let reason
          try {
            reason = normalize(ir, step.recover.failureType, payload)
          } catch {
            throw Error('Invalid failure from ' + call.name)
          }
          const { arm, block } = selectArm(step.recover, reason, env)
          const used = retries.get(arm) ?? 0
          if (arm.retry && used < arm.retry.count) {
            retries.set(arm, used + 1)
            await retryDelay(arm.retry.delay, task.signal, options.resourceClock)
            continue
          }
          if (!current() || task.signal.aborted) return
          reset()
          const result = run(arm.body, block)
          if (arm.fail) throw Error(result || 'Request failed')
          return validateResult(result)
        }
        if (!current() || task.signal.aborted) return
        try {
          return validateResult(raw)
        } catch {
          throw Error('Invalid response from ' + call.name)
        }
      }
    }
  }
  async function dispatch(name, ...args) {
    if (disposed) return false
    const a = c.actions.find((x) => x.name === name)
    if (!a) {
      const input = c.params.find(
        (p) => p.name === name && (p.type === 'Action' || p.type.startsWith('Action<'))
      )
      if (!input) throw Error('Unknown action ' + name)
      if (args.length !== (input.type === 'Action' ? 0 : 1))
        throw TypeError('Wrong argument count for ' + name)
      const payload = args.length ? [normalize(ir, input.type.slice(7, -1), args[0])] : []
      return (await props[name](...payload)) !== false
    }
    if ((a.params?.length || 0) !== args.length) throw TypeError('Wrong argument count for ' + name)
    if (a.single && writes.has(name)) return false
    const start = { ...values(props), ...state, ...snapshot.derived, ...status },
      locals = {}
    for (const [i, p] of (a.params || []).entries()) locals[p.name] = normalize(ir, p.type, args[i])
    const step = a.steps.find((s) => s.k === 'await' && s.value.target === 'mutation')
    if (step) {
      if (a.single && status[name].pending) return false
      return sendMutation(a, step, start, locals)
    }
    const asyncAction = a.steps.some((s) => s.k === 'await' || s.k === 'parallel')
    const task = asyncAction ? startTask(a) : null
    const current = () => !disposed && (!task || tasks.get(name) === task)
    const retire = () => {
      if (task && tasks.get(name) === task) tasks.delete(name)
    }
    if (a.single) writes.add(name)
    try {
      if (asyncAction) {
        if (!current()) return false
        commit(state, setPath(status, [name], freeze({ pending: true, error: null })))
      }
      for (const s of a.steps) {
        if (!current()) return false
        reset()
        if (s.k === 'let') locals[s.name] = captureLocal(s, start, locals)
        else if (s.k === 'edit') {
          let next = state
          for (const x of s.changes) {
            const path = x.target.path
            const env = { ...values(props, true), ...status, ...next, ...locals }
            const right = run(x.value, env)
            const v = x.op === '=' ? right : binary(x.op[0], read(env, path), right)
            if (x.target.origin === 'binding') bind(path, v)
            else next = setPath(next, path, v)
          }
          if (!current()) return false
          const event = !equal(next, state) ? { kind: 'action', name, at: a.at } : undefined
          if (a.latest) {
            // The last edit and completed status are one observable snapshot.
            commit(
              event ? next : state,
              setPath(status, [name], initialStatus),
              props,
              event,
              undefined,
              retire
            )
            return true
          }
          if (event) commit(next, status, props, event)
        } else if (s.k === 'parallel' || s.value.target === 'read') {
          const group = s.k === 'parallel' ? s.reads : [s]
          const env = { ...start, ...locals }
          // Resolve every adapter and argument before starting any I/O. Each
          // invocation validates its own reply so a bad value fails promptly.
          const launch = group.map((read) => prepareRead(read, env, name, task, current))
          if (!current()) return false
          let results
          if (s.k === 'parallel') {
            try {
              results = await Promise.all(launch.map((startRead) => startRead()))
            } catch (error) {
              // Observe all promises even if one provider threw synchronously.
              // Stop waiting for siblings, including hosts that ignore abort.
              if (current()) task.stop()
              throw error
            }
          } else results = [await launch[0]()]
          if (!current()) return false
          group.forEach((read, i) => {
            if (read.name) locals[read.name] = results[i]
          })
        } else if (s.value.target === 'foreign') {
          const fn = ir.functions.find((f) => f.name === s.value.name)
          const env = { ...start, ...locals }
          const inputs = fn.params.map((p, i) => normalize(ir, p.type, run(s.value.args[i].value, env)))
          const invoke = fn.implementation ?? (await task.wait(fn.load?.()))?.[fn.js.exportName]
          if (!current()) return false
          if (typeof invoke !== 'function')
            throw TypeError('Missing JavaScript function ' + fn.js.exportName)
          const output = await task.wait(invoke(...inputs))
          if (!current()) return false
          const result = jsResult(ir, fn, output)
          if (s.name) locals[s.name] = result
        } else {
          const sent = run(s.value.args[0].value, { ...start, ...locals })
          if (!options.store?.write) throw Error('Supply a store with a write method')
          await task.wait(options.store.write(sent, { signal: task.signal, action: name }))
        }
      }
      if (!current()) return false
      if (asyncAction)
        commit(state, setPath(status, [name], initialStatus), props, undefined, undefined, retire)
      return !disposed
    } catch (err) {
      if (!current()) return false
      if (!asyncAction) throw err
      commit(
        state,
        setPath(status, [name], freeze({ pending: false, error: err?.message || String(err) })),
        props,
        undefined,
        undefined,
        retire
      )
      return false
    } finally {
      writes.delete(name)
      retire()
    }
  }
  return {
    getSnapshot: () => snapshot,
    getConfirmedState: () => mutations?.confirmed(state) ?? state,
    prepareStyles,
    subscribe(fn) {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    dispatch,
    cancel,
    retry,
    activate: manager.activate,
    focus: manager.focus,
    bind,
    setProps(next) {
      reset()
      const input = resolveProps(next)
      if (!equal(input, props)) commit(state, status, input)
      options.onPropagate?.(options.instancePath, snapshot)
    },
    dispose() {
      disposed = true
      mutations?.dispose()
      manager.dispose()
      listeners.clear()
      for (const task of tasks.values()) task.stop()
      tasks.clear()
    }
  }
}
