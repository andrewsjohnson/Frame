import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Script } from 'node:vm'
import { compile, compileProject, formatFrame, runTests, splitProgram } from '../src/index.mjs'
import { emitReact, emitRSC } from '../src/web.mjs'
import { firstEdition, find, problem, readEdition } from '../examples/tidepress/collection.mjs'
import { localLibrary } from '../examples/tidepress/local.mjs'
import { makePrintControls } from '../examples/tidepress/controls.mjs'
const read = (f) => readFileSync(f, 'utf8')
const files = Object.fromEntries(
  ['Studio.frame', 'Page.frame', 'Catalog.frame'].map((f) => [f, read('examples/tidepress/' + f)])
)
const app = compileProject(files, 'Studio.frame')
const page = compileProject(files, 'Page.frame')
const sample = firstEdition[0]
test('one linked print editor compiles for both hosts and reveals only public sources', () => {
  const { client } = splitProgram(page)
  const outputs = emitRSC(page)
  assert.match(outputs['Frame.server.mjs'], /archive\.first/)
  for (const code of [outputs['Frame.client.mjs'], emitReact(app)]) {
    assert.doesNotMatch(code, /archive\.first/)
    assert.match(code, /prints\.save/)
  }
  assert.deepEqual(client.sources.map((s) => s.name).sort(), ['prints.find', 'prints.save'])
  assert.deepEqual(
    Object.keys(makePrintControls({})).sort(),
    client.components
      .filter((c) => c.react)
      .map((c) => c.hostName)
      .sort()
  )
  for (const name of Object.keys(files)) assert.equal(formatFrame(files[name]), files[name])
})
test('an explicit stub checks Frame behavior without mounting or serializing React controls', async () => {
  const text = read('tests/Tidepress.test.frame')
  const { passed, results } = await runTests(text, app, { trace: true })
  assert.equal(passed, 3, JSON.stringify(results.map((r) => r.error)))
  assert.doesNotMatch(JSON.stringify(results), /PrintShelf|InkSet|PrintPreview|ExportPrint/)
  const real = await runTests(text.replaceAll(' stub react', ''), app)
  assert.equal(real.failed, 3)
  assert.match(real.results[0].error.message, /React host/)
  assert.equal(formatFrame(text, { test: true }), text)
})
test('a rejected or unavailable save leaves the edition intact and does not mask the error', async () => {
  const data = new Map()
  const lib = localLibrary(() => ({
    getItem: (key) => data.get(key),
    setItem: (key, value) => data.set(key, value)
  }))
  const write = lib.actions['prints.save']
  const reply = await write({ item: { ...sample, title: 'X' } })
  assert.equal(reply.failure.tag, 'InvalidTitle')
  assert.equal(data.size, 0)
  const edited = { ...sample, title: 'North wind' }
  assert.deepEqual(await write({ item: edited }), { ok: true, value: edited })
  assert.deepEqual(lib.read()[0], edited)
  assert.equal(find(lib.read(), 'HIGH TIDE').length, 0)
  assert.deepEqual(find(lib.read(), 'north wind'), [edited])
  assert.equal(find(lib.read(), 'Iris').length, 1)
  const disabled = localLibrary(() => {
    throw Error('private')
  })
  assert.deepEqual(await disabled.actions['prints.save']({ item: edited }), {
    ok: false,
    failure: { tag: 'WriteFailed', values: [] }
  })
  assert.throws(() => readEdition('[{}]'), /Invalid collection/)
  assert.equal(firstEdition[0].title, 'High tide')
})
test('reject out-of-range controls and forged layout values before saving or rendering', () => {
  for (const change of [
    { id: 0 },
    { id: 7 },
    { id: 3.1 },
    { palette: '__proto__' },
    { swell: 100 },
    { seed: 999 },
    { density: 0 },
    { title: 'a\nb' },
    { title: 'x'.repeat(37) }
  ])
    assert.ok(problem({ ...sample, ...change }))
  for (const item of firstEdition) assert.equal(problem(item), undefined)
})
test('portable application contains its own fonts and scripts and no server source', () => {
  const html = read('demo/Tidepress.html')
  assert.doesNotMatch(html, /archive\.first|<script[^>]+src=|@import\s|url\(['"]?https?:/i)
  assert.match(html, /data:font\/woff2;base64,/)
  const scripts = Array.from(html.matchAll(/<script(?: type="module")?>([\s\S]*?)<\/script>/g))
  assert.equal(scripts.length, 2)
  for (const block of scripts) new Script(block[1])
})
test('migration to declared failures requires an explicit decision at the old call site', () => {
  const old = 'source read()->String component A(){latest action go(){let text=try await read()}view{}}'
  const declared = 'type Issue=Unavailable ' + old.replace('->String', '->String throws Issue')
  assert.doesNotThrow(() => compile(old))
  assert.throws(() => compile(declared), { code: 'E2403' })
  const revised = declared.replace(
    'await read()',
    'await read() recover {Unavailable=>fail "Try again."}'
  )
  assert.doesNotThrow(() => compile(revised))
})
