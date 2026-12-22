import { readFileSync, readdirSync, lstatSync } from 'node:fs'
import { resolve } from 'node:path'
import { testEntry } from './test-project.mjs'

// Keep one shortest explanation per consumer, even for diamonds and cycles.
export function trace(roots, next) {
  const paths = new Map(roots.map((id) => [id, [id]]))
  for (const [id, path] of paths)
    for (const parent of next(id)) if (!paths.has(parent)) paths.set(parent, [...path, parent])
  return paths
}

function candidates(path) {
  const tests = [],
    warnings = []
  function scan(dir) {
    for (const item of readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
      a.name.localeCompare(b.name)
    )) {
      const file = dir + '/' + item.name
      if (item.isDirectory()) scan(file)
      if (!item.isFile() || !file.endsWith('.test.frame')) continue
      try {
        if (resolve(testEntry(readFileSync(file, 'utf8'), file)) === resolve(path)) tests.push(file)
      } catch {
        warnings.push('Could not resolve test entry for ' + file)
      }
    }
  }
  if (lstatSync('tests', { throwIfNoEntry: false })?.isDirectory()) scan('tests')
  return { tests, warnings }
}

export function impact(target, index, path, json) {
  const paths = trace([target.id], (id) => index.get(id).parents)
  const consumers = []
  for (const [id, chain] of paths)
    if (id !== target.id)
      consumers.push({ id, kind: index.get(id).kind, line: index.get(id).line, chain })
  const { tests, warnings } = candidates(path)
  const result = {
    schema: 'frame.impact/1',
    target: target.id,
    consumers,
    candidateTests: tests,
    warnings
  }
  if (json) return JSON.stringify(result, null, 2)
  return [
    'Impact · ' + target.id,
    ...consumers.map((row) => row.chain.join(' → ')),
    ...(consumers.length ? [] : ['No parent components in this entry']),
    'Candidate suites importing this entry · ' + tests.length,
    ...tests,
    ...warnings
  ].join('\n')
}

export function delta(current, path) {
  const previous = JSON.parse(readFileSync(path, 'utf8'))
  if (
    previous?.schema !== 'frame.context/1' ||
    previous.version !== current.version ||
    previous.project !== current.project ||
    previous.focus !== undefined ||
    !Array.isArray(previous.files) ||
    !previous.files.length ||
    !previous.files.every(
      (f) => typeof f?.file === 'string' && typeof f.hash === 'string' && Array.isArray(f.imports)
    ) ||
    !Array.isArray(previous.components) ||
    !previous.components.every((c) => typeof c?.id === 'string')
  )
    throw Error('Use full frame context --json from the same entry and SDK version as the baseline')
  const oldFiles = new Map(previous.files.map((f) => [f.file, f.hash]))
  const oldRows = new Map(previous.components.map((c) => [c.id, c]))
  const files = new Set(current.files.map((f) => f.file))
  const ids = new Set(current.components.map((c) => c.id))
  const parents = new Map()
  for (const f of current.files)
    for (const dep of f.imports) {
      if (!parents.has(dep)) parents.set(dep, new Set())
      parents.get(dep).add(f.file)
    }
  current.schema = 'frame.delta/1'
  current.removedFiles = [...oldFiles.keys()].filter((file) => !files.has(file))
  current.removedComponents = [...oldRows.keys()].filter((id) => !ids.has(id))
  current.files = current.files.filter((f) => f.hash !== oldFiles.get(f.file))
  const changed = new Set(current.files.map((f) => f.file))
  current.affectedFiles = [...trace([...changed], (id) => parents.get(id) ?? []).keys()].filter(
    (id) => !changed.has(id)
  )
  current.components = current.components.filter(
    (row) =>
      changed.has(row.id.slice(0, row.id.lastIndexOf('#'))) ||
      JSON.stringify(oldRows.get(row.id)) !== JSON.stringify(row)
  )
}
