import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { compile, compileProject, mount } from '../src/index.mjs'
import { emitC } from '../src/native.mjs'
import { emitReact } from '../src/web.mjs'
import { localPlan } from '../src/local-plan.mjs'
import { localStore } from '../src/local-react.mjs'
import { formatFrame } from '../src/format.mjs'

const cc = process.env.CC || 'cc'
const skip = spawnSync(cc, ['--version']).error?.code === 'ENOENT' ? 'No C compiler available' : false
const wrap = (body, params = 'n: Int = 1, f: Float = 2.5') => `component A(${params}) {\n${body}\n}`
const text = (body, props) => {
  const m = mount(compile(wrap(body)), { props })
  try {
    return m.getSnapshot().view[0].args.text
  } finally {
    m.dispose()
  }
}
const error = (body) => {
  try {
    compile(wrap(body))
  } catch (e) {
    return e.code + ' ' + e.message
  }
  return 'ok'
}
const counter = `component A(start: Int = 0) {
  state n = start
  state on = false
  let size = if n > 3 { 100 } else if n > 1 { 10 } else { 1 }
  action up() { edit { n = if on { n + 2 } else { n + 1 }
 on = if on { false } else { true } } }
  view { Text("n={n} size={size}") Button("Up", onPress: up) }
}`

test('an if value picks one branch, nests and works as an operand', () => {
  const body = 'let a = if n == 1 { "one" } else if n == 2 { "two" } else { "many" } view { Text(a) }'
  assert.deepEqual(
    [1, 2, 3].map((n) => text(body, { n })),
    ['one', 'two', 'many']
  )
  assert.equal(text('view { Text("{(if n == 1 { 2 } else { 3 }) * 10}") }'), '20')
  assert.equal(text('view { Text("{10 / (if n == 0 { 1 } else { n })}") }', { n: 0 }), '10')
  // The untaken branch never runs.
  assert.equal(text('let a = if n == 0 { 0 } else { 10 / n } view { Text("{a}") }', { n: 0 }), '0')
})

test('branches share one type and always produce a value', () => {
  const view = ' view { Text("x") }'
  assert.match(error('let a = if n == 1 { 1 }' + view), /^E0605 .*needs an else/)
  assert.match(error('let a = if n == 1 { 1 } else { "x" }' + view), /^E0301 Both branches/)
  assert.match(error('let a = if n { 1 } else { 2 }' + view), /^E0301 Expected Bool/)
  assert.match(
    error('action go() { edit {} } view { Button("x", onPress: if n == 1 { go } else { go }) }'),
    /^E/
  )
  assert.equal(text('let a = if n == 1 { 1 } else { 2.5 } view { Text("{a / 2}") }'), '0.5')
  assert.equal(error('let xs: List<Int> = if n == 1 { [] } else { [1] }' + view), 'ok')
})

test('conditional values keep their braces inside interpolation', () => {
  assert.equal(text('view { Text("a {if n == 1 { 1 } else { 2 }} b {n}") }'), 'a 1 b 1')
  // Text that only looks nested keeps its earlier meaning.
  assert.equal(text('view { Text("{a {n} c}") }'), '{a 1 c}')
  assert.equal(text('view { Text("open { and {n}") }'), 'open { and 1')
})

test('styles choose tokens and values', () => {
  const ir = compile(
    wrap(
      'view { Text("x", padding: if n == 1 { space.sm } else { 4px }, color: if n == 1 { #112233 } else { colors.primary }) }'
    )
  )
  const styles = (n) => JSON.stringify(mount(ir, { props: { n } }).getSnapshot().view[0])
  assert.notEqual(styles(1), styles(2))
  assert.match(error('view { Text("x", padding: if n == 1 { 1 } else { 2 }) }'), /^E/)
})

test('filtered rows stay writable when both branches share a source', () => {
  const app = (no) => `record R { id: Int, title: String }
component A() {
  state rows = [R(1, "a"), R(2, "b")]
  state all = false
  let shown = if all { rows } else { ${no} }
  view { for r in shown key r.id { TextField("Title", bind r.title) } }
}`
  compile(app('rows.filter(r => r.id == 2)'))
  assert.throws(() => compile(app('[R(3, "c")]')), /Cannot bind a computed row/)
})

test('else if selects one view and matches the nested spelling', () => {
  const flat = 'view { if n == 1 { Text("1") } else if n == 2 { Text("2") } else { Text("3") } }'
  const nested = 'view { if n == 1 { Text("1") } else { if n == 2 { Text("2") } else { Text("3") } } }'
  for (const n of [1, 2, 3]) {
    assert.equal(text(flat, { n }), String(n))
    assert.equal(text(nested, { n }), String(n))
  }
  assert.equal(error('view { if n == 1 { Text("1") } else if n == 2 { Text("2") } }'), 'ok')
})

test('the interpreter, local renderer and Direct output agree', async () => {
  const ir = compile(counter)
  const m = mount(ir)
  const plan = localPlan(ir)
  assert.ok(plan)
  const store = localStore(ir, ir.components.at(-1), plan, {}, { onError: assert.fail })
  const seen = []
  for (let i = 0; i < 5; i++) {
    const label = m.getSnapshot().view[0].args.text
    assert.equal(store.tree[0].value, label)
    seen.push(label)
    await m.dispatch('up')
    store.tree[1].value.onPress()
  }
  assert.deepEqual(seen, ['n=0 size=1', 'n=1 size=1', 'n=3 size=10', 'n=4 size=100', 'n=6 size=100'])
  // Direct accepts one edit per action, so give it a smaller program.
  const single = `component A(start: Int = 0) {
  state n = start
  let size = if n > 3 { 100 } else { 1 }
  action up() { edit { n += 1 } }
  view { Text("n={n} size={size}") Button("Up", onPress: up) }
}`
  const js = emitReact(compile(single), { direct: true })
  assert.match(js, /s1=\(\(s0>3\)\?100:1\)/)
  assert.doesNotMatch(js, /const program|localEngine/)
})

test('the native target chooses the same branches', { skip }, (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'frame-choose-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  writeFileSync(join(dir, 'out.c'), emitC(compile(counter)))
  const built = spawnSync(cc, ['-std=c11', 'out.c', '-o', 'app'], { cwd: dir, encoding: 'utf8' })
  assert.equal(built.status, 0, built.stderr)
  const run = spawnSync(join(dir, 'app'), [], { input: '1\n1\n1\nq\n', encoding: 'utf8' })
  assert.deepEqual(run.stdout.match(/n=\d+ size=\d+/g), [
    'n=0 size=1',
    'n=1 size=1',
    'n=3 size=10',
    'n=4 size=100'
  ])
})

test('imported names resolve inside both branches', () => {
  const ir = compileProject(
    {
      'App.frame':
        'import { big as large, small } from "./lib"\ncomponent A(n: Int = 1) { view { Text("{if n == 1 { large(n) } else { small(n) }}") } }',
      'lib.frame': 'export fn big(n: Int) -> Int = n * 100\nexport fn small(n: Int) -> Int = n * 3'
    },
    'App.frame'
  )
  const at = (n) => mount(ir, { props: { n } }).getSnapshot().view[0].args.text
  assert.deepEqual([at(1), at(2)], ['100', '6'])
})

test('min, max and clamp accept Float without mixing number types', () => {
  assert.equal(
    text('view { Text("{min(f, 1.5)} {max(1, f)} {clamp(f, 0, 2)} {f.max(3)}") }'),
    '1.5 2.5 2 3'
  )
  assert.equal(text('view { Text("{min(n, 4)} {clamp(9, 0, 5)} {max(1, 2) + 1}") }'), '1 5 3')
  assert.match(error('let a = min(n, f) view { Text("{a}") }'), /^E0301 Expected Float, found Int/)
  assert.match(error('let a = min(f, n) view { Text("{a}") }'), /^E0301 Expected Float, found Int/)
  assert.match(error('let a = max("a", "b") view { Text(a) }'), /^E0301 Expected Int, found String/)
})

test('formatting is stable and breaks every branch together', () => {
  const short =
    'component A(n: Int = 1) {\n    let a = if n == 1 { 1 } else { 2 }\n\n    view {\n        if n == 1 {\n            Text("a")\n        } else if n == 2 {\n            Text("b")\n        }\n    }\n}\n'
  assert.equal(formatFrame(short), short)
  const long = short.replace('{ 1 } else { 2 }', `{ "${'a'.repeat(60)}" } else { "b" }`)
  const once = formatFrame(long)
  assert.match(once, /if n == 1 \{\n {8}"a+"\n {4}\} else \{\n {8}"b"\n {4}\}/)
  assert.equal(formatFrame(once), once)
})
