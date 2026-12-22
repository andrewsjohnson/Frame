import test from 'node:test'
import assert from 'node:assert/strict'
import { cpSync, writeFileSync, mkdtempSync, rmSync, mkdirSync, utimesSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'

const cli = fileURLToPath(new URL('../bin/frame.mjs', import.meta.url))
function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'frame-inputs-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  mkdirSync(join(dir, 'tests'))
  const put = (f, text) => writeFileSync(join(dir, f), text)
  const env = { ...process.env }
  delete env.NODE_TEST_CONTEXT
  delete env.NODE_OPTIONS
  function run(full = false, exit = 0) {
    const flags = full ? [] : ['--changed']
    const r = spawnSync(process.execPath, [cli, 'test', ...flags, '--explain'], {
      cwd: dir,
      env,
      encoding: 'utf8'
    })
    assert.equal(r.status, exit, r.stderr + r.stdout)
    return r.stdout
  }
  const spec = (names) => put('tests/inputs.json', JSON.stringify(names))
  return { put, run, spec, dir }
}
const body = `import test from 'node:test'
test('ok',()=>{})`
test('content, transitive re-exports, and declared Frame inputs invalidate just the consuming file', (t) => {
  const { dir, put, run, spec } = fixture(t)
  put('button.frame', 'component Card() { view {} }')
  put('theme.mjs', 'export const gap=8')
  put('inner.mjs', "export { gap } from './theme.mjs'")
  put(
    'tests/card.test.mjs',
    `import {gap} from '../inner.mjs'
import {readFileSync} from 'node:fs'
import test from 'node:test'
test('card',()=>{if(!gap||!readFileSync('button.frame','utf8'))throw Error()})`
  )
  put('tests/other.test.mjs', body)
  spec({ 'card.test.mjs': { inputs: ['button.frame'] }, 'other.test.mjs': { inputs: [] } })
  assert.match(run(), /2 ran · 0 reused/)
  utimesSync(join(dir, 'button.frame'), 1000, 1000)
  assert.match(run(), /0 ran · 2 reused/)
  put('button.frame', 'component Card() { view { Text("Hello") } }')
  utimesSync(join(dir, 'button.frame'), 1000, 1000)
  const update = run()
  assert.match(update, /RUN +tests\/card.test.mjs · changed button.frame/)
  assert.match(update, /1 ran · 1 reused/)
  put('theme.mjs', 'export const gap=9')
  assert.match(run(), /changed theme.mjs/)
  assert.match(run(), /0 ran · 2 reused/)
  assert.match(run(true), /2 ran · 0 reused/)
})
test('failures, skipped tests, missing inputs and undeclared suites never produce a reusable result', (t) => {
  const { put, run, spec } = fixture(t)
  put('tests/x.test.mjs', body)
  assert.match(run(), /no input declaration/)
  spec({ 'x.test.mjs': { inputs: ['absent.frame'] } })
  assert.match(run(), /absent.frame/)
  spec({ 'x.test.mjs': { inputs: [] } })
  put('tests/x.test.mjs', body.replace('()=>{}', '()=>{throw Error("fail")}'))
  for (let i = 0; i < 2; i++) assert.match(run(false, 1), /1 ran · 0 reused · 1 failed/)
  put('tests/x.test.mjs', body.replace("test('ok'", "test.skip('ok'"))
  for (let i = 0; i < 2; i++) assert.match(run(), /Result not cached/)
  put('tests/x.test.mjs', body)
  assert.match(run(), /1 ran · 0 reused/)
  assert.match(run(), /0 ran · 1 reused/)
  put('.frame-cache/tests-v1.json', 'broken')
  assert.match(run(), /1 ran · 0 reused/)
})
test('editing a fixture during a passing run cannot certify its new contents', (t) => {
  const { put, run, dir, spec } = fixture(t)
  spec({ 'x.test.mjs': { inputs: ['input.frame'] } })
  put('input.frame', 'old')
  put(
    'tests/x.test.mjs',
    body + "\nimport {writeFileSync} from 'node:fs'\nwriteFileSync('input.frame','new')"
  )
  assert.match(run(), /Inputs changed during this run/)
  assert.equal(readFileSync(join(dir, 'input.frame'), 'utf8'), 'new')
  assert.match(run(), /1 ran · 0 reused/)
  assert.match(run(), /0 ran · 1 reused/)
})

test('a Frame entry tracks its reachable relative imports and drops removed dependencies', (t) => {
  const { put, run, spec, dir } = fixture(t)
  mkdirSync(join(dir, 'lib'))
  put('lib/Leaf.frame', 'export fn value() -> String = "One"')
  put('lib/Card.frame', 'import { value } from "./Leaf"\nexport component Card(){ view{Text(value())} }')
  put('Main.frame', 'import { Card } from "./lib/Card.frame"\ncomponent Main(){ view{Card()} }')
  put('tests/library.test.mjs', body)
  put('tests/other.test.mjs', body)
  spec({ 'library.test.mjs': { inputs: ['Main.frame'] }, 'other.test.mjs': { inputs: [] } })
  assert.match(run(), /2 ran · 0 reused/)
  assert.match(run(), /0 ran · 2 reused/)
  put('lib/Leaf.frame', 'export fn value() -> String = "Two"')
  const changed = run()
  assert.match(changed, /changed lib\/Leaf.frame/)
  assert.match(changed, /1 ran · 1 reused/)
  put('lib/Card.frame', 'export component Card(){view{Text("Done")}}')
  assert.match(run(), /1 ran · 1 reused/)
  put('lib/Leaf.frame', '')
  assert.match(run(), /0 ran · 2 reused/)
  put('Main.frame', 'import { Other } from "./Missing"\ncomponent Main(){view{Other()}}')
  for (let n = 0; n < 2; n++) assert.match(run(), /Missing\.frame/)
})

// Exercise the actual emitter. TypeScript declaration text must not make
// all tests importing the SDK look like they depend on dynamic modules.
test('a suite using the RSC declaration emitter is reusable across unchanged builds', (t) => {
  const { dir, put, spec, run } = fixture(t)
  cpSync(new URL('../src/', import.meta.url), join(dir, 'src'), { recursive: true })
  put(
    'tests/emitter.test.mjs',
    `import test from 'node:test'
import assert from 'node:assert/strict'
import { emitRSCDeclarations } from '../src/declarations.mjs'
test('export',()=>assert.equal(typeof emitRSCDeclarations,'function'))`
  )
  spec({ 'emitter.test.mjs': { inputs: [] } })
  assert.match(run(), /1 ran · 0 reused/)
  assert.match(run(), /0 ran · 1 reused/)
  const path = 'src/declarations.mjs'
  put(path, readFileSync(join(dir, path), 'utf8') + '\n// changed declaration emitter')
  assert.match(run(), /changed src\/declarations\.mjs/)
})
