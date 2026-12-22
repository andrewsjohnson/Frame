import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { compile, mount } from '../src/index.mjs'
import { emitC } from '../src/native.mjs'
import { emitReact, emitHTML } from '../src/web.mjs'
const file = (name) => readFileSync(new URL('../examples/' + name + '.frame', import.meta.url), 'utf8')
const cli = new URL('../bin/frame.mjs', import.meta.url)
const cc = process.env.CC || 'cc'
const skip = spawnSync(cc, ['--version']).error?.code === 'ENOENT' ? 'No C compiler available' : false
function temp(t) {
  const dir = mkdtempSync(join(tmpdir(), 'frame-test-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}
function native(t, src, input) {
  const d = temp(t)
  writeFileSync(join(d, 'out.c'), emitC(compile(src)))
  const r = spawnSync(cc, ['-std=c11', '-O2', 'out.c', '-o', 'app'], { cwd: d, encoding: 'utf8' })
  assert.equal(r.status, 0, r.stderr)
  const app = spawnSync(join(d, 'app'), [], { input, encoding: 'utf8' })
  assert.equal(app.status, 0, app.stderr)
  return app.stdout
}
test('native counter honors disabled controls and writes', { skip }, (t) => {
  const out = native(t, file('Counter'), '3\n1 4\n2\n2\n3\nq\n')
  assert.match(out, /Unavailable control/)
  assert.match(out, /Count is 8\nDoubled = 16/)
  assert.match(out, /Count is 0\nDoubled = 0[^]*Reset \(disabled\)[^]*$/)
  assert.ok(out.lastIndexOf('Count is 0') > out.indexOf('Count is 8'))
})
test('native swap and branch', { skip }, (t) => {
  const out = native(t, file('Exposure'), '3\nq\n')
  assert.match(out, /Positive image[^]*Negative image/)
  assert.match(out, /Shadows = 88/)
})
test('signed math agrees across backends', { skip }, (t) => {
  const src =
    'component App(){state a=2147483647 state b=0 action go(){edit {a+=1 b=a / -1}} view{Text("{a} {b} ~ 100%") Button("Do",onPress:go)}}'
  const m = mount(compile(src))
  m.dispatch('go')
  const out = native(t, src, '1\nq\n')
  assert.ok(out.includes(m.getSnapshot().view[0].args.text))
})
test('native target refuses graphical or nested programs', () => {
  for (const id of ['Trails', 'Components'])
    assert.throws(() => emitC(compile(file(id))), { code: 'N0101' })
})
test('JS and HTML artifacts parse, and literal closing tags stay inert', () => {
  const ir = compile(file('Trails').replace('All changes saved', '</script><div>'))
  const html = emitHTML(ir)
  const scripts = [...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)]
  assert.equal(scripts.length, 2)
  assert.ok(!html.includes('</script><div>'))
  for (const module of [...scripts.map((m) => m[1]), emitReact(ir)]) {
    const r = spawnSync(process.execPath, ['--input-type=module', '--check'], {
      input: module,
      encoding: 'utf8'
    })
    assert.equal(r.status, 0, r.stderr)
  }
})
test('standalone builds require default entry inputs', () => {
  assert.throws(() => emitHTML(compile('component Root(n:Int){view{Text("{n}")}}')), { code: 'E0601' })
})
test('CLI builds once, refuses overwrite and reports invalid source', (t) => {
  const dir = temp(t)
  const run = (args) =>
    spawnSync(process.execPath, [decodeURIComponent(cli.pathname), ...args], {
      cwd: dir,
      encoding: 'utf8'
    })
  writeFileSync(join(dir, 'Example.frame'), file('Counter'))
  assert.equal(run(['check', 'Example.frame']).status, 0)
  assert.equal(run(['build', 'Example.frame']).status, 0)
  assert.ok(readFileSync(join(dir, 'Example.html'), 'utf8').includes('FrameVendor'))
  assert.equal(run(['build', 'Example.frame']).status, 1)
  writeFileSync(join(dir, 'Bad.frame'), 'component Broken() { state n:Int=true view{} }')
  const bad = run(['check', 'Bad.frame'])
  assert.equal(bad.status, 1)
  assert.match(bad.stderr, /Bad.frame:1:.*E0301/)
})
