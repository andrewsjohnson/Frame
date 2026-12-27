import { durationMaths, timeBuiltins, timeValue } from './time.mjs'

// Both evaluators use the same scalar semantics. The general evaluator
// additionally supplies structural equality for records, lists and variants.
// Float arithmetic is IEEE 754 double precision. A result must stay finite.
function finite(x) {
  if (!Number.isFinite(x)) throw Error('Float result is not finite')
  return x
}
function toInt(x) {
  if (x < -2147483648 || x > 2147483647) throw Error('Float does not fit in Int')
  return x | 0
}
export function scalarBinary(op, a, b, compare, float) {
  // Duration rules ship with the time module.
  if (typeof float === 'string') return durationMaths(op, a, b, float)
  if (float)
    switch (op) {
      case '+':
        return finite(a + b)
      case '-':
        return finite(a - b)
      case '*':
        return finite(a * b)
      case '/':
        if (!b) throw Error('Division by zero')
        return finite(a / b)
    }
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
      return (a % b) | 0
    case '<':
      return a < b
    case '<=':
      return a <= b
    case '>':
      return a > b
    case '>=':
      return a >= b
    case '==':
      return compare ? compare(a, b) : a === b
    case '!=':
      return compare ? !compare(a, b) : a !== b
    case '..':
      if (a > b) throw Error('Range must ascend')
      return Object.freeze([a, b])
  }
}

function limited(text) {
  if (text === undefined || text.length > 65536) throw Error('Text exceeds 65536 characters')
  return text
}
// A text match keeps its cases in source order. The first read of one builds
// its lookup, so finding a case does not test the cases before it.
const caseIndexes = new WeakMap()
export function caseIndex(node) {
  let index = caseIndexes.get(node)
  if (!index) caseIndexes.set(node, (index = new Map(node.arms.map((arm, i) => [arm.text, i]))))
  return index
}
export const scalarBuiltins = {
  ...timeBuiltins,
  contains: (text, part) => text.includes(part),
  trim: (text) => text.trim(),
  lower: (text) => limited(text.toLowerCase()),
  min: Math.min,
  max: Math.max,
  clamp: (x, lo, hi) => Math.min(hi, Math.max(lo, x)),
  float: (n) => n,
  round: (x) => toInt(Math.round(x)),
  floor: (x) => toInt(Math.floor(x)),
  ceil: (x) => toInt(Math.ceil(x)),
  length: (text) => text.length,
  upper: (text) => limited(text.toUpperCase()),
  startsWith: (text, part) => text.startsWith(part),
  endsWith: (text, part) => text.endsWith(part),
  replace: (text, part, other) => {
    if (!part) return text
    const pieces = text.split(part)
    if (text.length + (pieces.length - 1) * (other.length - part.length) > 65536) limited()
    return pieces.join(other)
  },
  toInt: (text) => {
    const n = /^\s*[+-]?\d+\s*$/.test(text) ? Number(text) : NaN
    return n >= -2147483648 && n <= 2147483647 ? n | 0 : null
  },
  toFloat: (text) => {
    const n = /^\s*[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?\s*$/i.test(text) ? Number(text) : NaN
    return Number.isFinite(n) ? n : null
  },
  fixed: (x, digits) => {
    if (digits < 0 || digits > 20) throw Error('fixed needs 0 to 20 digits')
    return x.toFixed(digits)
  }
}

const scalarModules = new WeakMap()
export function loadScalarModule(ir) {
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

export function scalarValue(t, v) {
  if ((t === 'Int' || t === 'Length') && Number.isInteger(v) && v === (v | 0)) return v
  if (t === 'Float' && typeof v === 'number' && Number.isFinite(v)) return v
  if (t === 'Bool' && typeof v === 'boolean') return v
  if (['Date', 'Instant', 'TimeOfDay', 'DateTime', 'Duration'].includes(t)) return timeValue(t, v)
  if (t === 'String' && typeof v === 'string' && v.length <= 65536) return v
  if (t === 'Color' && typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v)) return v.toLowerCase()
}
