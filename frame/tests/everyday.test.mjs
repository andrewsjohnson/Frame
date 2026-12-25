import test from 'node:test'
import assert from 'node:assert/strict'
import { compile, compileProject, mount } from '../src/index.mjs'
import { emitReact } from '../src/web.mjs'
import { localPlan } from '../src/local-plan.mjs'
import { localEngine } from '../src/local-eval.mjs'

const text = (value, body = '', head = '') => {
  const m = mount(compile(`${head}\ncomponent A() {\n${body}\nview { Text("{${value}}") }\n}`))
  try {
    return m.getSnapshot().view[0].args.text
  } finally {
    m.dispose()
  }
}
const failure = (source) => {
  try {
    compile(source)
  } catch (e) {
    return e.code + ' ' + e.message + ' | ' + e.hint
  }
  return 'ok'
}

test('text functions', () => {
  const s = 'state s = "Hello, World"'
  for (const [expression, expected] of [
    ['s.length()', '12'],
    ['s.upper()', 'HELLO, WORLD'],
    ['s.startsWith("Hell")', 'true'],
    ['s.endsWith("d!")', 'false'],
    ['s.replace("l", "L")', 'HeLLo, WorLd'],
    ['s.replace("", "x")', 'Hello, World'],
    ['s.split(", ").count()', '2'],
    ['s.split(", ").reverse().join("-")', 'World-Hello'],
    ['" 42 ".toInt() ?? 0', '42'],
    ['"4.5".toInt() ?? 0', '0'],
    ['"9999999999".toInt() ?? 0', '0'],
    ['"-4.5e1".toFloat() ?? 0', '-45'],
    ['"".toFloat() ?? 7', '7']
  ])
    assert.equal(text(expression, s), expected, expression)
  assert.throws(() => text('s.replace("a", s).length()', 'state s = "' + 'a'.repeat(400) + '"'), /65536/)
})

test('list functions return none when nothing matches', () => {
  const xs = 'state xs = [3, 5, 8]\nstate none1: List<Int> = []'
  for (const [expression, expected] of [
    ['xs.first() ?? 0', '3'],
    ['xs.last() ?? 0', '8'],
    ['none1.first() ?? 0', '0'],
    ['xs.at(1) ?? 0', '5'],
    ['xs.at(-1) ?? 9', '9'],
    ['xs.at(3) ?? 9', '9'],
    ['xs.find(x => x > 4) ?? 0', '5'],
    ['xs.find(x => x > 9) ?? 0', '0'],
    ['xs.any(x => x == 8)', 'true'],
    ['xs.all(x => x > 3)', 'false'],
    ['none1.all(x => x > 3)', 'true'],
    ['xs.take(2).count()', '2'],
    ['xs.drop(2).first() ?? 0', '8'],
    ['xs.drop(-1).count()', '3']
  ])
    assert.equal(text(expression, xs), expected, expression)
  assert.equal(text('xs.first() ?? 4', 'state xs: List<Int?> = [none, 1]'), '4')
})

const join = `record Order { id: Int, product: Int }
record Product { id: Int, name: String }
component A(orders: List<Order>, products: List<Product>) {
  let names = orders.map(o => if let p = products.lookup(p => p.id, o.product) { p.name } else { "?" })
  view { Text("{names.filter(n => n != "?").count()} {names.first() ?? ""}") }
}`
test('lookup joins lists that would exhaust a nested filter', () => {
  const props = {
    orders: Array.from({ length: 2000 }, (_, id) => ({ id, product: id % 1500 })),
    products: Array.from({ length: 1000 }, (_, id) => ({ id, name: 'p' + id }))
  }
  const m = mount(compile(join), { props })
  assert.equal(m.getSnapshot().view[0].args.text, '1500 p0')
  // A replaced list gets a new index.
  m.setProps({ ...props, products: [{ id: 0, name: 'new' }] })
  assert.equal(m.getSnapshot().view[0].args.text, '2 new')
  m.dispose()
  const nested = compile(
    'component A(xs: List<Int>) { let a = xs.filter(x => xs.filter(y => y == x).count() > 0) view { Text("{count(a)}") } }'
  )
  assert.throws(
    () => mount(nested, { props: { xs: Array.from({ length: 400 }, (_, i) => i) } }),
    /Work limit.*lookup/
  )
})

test('a key function passed as a parameter is never confused with another', () => {
  const show = (fn, view) => text(view, 'state xs = [1, 2, 3]', fn)
  const pick = 'fn pick(xs: List<Int>, key: (Int) -> Int, id: Int) -> Int? = xs.lookup(key, id)'
  assert.equal(show(pick, 'pick(xs, x => x, 2) ?? 0} {pick(xs, x => x + 1, 2) ?? 0'), '2 1')
  assert.equal(show(pick, 'pick(xs, x => x + 1, 2) ?? 0} {pick(xs, x => x, 2) ?? 0'), '1 2')
  // One inline key at a shared call site, with different lists and values.
  const inline = 'fn pick(xs: List<Int>, id: Int) -> Int? = xs.lookup(x => x % 10, id)'
  assert.equal(show(inline, 'pick(xs, 2) ?? 0} {pick([12, 13], 2) ?? 0} {pick(xs, 3) ?? 0'), '2 12 3')
  // Through a second function, where the key is a parameter twice over.
  const twice = pick + '\nfn relay(xs: List<Int>, key: (Int) -> Int) -> Int? = pick(xs, key, 2)'
  assert.equal(
    show(twice, 'relay(xs, x => x) ?? 0} {relay(xs, x => 4 - x) ?? 0} {relay(xs, x => x - 1) ?? 0'),
    '2 2 3'
  )
})

test('a lookup key reads only its item', () => {
  const source = (key) =>
    `component A(n: Int = 1) { state xs = [1, 2] view { Text("{xs.lookup(${key}, 2) ?? 0}") } }`
  assert.equal(failure(source('x => x')), 'ok')
  assert.match(failure(source('x => x + n')), /^E0312 A lookup key can only read its item/)
  assert.match(failure(source('x => x > 1')), /^E0312|^E0301/)
})

test('with copies a record and keeps unchanged ones', async () => {
  const head = 'record Task { id: Int, title: String, done: Bool, note: String? }'
  const m = mount(
    compile(`${head}
component A() {
  state tasks = [Task(1, "a", false, none), Task(2, "b", false, "n")]
  action finish(id: Int) { edit { tasks = tasks.map(t => if t.id == id { t.with(done: true, note: none) } else { t }) } }
  action same() { edit { tasks = tasks.map(t => t.with(title: t.title)) } }
  view { for t in tasks key t.id { Text("{t.title}{t.done}{t.note ?? "-"}") } }
}`)
  )
  await m.dispatch('finish', 2)
  assert.deepEqual(
    m.getSnapshot().view.map((v) => v.args.text),
    ['afalse-', 'btrue-']
  )
  const before = m.getSnapshot().state.tasks
  await m.dispatch('same')
  assert.equal(m.getSnapshot().state.tasks[0], before[0])
  m.dispose()
  const bad = (call) =>
    failure(
      `${head}\ncomponent A() { state t = Task(1, "a", false, none) view { Text("{(${call}).title}") } }`
    )
  assert.match(bad('t.with()'), /^E0302 Name the fields/)
  assert.match(bad('t.with("x")'), /^E0302 Name the fields/)
  assert.match(bad('t.with(owner: 1)'), /^E0302 Unknown or repeated argument owner/)
  assert.match(bad('t.with(title: 1)'), /^E0301 Expected String, found Int/)
  assert.match(
    failure('component A() { state n = 1 view { Text("{n.with(a: 1)}") } }'),
    /^E0313 with copies a record/
  )
})

test('project functions keep names that newer built-ins also use', () => {
  assert.equal(text('first([4, 5])', '', 'fn first(xs: List<Int>) -> Int = 9'), '9')
  const files = (lib) => ({
    'App.frame':
      'import { size } from "./lib"\nfn first(xs: List<Int>) -> Int = 9\ncomponent A() { view { Text("{first([1])} {size([4])}") } }',
    'lib.frame': lib
  })
  const show = (lib) => mount(compileProject(files(lib), 'App.frame')).getSnapshot().view[0].args.text
  // The other file still gets the built-in, not the entry's function.
  assert.equal(show('export fn size(xs: List<Int>) -> Int = xs.first() ?? 0'), '9 4')
  assert.equal(
    show('fn first(xs: List<Int>) -> Int = 2\nexport fn size(xs: List<Int>) -> Int = first(xs)'),
    '9 2'
  )
  // A private function elsewhere does not hide the built-in here.
  const other = {
    'App.frame':
      'import { size } from "./lib"\ncomponent A() { view { Text("{[7].first() ?? 0} {size([4])}") } }',
    'lib.frame': 'fn first(xs: List<Int>) -> Int = 2\nexport fn size(xs: List<Int>) -> Int = first(xs)'
  }
  assert.equal(mount(compileProject(other, 'App.frame')).getSnapshot().view[0].args.text, '7 2')
})

test('text functions agree in the local renderer', () => {
  const ir = compile(
    'component A() { state s = "Ab" let a = s.upper().replace("B", "c") let n = s.length() action go() { edit { s = "x" } } view { Text("{a}{n}{s.startsWith("A")}") Button("Go", onPress: go) } }'
  )
  assert.ok(localPlan(ir))
  const engine = localEngine(ir, false)
  engine.reset()
  assert.equal(engine.run(ir.components[0].fields[1].value, { s: 'Ab' }), 'Ac')
})

test('text fields check their kinds and lines', () => {
  const field = (args) =>
    failure(`component A() { state s = "" view { TextField("Name", bind s, ${args}) } }`)
  for (const args of [
    'kind: "email"',
    'kind: "password", autofill: "new-password"',
    'lines: 4, showLabel: true'
  ])
    assert.equal(field(args), 'ok', args)
  assert.match(field('kind: "month"'), /^E0416 .*email/)
  assert.match(field('kind: s'), /^E0416/)
  assert.match(field('kind: "email", lines: 3'), /^E0416/)
  assert.match(field('lines: 0'), /^E0416 lines must be/)
  const plain = compile('component A() { state s = "" view { TextField("Name", bind s) } }')
  assert.deepEqual(localPlan(plain).direct, [0])
  const kind = compile(
    'component A() { state s = "" view { TextField("Name", bind s, kind: "email") } }'
  )
  assert.equal(localPlan(kind).textInput, true)
  assert.match(emitReact(kind), /createTextInput/)
})
