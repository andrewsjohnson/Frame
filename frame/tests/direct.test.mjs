import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { compile } from '../src/check.mjs'
import { emitReact, emitReactClient } from '../src/web.mjs'
const src = `component Score(start:Int=9) {
 state score = start
 action minus(){ edit { score -= 2 } }
 view { Title("Points {score}") Button("Subtract",onPress:minus) }
}`
test('Direct uses slot names and preserves client exports', () => {
  const ir = compile(src)
  const js = emitReact(ir, { direct: true })
  assert.match(js, /s0=\(s0-\(2\)\)\|0/)
  assert.doesNotMatch(js, /const program|localEngine/)
  for (const name of ['configure', 'jsonSource', 'querySource', 'createResourceCache'])
    assert.ok(js.includes('export function ' + name))
  assert.ok(emitReactClient(ir, { direct: true }).startsWith("'use client'"))
  assert.ok(emitReact(ir).includes('const program'))
})
test('potentially failing arithmetic and unsupported calls preserve original output', () => {
  for (const input of [
    src.replace('score -= 2', 'score = score / score'),
    src.replace('score -= 2', 'score = score % 0'),
    src.replace('onPress:minus', 'onPress:minus, quiet:true')
  ]) {
    const ir = compile(input)
    assert.equal(emitReact(ir, { direct: true }), emitReact(ir))
  }
})

test('nested layouts, boolean bindings and transitive lets specialize together', () => {
  const ir = compile(`component Score(start:Int=9, ready:Bool=false) {
   state score = start
   state active = ready
   let doubled = score * 2
   let valid = doubled >= 2 && !active
   action flip() { edit { active = !active } }
   view { Column { Title("{doubled} {valid}") Row { Toggle("On",bind active) Button("Flip",onPress:flip) } } }
 }`)
  const js = emitReact(ir, { direct: true })
  assert.match(js, /function DirectFrame/)
  assert.match(js, /Math.imul/)
  assert.match(js, /defaultChecked/)
  assert.equal(emitReact(ir, { direct: true, local: false }), emitReact(ir, { local: false }))
})
test('direct refuses live prop dependencies, unsafe arithmetic, unsupported trees and partial edits', () => {
  for (const text of [
    src.replace('Points {score}', 'Points {start}'),
    src.replace('score -= 2', 'score = score % (score - 1)'),
    src.replace('Title("Points {score}")', 'if score > 0 { Text("OK", part:label) }'),
    src
      .replace('state score = start', 'state score = start state other = 0')
      .replace('score -= 2', 'score -= 2 other = 1 / score')
  ]) {
    const ir = compile(text)
    assert.equal(emitReact(ir, { direct: true }), emitReact(ir))
  }
})

test('Direct emits guarded arithmetic, multi-field edits and dynamic button state', () => {
  const ir = compile(`component Pricing() {
    state seats = 1
    state rate = 25
    let subtotal = seats * rate
    let tax = subtotal * 8 / 100
    let total = min(subtotal + tax, 9999)
    action increase() { edit { seats += 1 rate = clamp(rate + seats,1,100) } }
    view {
      Title("{total}")
      if seats % 2 == 0 { Text("Even") } else { ErrorText("Odd") }
      Button("Add",onPress:increase,enabled:total < 9999)
    }
  }`)
  const js = emitReact(ir, { direct: true })
  assert.match(js, /function DirectFrame/)
  assert.match(js, /useSyncExternalStore/)
  assert.match(js, /Math.min\(100,Math.max\(1,/)
  // Initialization and one update. The second assignment must not cause
  // another evaluation of the shared dependency chain.
  assert.equal(js.match(/s2=Math.imul\(s0,s1\)/g).length, 2)
  assert.doesNotMatch(js, /localEngine|createLocalComponent/)
})

test('Direct requires immutable keys, static row labels and a local boolean predicate', () => {
  const board = `record Item { code: String, on: Bool }
component Items(initial: List<Item>) {
  state items = initial
  let live = count(filter(items, x => x.on))
  view {
    Title("{live} enabled")
    for item in items key item.code {
      Row { Text("{item.code}") Toggle("On",bind item.on) }
    }
  }
}`
  for (const text of [
    board,
    board.replace('x.on', '!x.on'),
    board.replace('filter(items, x => x.on)', 'items')
  ]) {
    const js = emitReact(compile(text), { direct: true })
    assert.match(js, /function DirectFrame/)
    assert.match(js, /R0602/)
    assert.doesNotMatch(js, /localRows|createLocalComponent|const program/)
  }
  for (const text of [
    board.replace('x.on', 'x.on && x.code != ""'),
    board.replace('Text("{item.code}")', 'Text("{item.on}")'),
    board.replace('Text("{item.code}")', 'Text("{live}")'),
    board.replace('Text("{item.code}")', 'Toggle("Also on",bind item.on)'),
    board
      .replace('key item.code', 'key lower(item.code)')
      .replace('Toggle("On",bind item.on)', 'Text("OK")')
  ]) {
    const ir = compile(text)
    assert.equal(emitReact(ir, { direct: true }), emitReact(ir))
  }
})

test('build reports Direct selection and preserves maps and unsupported output', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'frame-direct-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'Score.frame'),
    out = join(dir, 'Score.mjs')
  const cli = fileURLToPath(new URL('../bin/frame.mjs', import.meta.url))
  function build(target, ...flags) {
    const log = execFileSync(
      process.execPath,
      [cli, 'build', file, '--target', target, '--force', '-o', out, ...flags],
      { encoding: 'utf8' }
    )
    return { log, js: readFileSync(out, 'utf8') }
  }
  writeFileSync(file, src)
  const client = build('react-client', '--direct')
  assert.match(client.log, /specialized React/)
  assert.match(client.js, /^'use client'/)
  assert.match(client.js, /function DirectFrame/)
  const mapped = build('react', '--direct', '--source-map')
  assert.match(mapped.log, /fallback .*source maps/)
  assert.equal(mapped.js, build('react', '--source-map').js)
  const other = spawnSync(process.execPath, [cli, 'build', file, '--target', 'html', '--direct'], {
    encoding: 'utf8',
    cwd: dir
  })
  assert.equal(other.status, 1)
  assert.match(other.stderr, /React target/)
  writeFileSync(file, src.replace('Points {score}', 'Points {start}'))
  const fallback = build('react', '--direct')
  assert.match(fallback.log, /fallback .*live binding/)
  assert.equal(fallback.js, build('react').js)
})

test('invalid slider ranges preserve the regular runtime error path', () => {
  const slider = (range) =>
    compile(`component Step() {
     state value = 5
     view { Slider("Step", bind value, range: ${range}) }
  }`)
  const regular = slider('7..1')
  assert.equal(emitReact(regular, { direct: true }), emitReact(regular))
  for (const limits of ['1..7', '1..1']) {
    assert.match(emitReact(slider(limits), { direct: true }), /function DirectFrame/)
  }
})
