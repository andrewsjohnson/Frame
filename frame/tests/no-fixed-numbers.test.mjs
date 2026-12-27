// Numbers that used to be fixed outside the compiler's size limits. Each test
// passes a count or a value that an earlier cap refused.
import test from 'node:test'
import assert from 'node:assert/strict'
import { compile, createServerPage, mount, splitProgram } from '../src/index.mjs'
import { allErrors } from '../src/parser.mjs'
import { diagnostics } from '../src/editor.mjs'
import { createResourceCache } from '../src/pool.mjs'
import { createDebugSession } from '../src/history.mjs'
import { runTests } from '../src/testing.mjs'
import { trace } from '../src/trails.mjs'

const seq = (n, make) => Array.from({ length: n }, (_, i) => make(i))
const failures = (run) => {
  try {
    run()
    return []
  } catch (error) {
    return allErrors(error)
  }
}

test('every independent problem is reported, however many there are', () => {
  const source = 'component A() { view { ' + 'Text(1) '.repeat(300) + '} }'
  const found = failures(() => compile(source))
  assert.equal(found.length, 300)
  assert.equal(new Set(found.map((e) => e.at)).size, 300)
  assert.equal(diagnostics(source).length, 300)
})

test('a server page draws more than 512 components', () => {
  const ir = compile(`record Item { id: Int, name: String }
server component Line(item: Item) { view { Text(item.name) } }
server component Page(items: List<Item>) {
    view { for item in items key item.id { Line(item: item) } }
}`)
  const h = (type, props, ...children) => ({ type, props: props ?? {}, children: children.flat(9) })
  const draw = createServerPage(
    { createElement: h, Fragment: 'f', Suspense: 's' },
    splitProgram(ir),
    null,
    {}
  )
  const out = draw({ items: seq(1500, (id) => ({ id, name: 'Item ' + id })) })
  assert.ok(JSON.stringify(out).split('Item ').length - 1 >= 1500)
})

test('one test mounts more than 512 components', async () => {
  const ir = compile(`component Dot(n: Int) { view { Text("dot {n}") } }
component App(items: List<Int>) { view { for n in items key n { Dot(n: n) } } }`)
  const result = await runTests(
    'import "./App.frame"\ntest "many" {\n    mount App(items: [' +
      seq(800, (i) => i).join(', ') +
      '])\n    expect Text("dot 799")\n}\n',
    ir
  )
  assert.equal(result.passed, 1, JSON.stringify(result.results).slice(0, 300))
})

test('ranges that had an arbitrary top now have none', () => {
  const field = (lines) =>
    `component A() { state note = ""\n view { TextField("Note", bind note, lines: ${lines}) } }`
  assert.ok(compile(field(200)))
  assert.throws(() => compile(field(0)), { code: 'E0416' })
  const grid = (columns, scale) =>
    `component A() { view { Grid(columns: ${columns}) { Text("x", scale: ${scale}) } } }`
  assert.ok(compile(grid(120, 25.0)))
  assert.throws(() => compile(grid(0, 1.0)), { code: 'E0802' })
  assert.ok(trace(2000))
  assert.throws(() => trace(0), /1 or more/)
  assert.ok(createResourceCache({ limit: 100000 }))
  assert.throws(() => createResourceCache({ limit: 0 }), RangeError)
})

test('a wait can be as long as a timer can hold, and no longer', () => {
  const policy = (p) => `source api.find(q: String) -> List<String>
component A() {
    state q = ""
    resource found = api.find(q)${p}
    view { Text("{q}") }
}`
  assert.equal(compile(policy('.debounce(5min)')).components[0].fields[1].debounce, 300000)
  assert.equal(compile(policy('.cacheFor(596h)')).components[0].fields[1].cacheFor, 596 * 3600000)
  assert.throws(() => compile(policy('.cacheFor(597h)')), { code: 'E0701' })
})
