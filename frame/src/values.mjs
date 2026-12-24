import { scalarValue } from './scalar.mjs'

export function listValue(xs) {
  if (xs.length > 2048) throw Error('List exceeds 2048 items')
  return Object.freeze(xs)
}

export function normalize(program, t, v, prior) {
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
  if (base === 'List' && Array.isArray(v) && v.length <= 2048) {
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
    Object.keys(v).length === def.params.length &&
    def.params.every((f) => Object.hasOwn(v, f.name))
  ) {
    // Preserve identity only after checking every incoming field. A server
    // can change a record even when it echoes the same ID and revision.
    let out = prior === undefined ? {} : prior
    for (const { name, type } of def.params) {
      const next = normalize(program, type, v[name], prior?.[name])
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
  throw TypeError('Expected a ' + t + ' value')
}

export function selectArm(node, value, env) {
  const arm = node.arms.find((a) => a.name === value.tag)
  const block = { ...env }
  arm.names.forEach((n, i) => {
    block[n] = value.values[i]
  })
  return { arm, block }
}
