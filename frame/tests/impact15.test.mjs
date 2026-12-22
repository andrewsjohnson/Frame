import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync, readFileSync, cpSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { trace } from '../tools/impact.mjs'
const cli = fileURLToPath(new URL('../bin/frame.mjs', import.meta.url))
function run(cwd, ...args) {
  const r = spawnSync(process.execPath, [cli, ...args, '--json'], { cwd, encoding: 'utf8' })
  if (r.status !== 0) throw Error(r.stderr)
  return JSON.parse(r.stdout)
}
test('impact handles shared parents and cycles', () => {
  const graph = { a: ['b', 'c'], b: ['d'], c: ['d'], d: ['a'] }
  assert.deepEqual(
    [...trace(['a'], (k) => graph[k]).values()],
    [['a'], ['a', 'b'], ['a', 'c'], ['a', 'b', 'd']]
  )
})
test('impact resolves imported component and server parent', () => {
  const data = run('.', 'impact', 'PresetCard', 'examples/library/Search.frame')
  assert.deepEqual(data.consumers[0].chain, ['PresetCard.frame#PresetCard', 'Search.frame#Search'])
  assert.deepEqual(data.candidateTests, ['tests/Library.test.frame'])
  const react = run('.', 'impact', 'PaletteTabs', 'examples/Studio.frame')
  assert.equal(react.consumers[0].id, 'Studio.frame#Studio')
  assert.equal(run('.', 'impact', 'Finder', 'examples/Server.frame').consumers[0].kind, 'server')
  assert.throws(() => run('.', 'impact', 'Missing', 'examples/Server.frame'), /Expected one/)
})
test('diff tracks implementation edits, importers, removals and scope', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'frame15-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  cpSync('examples/library', dir, { recursive: true })
  const put = (file, body) => writeFileSync(join(dir, file), body)
  const context = (...args) => run(dir, 'context', 'Search.frame', ...args)
  const diff = () => context('--since', 'base.json')
  const base = context()
  put('base.json', JSON.stringify(base))
  assert.deepEqual(diff().components, [])
  const file = 'PresetCard.frame'
  put(file, readFileSync(join(dir, file), 'utf8').replace('trails"', 'paths"'))
  const edit = diff()
  assert.deepEqual(
    edit.files.map((f) => f.file),
    [file]
  )
  assert.deepEqual(edit.affectedFiles, ['Search.frame'])
  assert.deepEqual(
    edit.components.map((c) => c.name),
    ['PresetCard']
  )
  put('Search.frame', readFileSync('examples/Counter.frame', 'utf8'))
  const removed = diff()
  assert.deepEqual(removed.removedFiles.sort(), ['Catalog.frame', file])
  assert.ok(removed.removedComponents.includes(file + '#PresetCard'))
  put('base.json', JSON.stringify(context('--focus', 'Counter')))
  assert.throws(diff, /full frame context/)
  put('base.json', JSON.stringify(base))
  put('App.frame', readFileSync('examples/Counter.frame', 'utf8'))
  assert.throws(() => run(dir, 'context', '--since', 'base.json'), /same entry/)
  mkdirSync(join(dir, 'tests'))
  put('tests/bad.test.frame', 'invalid')
  assert.equal(run(dir, 'impact', 'Counter').warnings.length, 1)
})
