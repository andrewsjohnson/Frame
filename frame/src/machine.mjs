import { collationKey } from './collation.mjs'
import { numberText } from './number-text.mjs'
import { scalarBinary, scalarBuiltins, loadScalarModule, caseIndex } from './scalar.mjs'
import { collectionPass } from './collections.mjs'
import { allSteps, normalize, listValue, selectArm } from './values.mjs'
import { settleControl } from './controls.mjs'
import { styleAtom, styleScalar, mergeStyles, displayArgument } from './design.mjs'
import { FrameError } from './parser.mjs'
import { createMutationManager, dispatchMutation } from './mutations.mjs'
import { createResourceManager, retryDelay } from './resources.mjs'
import { trace } from './trails.mjs'
import { frameFragment, hostFragment, isFragment } from './interop.mjs'

import { createUpdateTrace } from './update-trace.mjs'

export { normalize }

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
export function binary(op, a, b, float) {
  return scalarBinary(op, a, b, equal, float)
}
// Lists never change in place, so an index stays valid for as long as its list.
// Joining two lists then reads each item once instead of once per pair.
const indexes = new WeakMap()
function indexed(site, items, key, value) {
  let sites = indexes.get(items)
  if (!sites) indexes.set(items, (sites = new WeakMap()))
  let index = sites.get(site)
  if (!index) {
    index = new Map()
    for (const item of items) {
      const k = key(item)
      if (!index.has(k)) index.set(k, item)
    }
    sites.set(site, index)
  }
  return index.get(value) ?? null
}
const lib = {
  filter: (xs, keep) => listValue(xs.filter((x) => keep(x))),
  map: (xs, transform, indexed) =>
    listValue(xs.map(indexed ? (x, i) => transform(x, i) : (x) => transform(x))),
  reduce: (xs, initial, combine) => xs.reduce((acc, x) => combine(acc, x), initial),
  sortBy: (xs, key) => {
    const indexed = xs.map((value) => ({ value, k: key(value) }))
    indexed.sort((a, b) => (a.k < b.k ? -1 : a.k > b.k ? 1 : 0))
    return listValue(indexed.map((x) => x.value))
  },
  ...scalarBuiltins,
  reverse: (xs) => freeze([...xs].reverse()),
  rotate: (xs) => (xs.length ? freeze([...xs.slice(1), xs[0]]) : xs),
  append: (xs, x) => listValue([...xs, x]),
  count: (xs) => xs.length,
  remove: (xs, x) => freeze(xs.filter((v) => !equal(v, x))),
  split: (text, separator) => listValue(text.split(separator)),
  join: (xs, separator) => {
    const size = xs.reduce((n, x) => n + x.length + separator.length, -separator.length)
    if (size > 65536) throw Error('Text exceeds 65536 characters')
    return xs.join(separator)
  },
  first: (xs) => xs[0] ?? null,
  last: (xs) => xs.at(-1) ?? null,
  at: (xs, i) => (i < 0 ? null : (xs[i] ?? null)),
  take: (xs, n) => freeze(xs.slice(0, Math.max(0, n))),
  drop: (xs, n) => freeze(xs.slice(Math.max(0, n))),
  // Pages are counted from 1. A page past either end gives the nearest one,
  // so a list that shrinks still shows its last page.
  pageOf: (xs, page, size) => {
    const each = Math.max(1, size)
    const last = Math.max(1, Math.ceil(xs.length / each))
    const start = (Math.min(Math.max(1, page), last) - 1) * each
    return freeze(xs.slice(start, start + each))
  },
  pageCount: (xs, size) => Math.max(1, Math.ceil(xs.length / Math.max(1, size))),
  find: (xs, matches) => xs.find((x) => matches(x)) ?? null,
  any: (xs, matches) => xs.some((x) => matches(x)),
  all: (xs, matches) => xs.every((x) => matches(x)),
  lookup: (xs, key, value) => xs.find((x) => key(x) === value) ?? null,
  trace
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
export function engine(ir, extensions, useWasm, readHost, observer) {
  const kernels = useWasm ? loadScalarModule(ir) : null
  const pure = { ...lib, ...extensions }
  const fns = new Map(ir.functions.map((f) => [f.name, f]))
  let fuel = 0,
    permittedReads = [],
    pass
  const budget = {
    remaining: () => fuel,
    spend: (n) => {
      fuel -= n
    }
  }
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
  const direct = sites
    ? (e, env, onRead) => {
        const site = sites[e.at]
        return site ? site.invoke(diagnose, e, env, onRead) : compute(e, env, onRead)
      }
    : compute
  const evaluate = observer ? observer.wrap(direct) : direct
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
    if (--fuel < 0) throw Error('Work limit reached during this update. To join two lists, use lookup.')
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
        // Pure record projections are common in filter, map and sortBy. Avoid
        // building a closure environment for each item while charging the same
        // expression budget. Keep source sites when mapping or tracing.
        const negate = e.body.k === 'unary' && e.body.op === '!'
        const ref = negate ? e.body.a : e.body
        if (
          !sites &&
          !observer &&
          !e.captures.length &&
          e.params.length === 1 &&
          ref.k === 'ref' &&
          ref.path.length === 2 &&
          ref.path[0] === e.params[0].name
        ) {
          const key = ref.path[1]
          return (item) => {
            fuel -= negate ? 2 : 1
            if (fuel < 0)
              throw Error('Work limit reached during this update. To join two lists, use lookup.')
            return negate ? !item[key] : item[key]
          }
        }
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
      case 'with': {
        const base = run(e.base)
        const changes = e.args.map((a) => [a.name, run(a.value)])
        // Keep the same record when nothing differs, so its row can be reused.
        return changes.every(([name, value]) => Object.is(base[name], value))
          ? base
          : freeze({ ...base, ...Object.fromEntries(changes) })
      }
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
      case 'choose': {
        const test = run(e.test)
        if (!e.capture) return run(test ? e.yes : e.no)
        if (test === null) return run(e.no)
        return evaluate(
          e.yes,
          { ...env, [e.capture]: test },
          onRead && ((path, value) => path[0] !== e.capture && onRead(path, value))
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
        return e.op === '!' ? !run(e.a) : e.float ? -run(e.a) : -run(e.a) | 0
      case 'binary': {
        const a = run(e.a)
        if (e.op === '??') return a ?? run(e.b)
        if (e.op === '&&') return a && run(e.b)
        if (e.op === '||') return a || run(e.b)
        const result = binary(e.op, a, run(e.b), e.float)
        if (typeof result === 'string' && result.length > 65536)
          throw Error('Text exceeds 65536 characters')
        return result
      }
      case 'chain': {
        // Each operator counts as one step of work, as it does on its own.
        if ((fuel -= e.links.length - 1) < 0)
          throw Error('Work limit reached during this update. To join two lists, use lookup.')
        let a = run(e.first)
        for (const link of e.links) {
          if (link.op === '??') a ??= run(link.b)
          else if (link.op === '&&') a &&= run(link.b)
          else if (link.op === '||') a ||= run(link.b)
          else {
            a = binary(link.op, a, run(link.b), link.float)
            if (typeof a === 'string' && a.length > 65536) throw Error('Text exceeds 65536 characters')
          }
        }
        return a
      }
      case 'cases': {
        const arm = e.arms[caseIndex(e).get(run(e.value))]
        return run(arm ? arm.body : e.no)
      }
      case 'call': {
        const args = e.args.map((a) => run(a.value))
        if (e.target === 'variant') return freeze({ tag: e.name, values: freeze(args) })
        if (e.target === 'builtin') {
          // Everything after this compares keys as plain text, including the
          // incremental path, so one place decides the order.
          if (e.locale) {
            const [items, key] = args
            const table = ir.collations[e.locale]
            args.splice(0, 3, items, (item) => collationKey(table, key(item)))
          }
          if (e.indexed) args.push(true)
          // The language's rules are kept once in the program.
          if (e.number !== undefined)
            return numberText(args[0], typeof e.number === 'number' ? ir.numbers[e.number] : e.number)
          if (e.name === 'sum') return args[0].reduce((total, x) => binary('+', total, x, e.float), 0)
          if (e.name === 'trace') fuel -= Math.max(0, args[0]) * 150
          // Collection operations in a callback can execute thousands of
          // times per field. Only track the outer pipeline, after its input
          // arguments (including any chained operations) have run.
          if (pass && ['filter', 'sortBy', 'map', 'reduce'].includes(e.name)) {
            const current = pass
            pass = undefined
            try {
              if (e.name === 'filter' || e.name === 'sortBy')
                return current.project(current, e, env, args, pure[e.name], budget)
              return pure[e.name](...args)
            } finally {
              pass = current
            }
          }
          // An inline key reads only its item, so it is the same at every call.
          // A key passed in as a parameter can differ, so compare each item.
          if (e.name === 'lookup' && e.args[1].value.k === 'lambda' && pure.lookup === lib.lookup)
            return indexed(e, ...args)
          return pure[e.name](...args)
        }
        if (e.target === 'fn') return apply(fns.get(e.name), args)
        return freeze(Object.fromEntries(e.args.map((a, i) => [a.name, args[i]])))
      }
    }
  }
  function run(e, env, onRead, reads = [], collections) {
    const prior = pass
    pass = collections
    const previous = permittedReads
    permittedReads = reads
    try {
      return evaluate(e, env, onRead)
    } catch (err) {
      if (err instanceof FrameError) throw err
      throw new FrameError('R0001', err.message, e.at)
    } finally {
      permittedReads = previous
      pass = prior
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
// A keyed loop can keep a row while both the original immutable record and
// every other input the row reads are unchanged. Follow external dependencies
// conservatively, including arguments captured by events, styles and branches.
// Nested loops and external functions keep the full evaluation path.
function staticInputs(nodes, ir, local) {
  const inputs = new Set()
  let allowed = true
  function inspect(node) {
    if (!node || typeof node !== 'object' || !allowed) return
    if (
      node.k === 'for' ||
      node.k === 'slot' ||
      node.k === 'invoke' ||
      node.k === 'function' ||
      (node.k === 'call' && node.target === 'fn' && ir.functions.some((f) => f.js))
    ) {
      allowed = false
      return
    }
    if (node.k === 'ref' && node.path[0] !== local) inputs.add(node.path[0])
    for (const value of Object.values(node)) inspect(value)
  }
  inspect(nodes)
  return allowed ? [...inputs] : null
}
export function rowPlan(loop, ir) {
  if (loop.key.k !== 'ref' || loop.key.path[0] !== loop.item || loop.key.path.length > 2) return null
  const inputs = staticInputs(loop.children, ir, loop.item)
  if (!inputs) return null
  // A row that shows its position is reusable only where it already was.
  const positioned = loop.index != null && inputs.includes(loop.index)
  return { key: loop.key.path[1], inputs: inputs.filter((name) => name !== loop.index), positioned }
}

// Fixed siblings of dynamic content can update independently. A static site
// has a single identity per component. Never share one across loop iterations.
// The plan only contains source references. Every mount owns its own values.
export function regionPlan(c, ir) {
  const regions = new Map()
  function visit(nodes) {
    for (const node of nodes) {
      if (node.k === 'widget') {
        const deps = staticInputs(node, ir)
        if (deps) regions.set(node, deps)
        // Look through containers with lists, cases or other dynamic content.
        if (node.children && (!deps || deps.length)) visit(node.children)
      } else if (node.k === 'if') {
        visit(node.yes)
        visit(node.no)
      } else if (node.k === 'match') {
        for (const arm of node.arms) visit(arm.body)
      }
    }
  }
  visit(c.views)
  return regions
}

const stableViews = new WeakSet()
export function isReusableView(node) {
  return stableViews.has(node)
}

export function mount(ir, options = {}) {
  if (![1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16].includes(ir.version))
    throw Error('Unsupported Frame IR version')
  let c = ir.components.find((x) => x.name === (options.name || ir.entry))
  if (!c) throw Error('No component with that name')
  if (c.react) throw new FrameError('R1002', 'A React control must be rendered by the host', c.at)
  // Resolve permissions once per instance, without sampling during render.
  const providers = {}
  for (const action of c.actions)
    for (const step of allSteps(action.steps)) {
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
  if (options.onProfile && !options.profile) options = { ...options, profile: true }
  const observer = options.profile ? createUpdateTrace(options, 'general', c.name) : null
  let {
    run,
    reset,
    exports: wasm
  } = engine(ir, options.builtins, options.wasm !== false, readHost, observer)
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
        check: (t, v, prior) => normalize(ir, t, v, prior),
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
  let regions = options.builtins ? null : regionPlan(c, ir)
  let rendered, repaintNodes, repaintProgram, rowCache, pendingRows
  let priorRegions, pendingRegions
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
        const direct =
          v.binding &&
          v.list.k === 'ref' &&
          v.key.k === 'ref' &&
          v.key.path.length === 2 &&
          v.key.path[0] === v.item &&
          v.key.path[1] === v.binding.field &&
          v.list.path.length === v.binding.source.length &&
          v.list.path.every((k, i) => k === v.binding.source[i])
        // For a direct writable list the loop's own key check covers the source.
        // A filtered or sorted projection must still check hidden records.
        if (v.binding && !direct) {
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
        const previous = rowCache?.get(id)
        const plan = repaintNodes || options.builtins ? null : (previous?.plan ?? rowPlan(v, ir))
        const inputs = plan?.inputs.map((name) => env[name])
        const reusable = previous && plan && inputs.every((x, i) => Object.is(x, previous.inputs[i]))
        const items = run(v.list, env)
        if (reusable && previous.items === items) {
          rendered += previous.size
          if (rendered > 4096) throw new FrameError('R0601', 'View exceeds 4096 nodes', v.at)
          pendingRows ??= new Map()
          pendingRows.set(id, previous)
          list.push(...previous.flat)
          return
        }
        const rows = new Map()
        const first = list.length
        const before = rendered
        const locals = (item, index) => ({
          ...env,
          [v.item]: item,
          ...(v.index && { [v.index]: index })
        })
        for (const [index, item] of items.entries()) {
          let block
          if (!plan) block = locals(item, index)
          const value = plan ? (plan.key ? item[plan.key] : item) : run(v.key, block)
          if (rows.has(value))
            throw new FrameError(
              'R0602',
              'Duplicate list key ' + JSON.stringify(value) + (direct ? ' in writable source' : ''),
              v.key.at,
              'Choose a unique, stable key for each item.'
            )
          const prior = reusable && previous.rows.get(value)
          if (prior && Object.is(prior.item, item) && (!plan.positioned || prior.index === index)) {
            rendered += prior.size
            if (rendered > 4096) throw new FrameError('R0601', 'View exceeds 4096 nodes', v.at)
            rows.set(value, prior)
            list.push(...prior.nodes)
            continue
          }
          const key = JSON.stringify(value)
          const start = rendered
          const nodes = render(
            v.children,
            block ?? locals(item, index),
            id + 'f' + key.length + ':' + key + '/'
          )
          if (plan) for (const node of nodes) stableViews.add(node)
          rows.set(value, plan ? { item, index, nodes, size: rendered - start } : true)
          list.push(...nodes)
        }
        if (plan) {
          pendingRows ??= new Map()
          pendingRows.set(id, {
            plan,
            inputs,
            items,
            rows,
            flat: list.slice(first),
            size: rendered - before
          })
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
      const deps = !repaintNodes && regions?.get(v)
      const cached = deps && priorRegions?.get(v)
      if (
        cached &&
        cached.node.id === id &&
        deps.every((name, i) => Object.is(cached.inputs[i], env[name]))
      ) {
        rendered += cached.descendants
        if (rendered > 4096) throw new FrameError('R0601', 'View exceeds 4096 nodes', v.at)
        list.push(cached.node)
        return
      }
      const start = rendered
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
      // The table said that the first cell of each row names the row.
      if (v.header) args.header = true
      // What each column does was fixed when the program was compiled.
      if (v.cols) args.cols = v.cols
      if (v.scrolls) args.scrolls = true
      if (v.blank) args.blank = true
      if (v.settles) {
        settleControl(v, args, equal, ir.clocks)
        rendered += args.choices?.length ?? 0
        if (rendered > 4096) throw new FrameError('R0601', 'View exceeds 4096 nodes', v.at)
      }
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
      if (deps) {
        const node = list.at(-1)
        stableViews.add(node)
        pendingRegions.set(v, {
          node,
          inputs: deps.map((name) => env[name]),
          descendants: rendered - start
        })
      }
    })
    return list
  }
  function projections() {
    if (options.builtins || (options.incremental === false && !options.profile)) return null
    return collectionPass(ir, read, equal, options.incremental !== false)
  }
  let project = projections()
  function commit(newState = state, newStatus = status, newProps = props, event, change, install) {
    if (disposed) return
    reset()
    const env = { ...values(newProps), ...newState, ...newStatus },
      derived = {},
      metrics = {},
      nextCache = new Map(),
      planned = new Map(),
      resources = {}
    observer?.begin()
    const recomputed = options.profile ? [] : null
    const collections = options.profile ? [] : null
    for (const d of c.fields) {
      if (d.k === 'state') continue
      let item = cache.get(d.name)
      if (!item || item.deps.some((dep) => !equal(dep.value, read(env, dep.path)))) {
        const deps = []
        recomputed?.push(d.name)
        const pass =
          project && d.k === 'let'
            ? { project, field: d.name, prior: item?.collections, stats: collections }
            : null
        const value = run(d.value, env, (path, value) => deps.push({ path, value }), undefined, pass)
        item = { value, deps, runs: (item?.runs || 0) + 1, collections: pass?.next }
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
    // A failed update must leave the previous rows and their bindings intact.
    let view, rows, sections
    try {
      // One value per static site bounds retention even after long sessions.
      pendingRegions = regions?.size ? new Map(priorRegions) : null
      view = render(c.views, env)
      rows = pendingRows
      sections = pendingRegions
    } finally {
      pendingRows = pendingRegions = undefined
    }
    const before = snapshot
    if (mutations && state !== newState && !event?.mutation)
      mutations.supersede(Object.keys(newState).filter((k) => !equal(state[k], newState[k])))
    install?.()
    state = newState
    status = newStatus
    props = newProps
    cache = nextCache
    rowCache = rows
    priorRegions = sections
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
      ...(recomputed && {
        recomputed: freeze(recomputed),
        collections: freeze(collections),
        expressions: observer.end()
      }),
      status,
      view,
      revision: (snapshot?.revision ?? -1) + 1
    })
    const committed = snapshot
    manager.install(planned)
    // Only record successful transactions. Mounting, derived work and prop
    // forwarding are consequences of an event and don't create more steps.
    if (event) options.onStateChange?.(event, before, snapshot, options.instancePath)
    if (before && before.status !== status) options.onStatusChange?.()
    listeners.forEach((fn) => fn())
    if (before && options.onProfile) observer.send(committed)
  }
  // Stage the new appearance before notifying any observers. A rejected
  // expression cannot replace the current program or start an operation.
  let updateCaptions = false
  function prepareStyles(next, captions = false) {
    const nextComponent = next.components.find((x) => x.name === c.name)
    const nextEngine = engine(next, options.builtins, options.wasm !== false, readHost, observer)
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
      project = projections()
      // Staged style/caption edits replace the typed nodes that keyed
      // collection plans. Retain only derived values and dependencies.
      for (const [name, item] of updated)
        if (item.collections) updated.set(name, { ...item, collections: undefined })
      cache = updated
      rowCache = priorRegions = undefined
      regions = options.builtins ? null : regionPlan(c, ir)
      snapshot = freeze({
        ...snapshot,
        ...(options.profile && {
          recomputed: freeze(
            nextComponent.fields
              .filter((f) => f.k === 'let' && f.type.includes('Style<'))
              .map((f) => f.name)
          ),
          expressions: freeze([]),
          collections: freeze([])
        }),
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
    let value
    const addr = path[1]
    if (addr?.[rowKey] && path.length > 2 && types[root].startsWith('List<')) {
      // A keyed write replaces exactly one immutable record. Validate that
      // record before copying the array. A stale event must resolve by key.
      const items = state[root]
      const i = items.findIndex((item) => item[addr.field] === addr.key)
      if (i < 0) throw Error('This item is no longer in the list')
      const changed = setPath(items[i], path.slice(2), v)
      const item = normalize(ir, types[root].slice(5, -1), changed, items[i])
      if (equal(items[i], item)) return
      const next = items.slice()
      next[i] = item
      value = freeze(next)
    } else {
      const next = setPath(state, path, v)
      value = normalize(ir, types[root], next[root], state[root])
      if (equal(state[root], value)) return
    }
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
    if (op.name === 'clock.now' || op.name === 'clock.instant') {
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
  // A guard names an unwrapped value, or stops the action before later steps.
  function passes(s, start, locals) {
    const value = run(s.test, { ...start, ...locals })
    const held = s.capture || s.present ? value !== null : value
    if (s.stop) return !held
    if (held && s.capture) locals[s.capture] = value
    return held
  }
  // Follow an action until it needs to wait, returns or ends. path holds the
  // open branches. Each has its own names, and an outer one resumes after it.
  function advance(path, start, edit, alive = () => !disposed) {
    while (path.length) {
      if (!alive()) return { stopped: true }
      const frame = path.at(-1),
        { locals } = frame
      const s = frame.steps[frame.next++]
      if (!s) {
        path.pop()
        continue
      }
      reset()
      if (s.k === 'let') locals[s.name] = captureLocal(s, start, locals)
      else if (s.k === 'edit') edit(s, locals)
      else if (s.k === 'return' || (s.k === 'guard' && !passes(s, start, locals)))
        return { stopped: true }
      else if (s.k === 'branch') {
        const inner = { ...locals }
        const held = passes({ ...s, stop: false }, start, inner)
        path.push({ steps: held ? s.yes : s.no, next: 0, locals: inner })
      } else if (s.k !== 'guard') return { step: s, locals }
    }
    return {}
  }
  function applyEdit(a, s, locals, finish, base = state) {
    let next = base
    for (const x of s.changes) {
      const path = x.target.path
      const env = { ...values(props, true), ...status, ...next, ...locals }
      const right = run(x.value, env)
      const v = x.op === '=' ? right : binary(x.op[0], read(env, path), right, x.float)
      if (x.target.origin === 'binding') bind(path, v)
      else next = setPath(next, path, v)
    }
    const event = !equal(next, state) ? { kind: 'action', name: a.name, at: a.at } : undefined
    if (finish) finish(next, event)
    else if (event && !disposed) commit(next, status, props, event)
  }
  function sendMutation(a, start, locals) {
    reset()
    const path = [{ steps: a.steps, next: 0, locals }]
    const { stopped, step, locals: names } = advance(path, start, (s, inner) => applyEdit(a, s, inner))
    if (stopped) return false
    if (!step) {
      // This path changed only local state. Clear an older failure, but leave
      // any write that is still outstanding.
      const { pending, error } = status[a.name]
      if (error !== null) commit(state, setPath(status, [a.name], freeze({ pending, error: null })))
      return !disposed
    }
    const proposed = step.k === 'optimistic' ? step : undefined
    const frame = path.at(-1)
    const write = proposed ? frame.steps[frame.next++] : step
    return dispatchMutation(ir, a, write, { ...start, ...names }, types, mutations, reset, run, {
      proposed,
      later: path.flatMap((x) => x.steps.slice(x.next)),
      // Everything after the write settles with it, as one confirmation.
      finish(env, reply, edit) {
        if (write.name) names[write.name] = reply
        advance(path, env, edit)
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
    const steps = allSteps(a.steps)
    if (steps.some((s) => s.k === 'await' && s.value.target === 'mutation')) {
      if (a.single && status[name].pending) return false
      return sendMutation(a, start, locals)
    }
    const asyncAction = steps.some((s) => s.k === 'await' || s.k === 'parallel')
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
      const path = [{ steps: a.steps, next: 0, locals }]
      // The edits of a latest action follow its last read. Publish them with
      // the completed status as one observable snapshot.
      let staged = state,
        event
      const edit = (s, inner) =>
        a.latest
          ? applyEdit(
              a,
              s,
              inner,
              (next, change) => {
                staged = next
                event = change
              },
              event ? staged : state
            )
          : applyEdit(a, s, inner, (next, change) => {
              if (change && current()) commit(next, status, props, change)
            })
      while (true) {
        const { stopped, step: s, locals: names } = advance(path, start, edit, current)
        if (!current()) return false
        if (!s) {
          if (asyncAction)
            commit(
              event ? staged : state,
              setPath(status, [name], initialStatus),
              props,
              event,
              undefined,
              retire
            )
          return !stopped && !disposed
        }
        if (s.k === 'parallel' || s.value.target === 'read') {
          const group = s.k === 'parallel' ? s.reads : [s]
          const env = { ...start, ...names }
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
            if (read.name) names[read.name] = results[i]
          })
        } else if (s.value.target === 'foreign') {
          const fn = ir.functions.find((f) => f.name === s.value.name)
          const env = { ...start, ...names }
          const inputs = fn.params.map((p, i) => normalize(ir, p.type, run(s.value.args[i].value, env)))
          const invoke = fn.implementation ?? (await task.wait(fn.load?.()))?.[fn.js.exportName]
          if (!current()) return false
          if (typeof invoke !== 'function')
            throw TypeError('Missing JavaScript function ' + fn.js.exportName)
          const output = await task.wait(invoke(...inputs))
          if (!current()) return false
          const result = jsResult(ir, fn, output)
          if (s.name) names[s.name] = result
        } else {
          const sent = run(s.value.args[0].value, { ...start, ...names })
          if (!options.store?.write) throw Error('Supply a store with a write method')
          await task.wait(options.store.write(sent, { signal: task.signal, action: name }))
        }
      }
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
      cache.clear()
      rowCache = priorRegions = undefined
      mutations?.dispose()
      manager.dispose()
      listeners.clear()
      for (const task of tasks.values()) task.stop()
      tasks.clear()
    }
  }
}
