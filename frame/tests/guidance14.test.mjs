import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
const cli = fileURLToPath(new URL('../bin/frame.mjs', import.meta.url))
function run(cwd, args, ok = true) {
  const r = spawnSync(process.execPath, [cli, ...args], { cwd, encoding: 'utf8' })
  assert.equal(r.status, ok ? 0 : 1, args.join(' ') + ' ' + r.stderr + r.stdout.slice(-200))
  return ok ? r.stdout : r.stderr
}
test('fresh project works outside SDK, guidance survives repeated init', (t) => {
  const base = mkdtempSync(join(tmpdir(), 'frame-guide-'))
  t.after(() => rmSync(base, { recursive: true, force: true }))
  run(base, ['init', 'app'])
  const cwd = join(base, 'app')
  const path = join(cwd, 'AGENTS.md')
  assert.match(readFileSync(path, 'utf8'), /frame context/)
  writeFileSync(path, 'local decisions')
  run(base, ['init', 'app'], false)
  assert.equal(readFileSync(path, 'utf8'), 'local decisions')
  assert.match(run(cwd, ['context']), /increment/)
  run(cwd, ['check', 'App.frame'])
  run(cwd, ['test'])
})
test('documentation is backed by checked examples', () => {
  assert.ok(run('.', ['docs', 'arguments']).includes(readFileSync('docs/Content.frame', 'utf8')))
  for (const [topic, file] of Object.entries({
    '--primer': 'Counter',
    state: 'Counter',
    components: 'Components',
    resources: 'Search',
    actions: 'Rename',
    styling: 'Styles',
    server: 'Server',
    testing: 'Counter'
  })) {
    const path = topic === 'testing' ? 'tests/Counter.test.frame' : 'examples/' + file + '.frame'
    assert.ok(run('.', ['docs', topic]).includes(readFileSync(path, 'utf8')))
    run('.', ['check', path])
  }
  run('.', ['docs', 'unknown'], false)
})
test('linked names, source locations and reverse edges', () => {
  const path = 'examples/library/Search.frame'
  const data = JSON.parse(run('.', ['context', path, '--focus', 'PresetCard', '--json']))
  assert.equal(data.focus, 'PresetCard.frame#PresetCard')
  assert.equal(data.components.length, 2)
  const card = data.components.find((c) => c.id === data.focus)
  assert.equal(card.line, 5)
  assert.equal(card.props[0].type, 'Preset')
  assert.deepEqual(card.parents, [data.root])
  assert.doesNotMatch(JSON.stringify(data), /__Fm_/)
  run('.', ['inspect', 'Missing', path], false)
  run('.', ['context', path, '--focus'], false)
})
test('inspect distinguishes server and client, including mutations', () => {
  const inspect = (name) =>
    JSON.parse(run('.', ['inspect', name, 'examples/Rename.frame', '--json'])).components
  assert.equal(inspect('Page')[0].kind, 'server')
  const rows = inspect('Rename')
  assert.equal(rows.length, 1)
  assert.equal(rows[0].kind, 'client')
  assert.ok(rows[0].sources.includes('catalog.rename'))
  assert.match(rows[0].usage, /Edit one/)
})
