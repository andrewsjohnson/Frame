import { listValue } from './values.mjs'

// Filter and sortBy can cache answers for immutable, first-order input.
// Inspect every helper reached from the callback. In particular, a pure
// signature alone says nothing about the implementation of a JS import.
function collectionPlan(ir, e) {
  const callback = e.args[1].value
  if (callback.k !== 'function' && (callback.k !== 'lambda' || !callback.captures)) return null
  const scalar = (type) => {
    const name = type?.replace(/^\?<(\w+)>$/, '$1')
    // A project's own Date or Instant is inspected like any other record.
    if (ir.records?.some((r) => r.name === name)) return false
    return [
      'Int',
      'Float',
      'String',
      'Color',
      'Bool',
      'Length',
      'Date',
      'Instant',
      'TimeOfDay',
      'DateTime',
      'Duration'
    ].includes(name)
  }
  const t = e.type?.slice(5, -1)
  const fields = ir.records?.find((r) => r.name === t)?.params
  if (!scalar(t) && !fields?.every((f) => scalar(f.type))) return null
  const checked = new Map()
  function safe(x) {
    if (!x || typeof x !== 'object') return true
    if (x.k === 'perform' || x.k === 'invoke' || x.k === 'bind' || x.type === 'Paths') return false
    if (x.k === 'function' || (x.k === 'call' && x.target === 'fn')) {
      if (!checked.has(x.name)) {
        checked.set(x.name, false)
        const f = ir.functions.find((fn) => fn.name === x.name)
        if (!f || f.hostEffects || (f.js ? !f.js.plan || f.js.effects?.length : !safe(f.value)))
          return false
        checked.set(x.name, true)
      }
      if (!checked.get(x.name)) return false
    }
    return Object.values(x).every(safe)
  }
  if (!safe(callback)) return null
  return { captures: callback.captures ?? [], fields: fields?.map((p) => p.name) }
}

// Compare a candidate in full, even when a field happens to be unique.
// Frame normalizes host replies into fresh objects. An identity-only index
// would lose reuse for a whole board each time such a reply arrives.
function collectionMatches(items, prior, fields) {
  const positions = new Array(prior.length)
  let index
  const key = fields?.[0]
  const shift = prior.length - items.length
  function same(i, j) {
    if (j === undefined || j < 0 || j >= prior.length || positions[j] !== undefined) return false
    const a = items[i],
      b = prior[j]
    if (a === b) return true
    if (!fields) return false
    for (const name of fields) if (a[name] !== b[name]) return false
    return true
  }
  function take(i) {
    let j = i
    if (!same(i, i)) {
      // A contiguous insertion or removal shifts the entire suffix.
      j = i + shift
      if (!shift || !same(i, j)) {
        // Index moved inputs by identity, with the first scalar as a hint
        // for normalized copies. A collision can only cost a cache miss.
        if (!index) {
          index = new Map()
          for (let k = 0; k < prior.length; k++) {
            index.set(prior[k], k)
            if (key) index.set(prior[k][key], k)
          }
        }
        j = index.get(items[i])
        if (j === undefined && key) j = index.get(items[i][key])
        if (!same(i, j)) return
      }
    }
    positions[j] = i
    return j
  }
  return { positions, take }
}

// Keep the previous order among retained keys. Break ties by the *new*
// input position, including after moves or reversals. Reinsert moved ties
// along with newly evaluated keys in one stable merge.
function mergeCollection(keys, old, moves, changed) {
  const compare = (a, b) => (keys[a] < keys[b] ? -1 : keys[a] > keys[b] ? 1 : a - b)
  if (!old) return changed.sort(compare)
  const kept = []
  for (const j of old.order) {
    const i = moves[j]
    if (i === undefined) continue
    if (kept.length && compare(kept[kept.length - 1], i) > 0) changed.push(i)
    else kept.push(i)
  }
  if (!changed.length) return kept
  if (changed.length > 1) changed.sort(compare)
  const order = []
  let a = 0,
    b = 0
  while (a < kept.length || b < changed.length) {
    if (b === changed.length || (a < kept.length && compare(kept[a], changed[b]) < 0))
      order.push(kept[a++])
    else order.push(changed[b++])
  }
  return order
}

// The evaluator passes a fresh staging object for each derived field.
// Caches enter its committed dependency record only after a successful view.
// A narrowing filter can remember one complete result for its current
// immutable source. Tag outputs so a downstream sort can restore its order
// too. These tokens never link to the source array or to an older board.
export function collectionPass(ir, read, equal, enabled) {
  const plans = new WeakMap()
  const origins = new WeakMap()
  function sourceOf(items) {
    let token = origins.get(items)
    if (!token) origins.set(items, (token = {}))
    return token
  }
  return function project(pass, e, env, args, fallback, budget) {
    if (!plans.has(e)) plans.set(e, enabled ? collectionPlan(ir, e) : null)
    const plan = plans.get(e)
    const [items, evaluate] = args
    const sorting = e.name === 'sortBy'
    let reused = 0
    function result(output, mode, sorted) {
      if (pass.stats)
        pass.stats.push(
          Object.freeze({
            field: pass.field,
            operation: e.name,
            at: e.at,
            mode,
            input: items.length,
            output: output.length,
            evaluated: items.length - reused,
            reused,
            ...(sorting && { sorted })
          })
        )
      return output
    }
    if (!plan || pass.next?.has(e)) return result(fallback(...args), 'fallback', items.length)
    const captures = plan.captures.map((path) => read(env, path))
    const previous = pass.prior?.get(e)
    // Some hosts replace a list with an equivalent checked copy. A derived
    // field can skip that commit and still refer to the last input. Check the
    // whole list, never just a key, before carrying over a filter's source.
    const old = previous && equal(previous.captures, captures) ? previous : null
    const sameSource =
      previous?.items === items || (!sorting && previous && !old && equal(previous.items, items))
    const origin = sorting ? origins.get(items) : sameSource ? previous.origin : sourceOf(items)
    const wide =
      previous && origin && previous.origin === origin && (sorting || sameSource)
        ? previous.complete
          ? previous
          : previous.wide
        : null
    const restore =
      old && previous.items === items
        ? old
        : wide && (sorting ? wide.items === items : sameSource) && equal(wide.captures, captures)
          ? wide
          : null
    if (restore && restore.cost <= budget.remaining()) {
      budget.spend(restore.cost)
      reused = items.length
      ;(pass.next ??= new Map()).set(e, restore)
      return result(restore.output, 'incremental', 0)
    }
    const started = budget.remaining()
    const matches = old && collectionMatches(items, old.items, plan.fields)
    const values = new Array(items.length)
    const costs = new Array(items.length)
    const changed = []
    const output = []
    for (let i = 0; i < items.length; i++) {
      const j = matches?.take(i)
      const before = budget.remaining()
      if (j !== undefined && old.costs[j] <= before) {
        // Preserve Frame's expression limit. Near exhaustion, evaluate the
        // callback normally so any failure retains its original source site.
        costs[i] = old.costs[j]
        budget.spend(costs[i])
        values[i] = old.values[j]
        reused++
      } else {
        if (j !== undefined) matches.positions[j] = undefined
        values[i] = evaluate(items[i])
        costs[i] = before - budget.remaining()
        if (sorting) changed.push(i)
      }
      if (!sorting && values[i]) output.push(items[i])
    }
    let order
    if (sorting) {
      order = mergeCollection(values, old, matches?.positions, changed)
      for (const i of order) output.push(items[i])
    }
    const next = (pass.next ??= new Map())
    const answer = listValue(output)
    if (!sorting) origins.set(answer, origin)
    // The largest input seen by a sort may be a filtered subset. Only
    // retain the largest when both inputs came from the same filter source.
    const complete = sorting
      ? !wide || items.length >= wide.items.length
      : output.length === items.length
    next.set(e, {
      items,
      values,
      costs,
      captures,
      order,
      origin,
      complete,
      wide: complete ? undefined : wide,
      output: answer,
      cost: started - budget.remaining()
    })
    return result(answer, old ? 'incremental' : 'full', changed.length)
  }
}
