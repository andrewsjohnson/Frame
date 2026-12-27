import { compile as seedCompile } from '../seed/host.mjs'
import { seedBytes } from './seed-bytes.mjs'
import { clientProgram } from './target.mjs'
import { fail } from './parser.mjs'

let compiler
export function fromBase64(s) {
  return Uint8Array.from(atob(s), (c) => c.charCodeAt(0))
}

// This deliberately small shared subset has identical integer semantics in both
// languages. Never pass raw playground text to Seed. Regenerate from checked IR.
export function scalarSource(program) {
  const candidates = new Map(program.functions.map((f) => [f.name, f]))
  const done = new Map(),
    definitions = []
  const names = new Set(candidates.keys())
  const reserved = new Set([
    'if',
    'else',
    'let',
    'var',
    'fn',
    'while',
    'for',
    'in',
    'return',
    'true',
    'false'
  ])
  function lower(f) {
    if (!f || done.has(f.name)) return done.get(f?.name)
    done.set(f.name, false)
    if (
      f.js ||
      f.hostEffects ||
      reserved.has(f.name) ||
      f.result !== 'Int' ||
      f.params.length > 8 ||
      f.params.some((p) => p.type !== 'Int')
    )
      return false
    const vars = new Map()
    for (const p of f.params) {
      let k = '_slot' + vars.size
      while (names.has(k)) k = '_' + k
      vars.set(p.name, k)
    }
    let cost = 0
    function expr(e) {
      if (++cost > 1200 || e.type !== 'Int') return null
      if (e.k === 'literal') return String(e.value)
      if (e.k === 'ref' && e.path.length === 1) return vars.get(e.path[0]) ?? null
      if (e.k === 'unary' && e.op === '-') {
        const a = expr(e.a)
        return a === null ? null : '(0 - ' + a + ')'
      }
      if (e.k === 'binary' && ['+', '-', '*'].includes(e.op)) {
        const a = expr(e.a),
          b = expr(e.b)
        return a === null || b === null ? null : '(' + a + ' ' + e.op + ' ' + b + ')'
      }
      if (e.k === 'chain' && e.links.every((link) => ['+', '-', '*'].includes(link.op))) {
        // Each operator counts toward the cost and is an Int, as it is on its own.
        if ((cost += e.links.length - 1) > 1200) return null
        let a = expr(e.first)
        for (const link of e.links) {
          const b = a === null || link.type !== 'Int' ? null : expr(link.b)
          a = b === null ? null : '(' + a + ' ' + link.op + ' ' + b + ')'
        }
        return a
      }
      if (e.k === 'call' && e.target === 'fn' && lower(candidates.get(e.name))) {
        cost += done.get(e.name)
        const args = e.args.map((x) => expr(x.value))
        if (!args.includes(null)) return e.name + '(' + args.join(', ') + ')'
      }
      return null
    }
    const result = expr(f.value)
    if (result === null || cost > 1200) return false
    const params = Array.from(vars.values(), (x) => x + ': Int').join(', ')
    definitions.push({ name: f.name, src: `fn ${f.name}(${params}) -> Int { return ${result} }` })
    done.set(f.name, cost)
    return true
  }
  for (const f of candidates.values()) lower(f)
  return { names: definitions.map((x) => x.name), source: definitions.map((x) => x.src).join('\n') }
}

export function linkScalars(ir, strict = false) {
  const { source, names } = scalarSource(ir)
  if (!names.length) {
    if (strict)
      fail(
        { at: 0 },
        'No eligible Int functions for WebAssembly',
        'W0101',
        'Add a function such as fn square(n: Int) -> Int = n * n'
      )
    return ir
  }
  try {
    if (source.length > 60000) throw Error('Scalar module exceeds preview size limit')
    compiler ??= new WebAssembly.Module(fromBase64(seedBytes))
    const bytes = seedCompile(compiler, source)
    const mod = new WebAssembly.Module(bytes)
    if (WebAssembly.Module.imports(mod).length) throw Error('Unexpected WebAssembly import')
    let raw = ''
    for (const b of bytes) raw += String.fromCharCode(b)
    ir.wasm = { names, base64: btoa(raw) }
  } catch (error) {
    if (strict) fail({ at: 0 }, error.message, 'W0102')
    ir.wasmFallback = error.message
  }
  return ir
}
export function emitWasm(ir) {
  ir = clientProgram(ir)
  if (!ir.wasm) linkScalars(ir, true)
  return fromBase64(ir.wasm.base64)
}
