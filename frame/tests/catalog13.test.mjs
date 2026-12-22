import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { compile } from '../src/check.mjs'
import { compileProject } from '../src/project.mjs'
import { componentCatalog, verifiedCatalog } from '../src/component-catalog.mjs'
import { emitReact } from '../src/web.mjs'

const source = `theme Paper {
 colors { primary = #bc331a }
 dark { colors.primary = #fc8571 }
}
style headline: Title {
 color: colors.primary
 when hover { color: colors.primaryHover }
}
// Internal discussion
/// Use for a single item.
/// Keep it brief.
component Card(name: String, qty: Int = 2) {
 state privateNote = "hidden note"
 view { Title(name, style: headline, part: heading) }
}`
const tests = `import "./Card.frame"
// Exclude this note.
test "Has a heading" {
    mount Card("a//b") // Hide this, too
    expect Title("a//b")
}
test "Simple" { mount Card("B") expect Title("B") }`
const options = { file: 'Card.frame', source }

test('catalog reports source locations, opt-in usage guidance, props, parts, tokens and conditions', () => {
  const data = componentCatalog(compile(source), options)
  assert.equal(data.schema, 'frame.catalog/1')
  assert.deepEqual(data.roots, ['Card'])
  assert.deepEqual(data.examples, [])
  const [card] = data.components
  assert.equal(card.line, source.slice(0, source.indexOf('component Card')).split('\n').length)
  assert.equal(card.source, 'Card.frame')
  assert.equal(card.usage, 'Use for a single item. Keep it brief.')
  assert.deepEqual(card.props, [
    { name: 'name', type: 'String', required: true },
    { name: 'qty', type: 'Int', required: false }
  ])
  assert.deepEqual(card.parts, [{ name: 'heading', widget: 'Title' }])
  assert.ok(card.tokens.includes('colors.primary'))
  assert.ok(card.conditions.includes('hover'))
  assert.deepEqual(
    data.themes[0].tokens.find((v) => v.name === 'colors.primary'),
    { name: 'colors.primary', type: 'Color', light: '#bc331a', dark: '#fc8571' }
  )
  assert.doesNotMatch(JSON.stringify(data), /Internal discussion|privateNote|hidden note/)
})

test('server-only code, providers and initial inputs stay outside client documentation', () => {
  const server = `server source archive.featured() -> String
client component Item(start: String) { view { Title(start) } }
/// Secret provider note
server component Page() { view { Item("server value") } }`
  const data = componentCatalog(compile(server), { source: server })
  assert.deepEqual(data.roots, ['Item'])
  assert.doesNotMatch(JSON.stringify(data), /archive|Page|Secret|server value/)
})

test('verified examples re-run independently and preserve string literals, never adjacent tests or comments', async () => {
  const ir = compile(source)
  const data = await verifiedCatalog(tests, ir, options)
  assert.equal(data.testTarget, './Card.frame')
  assert.equal(data.examples.length, 2)
  for (const example of data.examples) {
    assert.equal(example.status, 'passed')
    assert.equal(example.component, 'Card')
    assert.equal(example.assertions, 1)
    const replay = await verifiedCatalog('import "./Card.frame"\n' + example.test, ir)
    assert.equal(replay.examples.length, 1)
    assert.equal(replay.examples[0].status, 'passed')
  }
  assert.match(data.examples[0].test, /a\/\/b/)
  assert.doesNotMatch(JSON.stringify(data), /Exclude this|Hide this/)
  assert.doesNotMatch(emitReact(ir), /Has a heading|a\/\/b|Keep it brief/)
  await assert.rejects(verifiedCatalog(tests.replace('mount Card', 'mount Nope'), ir))
})

test('linked entry and component names remain readable in the catalog', async () => {
  const ir = compileProject(
    {
      'App.frame': 'import { Badge } from "./Badge"\ncomponent App() {view {Badge("Ink")}}',
      'Badge.frame': 'export component Badge(label:String) {view {Text(label)}}'
    },
    'App.frame'
  )
  const data = await verifiedCatalog(
    'import "./App.frame" test "label" { mount App() expect Text("Ink") }',
    ir
  )
  assert.equal(data.examples[0].component, 'App')
  assert.equal(data.examples[0].status, 'passed')
  assert.deepEqual(data.components.find((c) => c.name === 'App').children, ['Badge'])
  assert.equal(data.components.find((c) => c.name === 'Badge').source, 'Badge.frame')
})

test('catalog CLI emits parseable JSON and exits unsuccessfully if any example failed', (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'frame-catalog-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  writeFileSync(join(cwd, 'Card.frame'), source)
  const runner = fileURLToPath(new URL('../bin/frame.mjs', import.meta.url))
  const run = (file) => spawnSync(process.execPath, [runner, 'catalog', file], { cwd, encoding: 'utf8' })
  const base = run('Card.frame')
  assert.equal(base.status, 0, base.stderr)
  assert.deepEqual(JSON.parse(base.stdout), componentCatalog(compile(source), options))
  for (const fail of [false, true]) {
    writeFileSync(
      join(cwd, 'Card.test.frame'),
      fail ? tests.replace('expect Title("B")', 'expect Title("X")') : tests
    )
    const r = run('Card.test.frame')
    assert.equal(r.status, fail ? 1 : 0, r.stderr)
    const results = JSON.parse(r.stdout).examples
    assert.equal(results[0].status, 'passed')
    assert.equal(results[1].status, fail ? 'failed' : 'passed')
    if (fail) assert.match(results[1].error.message, /found Title\("B"\)/)
  }
})
