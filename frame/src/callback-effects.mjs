import { fail } from './parser.mjs'

// Compute an effect formula after name resolution and argument ordering.
// A term is either a concrete host read or the effect of a callback
// parameter. At a call site substitute the actual callback for its term.
// Only skip definitely unused values. Evaluating a callback factory can
// itself perform work, even if the resulting function is ignored.
export function callbackEffects(functions) {
  const summaries = new Map(),
    visiting = new Set()
  function summarize(fn) {
    if (summaries.has(fn)) return summaries.get(fn)
    if (visiting.has(fn)) fail(fn, 'Recursion is unsupported in this preview at ' + fn.name, 'E0211')
    visiting.add(fn)
    const row = analyze(fn.value)
    visiting.delete(fn)
    summaries.set(fn, row)
    if (fn.params.some((p) => p.type.startsWith('(')))
      fn.callbackEffects = fn.params
        .filter((p) => p.type.startsWith('(') && row.params.has(p.name))
        .map((p) => p.name)
    for (const { effect } of row.reads)
      if (!fn.hostEffects?.includes(effect))
        fail(
          fn,
          'Function ' + fn.name + ' needs effect ' + effect,
          'E2102',
          'Include ' + effect + ' in its effect declaration.'
        )
    return row
  }
  function analyze(root) {
    const params = new Set(),
      reads = new Map()
    function add(read, via) {
      const prior = reads.get(read.name)
      if (!prior || prior.via.length > via.length)
        reads.set(read.name, { name: read.name, effect: read.effect, via })
    }
    function visit(e, path) {
      if (!e || typeof e !== 'object') return
      if (e.k === 'ref' && e.origin === 'param') params.add(e.path[0])
      if (e.k === 'perform') add(e, path)
      if (e.k === 'function' || e.target === 'fn' || e.target === 'builtin') {
        const fn = e.target === 'builtin' ? null : functions.get(e.name)
        const summary = fn && summarize(fn)
        const via = [...path, e.name]
        for (const read of summary?.reads ?? []) add(read, [...via, ...read.via])
        for (const arg of e.args ?? []) {
          const v = arg.value
          if (
            v.type?.startsWith('(') &&
            ['lambda', 'function', 'ref'].includes(v.k) &&
            summary &&
            !summary.params.has(arg.name)
          )
            continue
          visit(v, via)
        }
        return
      }
      for (const child of Object.values(e)) visit(child, path)
    }
    visit(root, [])
    return { params, reads: [...reads.values()] }
  }
  for (const fn of functions.values()) summarize(fn)
  return (expr) => analyze(expr).reads
}
