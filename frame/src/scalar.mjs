// Both evaluators use the same scalar semantics. The general evaluator
// additionally supplies structural equality for records, lists and variants.
export function scalarBinary(op, a, b, compare) {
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
      return compare ? compare(a, b) : a === b
    case '!=':
      return compare ? !compare(a, b) : a !== b
    case '..':
      if (a > b) throw Error('Range must ascend')
      return Object.freeze([a, b])
  }
}

export const scalarBuiltins = {
  contains: (text, part) => text.includes(part),
  trim: (text) => text.trim(),
  lower: (text) => {
    const s = text.toLowerCase()
    if (s.length > 65536) throw Error('Text exceeds 65536 characters')
    return s
  },
  min: Math.min,
  max: Math.max,
  clamp: (x, lo, hi) => Math.min(hi, Math.max(lo, x))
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
  if (t === 'Bool' && typeof v === 'boolean') return v
  if (t === 'String' && typeof v === 'string' && v.length <= 65536) return v
  if (t === 'Color' && typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v)) return v.toLowerCase()
}
