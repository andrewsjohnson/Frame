import { allSteps } from '../src/values.mjs'
import { visitDependencies } from '../src/graph.mjs'

// Show the shortest resolved path from each public entry or component to a
// JS boundary. An action call has its own root separate from the render path.
export function auditEffects(ir, entry) {
  const files = ir.project?.files ?? [{ file: entry, start: 0, end: Infinity, symbols: {}, exports: [] }]
  function unit(d) {
    return files.find((f) => d.at >= f.start && d.at <= f.end) ?? files.at(-1)
  }
  function local(d) {
    return Object.keys(unit(d).symbols).find((k) => unit(d).symbols[k] === d.name) ?? d.name
  }
  const byName = new Map(ir.functions.map((f) => [f.name, f]))
  const paths = new Map()
  const operations = new Map()
  function trace(root, label) {
    const seen = new Set()
    const queue = [[root, [label]]]
    for (const [decl, path] of queue) {
      if (seen.has(decl)) continue
      seen.add(decl)
      if (decl.js) {
        if (!paths.has(decl)) paths.set(decl, [])
        paths.get(decl).push(path)
        continue
      }
      visitDependencies(decl, (kind, node) => {
        if (kind !== 'functions') return
        const target = byName.get(node.name)
        if (target && !seen.has(target)) queue.push([target, [...path, local(target)]])
      })
    }
  }
  for (const d of [...ir.components, ...ir.models]) {
    const label = unit(d).file + '#' + local(d)
    trace({ ...d, actions: [] }, label)
    for (const a of d.actions) {
      const action = label + '.' + a.name
      trace(a, action)
      for (const s of allSteps(a.steps).flatMap((step) =>
        step.k === 'parallel' ? step.reads : [step]
      )) {
        const read = s.value?.target === 'read'
        const reads = read
          ? [{ name: s.value.name, effect: 'Read' }]
          : (s.hostReads ?? (s.value?.k === 'perform' ? [s.value] : []))
        for (const op of reads) {
          const file = unit(a).file
          const key = file + '#' + op.effect + '#' + op.name
          if (!operations.has(key))
            operations.set(key, {
              file,
              name: op.name,
              specifier: read ? 'sources' : 'frame',
              exportName: op.name,
              evidence: read ? 'source' : 'builtin',
              effects: [op.effect],
              async: read,
              loading: 'on action',
              requiresTrust: false,
              paths: []
            })
          const paths = operations.get(key).paths
          const path = [
            action,
            ...(op.via ?? []).map((id) => (byName.has(id) ? local(byName.get(id)) : id)),
            op.name
          ]
          if (!paths.some((p) => p.join('/') === path.join('/'))) paths.push(path)
        }
      }
    }
  }
  for (const f of ir.functions)
    if (unit(f).exports.includes(local(f))) trace(f, unit(f).file + '#' + local(f))
  return ir.functions
    .filter((f) => f.js)
    .map((f) => {
      const { specifier, exportName, evidence, effects, async } = f.js
      return {
        file: unit(f).file,
        name: local(f),
        specifier,
        exportName,
        evidence,
        effects,
        async: !!async,
        loading: evidence === 'checked' ? 'embedded' : evidence === 'assumed' ? 'static' : 'on action',
        requiresTrust:
          evidence === 'assumed' || (evidence === 'declared' && !effects.includes('Foreign')),
        paths: paths.get(f) ?? []
      }
    })
    .concat([...operations.values()])
}

export function printEffects(rows, flags) {
  if (flags.includes('--json')) console.log(JSON.stringify(rows, null, 2))
  else {
    if (!rows.length) console.log('No JavaScript imports or host operations')
    for (const r of rows) {
      console.log(
        r.file +
          ' · ' +
          r.name +
          ' ← ' +
          r.specifier +
          '#' +
          r.exportName +
          ' · ' +
          r.evidence +
          ' ' +
          (r.effects.join(', ') || 'pure') +
          ' · ' +
          r.loading +
          (r.requiresTrust ? ' · requires trust' : '')
      )
      for (const path of r.paths) console.log('  ' + path.join(' → '))
    }
  }
  if (flags.includes('--strict') && rows.some((row) => row.requiresTrust)) {
    console.error(
      'Unverified JavaScript effect claims. Use checked pure adapters or keep the full Foreign effect.'
    )
    process.exitCode = 1
  }
}
