import test from 'node:test'
import assert from 'node:assert/strict'
import { compile, compileProject, mount } from '../src/index.mjs'
import { complete } from '../src/editor.mjs'
import { formatFrame } from '../src/format.mjs'

const program = (expression, before = '') => `${before}
component A(names: List<String>) {
    state offset = 1
    let result = ${expression}
    view { Text("{count(result)}") }
}`
function value(expression, before, names = ['a', 'b', 'c']) {
  return mount(compile(program(expression, before)), { props: { names } }).getSnapshot().derived.result
}
function problem(expression, before) {
  try {
    compile(program(expression, before))
  } catch (e) {
    return e.code + ' ' + e.message
  }
}

test('a second callback parameter is the position, from zero', () => {
  assert.deepEqual(value('names.map((name, i) => "{i + offset}. {name}")'), ['1. a', '2. b', '3. c'])
  assert.deepEqual(value('map(names, (name, i) => i)'), [0, 1, 2])
  assert.deepEqual(value('names.map((name: String, i: Int) => i * 2)'), [0, 2, 4])
  assert.deepEqual(value('map(transform: (name, i) => i, items: names)'), [0, 1, 2])
  assert.deepEqual(value('names.map((name, i) => i)', '', []), [])
})

test('positions belong to the list that map receives', () => {
  assert.deepEqual(value('names.filter(n => n != "a").map((n, i) => "{i}{n}")'), ['0b', '1c'])
  assert.deepEqual(value('names.reverse().map((n, i) => "{i}{n}")'), ['0c', '1b', '2a'])
  assert.deepEqual(value('names.map((n, row) => ["x", "y"].map((m, column) => row * 10 + column))'), [
    [0, 1],
    [10, 11],
    [20, 21]
  ])
})

test('named functions and function parameters can receive it', () => {
  const tag = 'fn tag(name: String, i: Int) -> String = "{i}:{name}"\n'
  const each = 'fn each<T, U>(xs: List<T>, f: (T, Int) -> U) -> List<U> = map(xs, f)\n'
  const tagged = ['0:a', '1:b', '2:c']
  assert.deepEqual(value('names.map(tag)', tag), tagged)
  assert.deepEqual(value('map(names, tag)', tag), tagged)
  assert.deepEqual(value('each(names, tag)', tag + each), tagged)
  assert.deepEqual(value('each(names, (name, i) => i)', each), [0, 1, 2])
})

test('one-parameter callbacks are unchanged', () => {
  const one =
    'fn wrap(name: String) -> String = "<{name}>"\nfn one<T, U>(xs: List<T>, f: (T) -> U) -> List<U> = map(xs, f)\n'
  const wrapped = ['<a>', '<b>', '<c>']
  for (const call of ['names.map(wrap)', 'one(names, wrap)', 'map(transform: wrap, items: names)'])
    assert.deepEqual(value(call, one), wrapped)
  // An imported function never sees an argument that its contract leaves out.
  const ir = compile(
    program('names.map(title)', 'js fn title(text: String) -> String assume pure from "titles"')
  )
  const calls = []
  ir.functions.find((f) => f.js).implementation = (...args) => {
    calls.push(args)
    return args[0].toUpperCase()
  }
  const app = mount(ir, { props: { names: ['a', 'b'] } })
  assert.deepEqual(app.getSnapshot().derived.result, ['A', 'B'])
  assert.ok(calls.every((args) => args.length === 1))
  assert.equal(JSON.stringify(compile(program('names.map(n => n)'))).includes('indexed'), false)
})

test('other callback shapes are still errors', () => {
  assert.equal(problem('names.map(() => 1)'), 'E0310 Expected 1 callback parameters, found 0')
  assert.equal(problem('names.map((a, b, c) => a)'), 'E0310 Expected 2 callback parameters, found 3')
  assert.equal(problem('names.filter((a, i) => i > 0)'), 'E0310 Expected 1 callback parameters, found 2')
  assert.equal(problem('names.map((a, i) => i + a)'), 'E0301 Expected Int, found String')
  assert.match(problem('names.map((a, i: String) => a)'), /^E0301 /)
  assert.match(problem('names.map(f)', 'fn f(a: String, b: String) -> String = a'), /^E03/)
})

test('numbered lists stay right as the source changes', () => {
  const ir = compile(`record P { id: Int, on: Bool }
component A(initial: List<P>) {
    state ps = initial
    let labels = ps.filter(p => p.on).sortBy(p => p.id).map((p, i) => "{i}:{p.id}")
    action flip() { edit { ps = reverse(ps) } }
    action drop(id: Int) { edit { ps = ps.filter(p => p.id != id) } }
    action add(id: Int) { edit { ps = append(ps, P(id, id % 3 != 0)) } }
    view { for label in labels key label { Text(label) } }
}`)
  const app = mount(ir, { props: { initial: [{ id: 50, on: true }] } })
  let seed = 9
  const random = (n) => (seed = (seed * 48271) % 2147483647) % n
  for (let i = 0; i < 150; i++) {
    const step = random(4)
    const { ps } = app.getSnapshot().state
    if (step === 0) app.dispatch('flip')
    else if (step === 1) app.dispatch('drop', ps[random(ps.length || 1)]?.id ?? -1)
    else app.dispatch('add', 100 + ((i * 37) % 151))
    const { state, derived } = app.getSnapshot()
    const expected = state.ps
      .filter((p) => p.on)
      .sort((a, b) => a.id - b.id)
      .map((p, i) => i + ':' + p.id)
    assert.deepEqual(derived.labels, expected)
  }
})

test('linked modules, the formatter and completion support it', () => {
  const ir = compileProject(
    {
      'App.frame':
        'import { tag } from "./tag"\ncomponent App() { let r = ["a", "b"].map(tag) view { Text(r.join(",")) } }',
      'tag.frame': 'export fn tag(name: String, i: Int) -> String = "{i}{name}"'
    },
    'App.frame'
  )
  assert.equal(mount(ir).getSnapshot().view[0].args.text, '0a,1b')

  const text = formatFrame(program('names.map((name,i)=>i)'))
  assert.match(text, /names\.map\(\(name, i\) => i\)/)

  for (const call of [
    'names.map((label, place) => pla|)',
    'map(names, (label, place) => pla|)',
    'map(names, (label, place) => pla|',
    'names.map((label, place) => "{pla|}")'
  ]) {
    const source = program(call)
    const { items } = complete(source.replace('|', ''), source.indexOf('|'))
    assert.deepEqual(
      items.map((x) => [x.name, x.detail]),
      [['place', 'Int']],
      call
    )
  }
})

test('computed callbacks use their inferred parameter count', () => {
  const declarations = `
fn tag(name: String, i: Int) -> String = "{i}:{name}"
fn other(name: String, i: Int) -> String = "{name}:{i}"
fn get() -> (String, Int) -> String = tag
fn unary() -> (String) -> String = name => "<{name}>"
fn identity<V>(x: V) -> V = x
fn provider(f: (String, Int) -> String) -> (String, Int) -> String = f
type Choice = First | Second
`
  const tagged = ['0:a', '1:b', '2:c']
  for (const expr of [
    'names.map(get())',
    'map(names, get())',
    'map(transform: get(), items: names)',
    'names.map(if true { tag } else { other })',
    'map(names, if true { (name, i) => "{i}:{name}" } else { (name, i) => "{name}:{i}" })',
    'names.map(match First { First => tag Second => other })',
    'names.map(match First { First => (name, i) => "{i}:{name}" Second => (name, i) => "{name}:{i}" })',
    'names.map(identity(tag))',
    'names.map(provider(tag))'
  ]) {
    assert.deepEqual(value(expr, declarations), tagged, expr)
    const ir = compile(program(expr, declarations).replace('let result =', 'let result: List<String> ='))
    assert.deepEqual(mount(ir, { props: { names: ['a', 'b', 'c'] } }).getSnapshot().derived.result, tagged, expr)
  }
  assert.deepEqual(value('names.map(unary())', declarations), ['<a>', '<b>', '<c>'])
  assert.equal(JSON.stringify(compile(program('names.map(unary())', declarations))).includes('"indexed":true'), false)
  assert.match(problem('names.map(get())', 'fn get() -> (String, String) -> String = (name, i) => name'), /^E0301 /)
})

test('completion respects a shadowing index and advertises both callback forms', () => {
  for (const call of [
    'names.map((label, position) => pos|)',
    'map(names, (label, position) => pos|)',
    'map(transform: (label, position) => pos|, items: names)',
    'names.map((label, position) => "{pos|}")',
    'names.map((label, position) => pos|'
  ]) {
    const source = program(call).replace('state offset = 1', 'state position = "outer"')
    const { items, signature } = complete(source.replace('|', ''), source.indexOf('|'))
    assert.deepEqual(items.map((item) => [item.name, item.detail]), [['position', 'Int']], call)
    assert.match(signature, /transform: \((String|T)\) -> U/)
    assert.match(signature, /transform: \((String|T), Int\) -> U/)
  }
})
