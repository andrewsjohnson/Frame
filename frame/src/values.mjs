import { scalarValue } from './scalar.mjs'

// The most items a list holds. Every item a host hands in is checked, and
// that check is outside the work budget, so this bounds it: 50,000 records of
// four fields take about 50 ms. What a program then does with a list is
// bounded by the work budget. See benchmarks/react/measurements/limits.
export const maxList = 50000
export function listValue(xs) {
  if (xs.length > maxList) throw Error('List exceeds ' + maxList + ' items')
  return Object.freeze(xs)
}

export function normalize(program, t, v, prior) {
  if (t.startsWith('?<'))
    return v == null ? null : normalize(program, t.slice(2, -1), v, prior ?? undefined)
  // Prior values of this same field have already passed this validation.
  if (prior !== undefined && v === prior) return prior
  const scalar = scalarValue(t, v)
  if (scalar !== undefined) return scalar
  if ((t === 'Action' || t.startsWith('Action<')) && typeof v === 'function') return v
  if (t === 'Paths' && v?.kind === 'Paths' && Array.isArray(v.lines)) return v
  const base = t.split('<')[0],
    arg = t.slice(base.length + 1, -1)
  if (base === 'Binding' && typeof v?.write === 'function')
    return Object.freeze({ value: normalize(program, arg, v.value), write: v.write, current: v.current })
  if (base === 'List' && Array.isArray(v) && v.length <= maxList) {
    let unchanged = prior !== undefined
    const items = Array.from(v, (x, i) => {
      const item = normalize(program, arg, x, prior?.[i])
      if (unchanged && !Object.is(item, prior[i])) unchanged = false
      return item
    })
    return unchanged && items.length === prior.length ? prior : listValue(items)
  }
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
      return Object.freeze({ tag: v.tag, values: Object.freeze(values) })
    }
  }
  const def = program.records.find((d) => d.name === t)
  if (
    def &&
    v &&
    typeof v === 'object' &&
    !Array.isArray(v) &&
    def.params.every((f) => Object.hasOwn(v, f.name) || f.type.startsWith('?<'))
  ) {
    // Keep only declared fields, so a server can add a field before its clients
    // know about it. Preserve identity only after checking every incoming field.
    // A server can change a record even when it echoes the same ID and revision.
    let out = prior === undefined ? {} : prior
    for (const { name, type } of def.params) {
      // An optional field can be absent. Never read an inherited member, such as
      // toString, in its place.
      const next = normalize(program, type, Object.hasOwn(v, name) ? v[name] : undefined, prior?.[name])
      if (out === prior) {
        if (Object.is(next, prior[name])) continue
        out = { ...prior }
      }
      if (name === '__proto__')
        Object.defineProperty(out, name, {
          value: next,
          enumerable: true,
          configurable: true,
          writable: true
        })
      else out[name] = next
    }
    return out === prior ? prior : Object.freeze(out)
  }
  // Say why a list of the right kind was refused.
  if (base === 'List' && Array.isArray(v))
    throw TypeError('Expected a ' + t + ' of at most ' + maxList + ' items, found ' + v.length)
  throw TypeError('Expected a ' + t + ' value')
}

// Action branches hold steps of their own. Visit all of them in source order.
export function allSteps(steps) {
  return steps.flatMap((s) => (s.k === 'branch' ? [s, ...allSteps(s.yes), ...allSteps(s.no)] : [s]))
}

export function selectArm(node, value, env) {
  const arm = node.arms.find((a) => a.name === value.tag)
  const block = { ...env }
  arm.names.forEach((n, i) => {
    block[n] = value.values[i]
  })
  return { arm, block }
}
