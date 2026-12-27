import test from 'node:test'
import assert from 'node:assert/strict'
import { compile, mount, emitCSS, styleAttributes } from '../src/index.mjs'
import { emitReact } from '../src/web.mjs'
import { localEngine } from '../src/local-eval.mjs'
import { localPlan } from '../src/local-plan.mjs'
import { formatFrame } from '../src/format.mjs'

// A text match that produces a value is one table: its subject is read once
// and the case is looked up. It used to be an if for every case, each inside
// the one before, so a long match was deep and a late case was slow to reach.
const params = 'n: Int = 3, f: Float = 1.5, s: String = "b", q: String? = none'
const program = (expression, annotation = '') =>
  `component A(${params}) {\n  let x${annotation} = ${expression}\n  view { Text("x") }\n}`
const value = (expression, props, annotation) => {
  const m = mount(compile(program(expression, annotation)), { props })
  try {
    return m.getSnapshot().derived.x
  } finally {
    m.dispose()
  }
}
const refusal = (expression, annotation) => {
  try {
    compile(program(expression, annotation))
  } catch (error) {
    return error.code + ' ' + error.message
  }
  return 'ok'
}

test('a text match for a value is one table node', () => {
  const ir = compile(program('match s { "a" => 1 "b" => 2 else => 3 }'))
  const node = ir.components[0].fields[0].value
  assert.equal(node.k, 'cases')
  assert.deepEqual(
    node.arms.map((arm) => arm.text),
    ['a', 'b']
  )
  assert.equal(node.type, 'Int')
  assert.equal(node.value.type, 'String')
  // The subject appears once in the program, not once for each case.
  assert.equal(JSON.stringify(node).split('"path":["s"]').length - 1, 1)
  assert.deepEqual(
    ['a', 'b', 'c', ''].map((s) => value('match s { "a" => 1 "b" => 2 else => 3 }', { s })),
    [1, 2, 3, 3]
  )
})

test('a text match keeps the rules of the if values it stands for', () => {
  // A subject that can be missing falls to else.
  assert.equal(value('match q { "a" => 1 else => 0 }'), 0)
  assert.equal(value('match q { "a" => 1 else => 0 }', { q: 'a' }), 1)
  // A whole literal adapts to a Float in a later case, and none takes its type from the others.
  assert.equal(
    compile(program('match s { "a" => 1 else => 2.5 }')).components[0].fields[0].value.type,
    'Float'
  )
  assert.equal(value('match s { "a" => none "b" => 4 else => none }'), 4)
  assert.equal(value('match s { "a" => none else => n }', { s: 'a' }), null)
  assert.equal(value('match s { "b" => 1 else => 2 }', {}, ': Float'), 1)
  // Names that an object would answer to are plain text here.
  for (const name of ['__proto__', 'constructor', 'toString', 'hasOwnProperty'])
    assert.equal(value(`match s { "${name}" => 1 else => 0 }`, { s: name }), 1, name)
  assert.equal(value('match s { "a" => 1 else => 0 }', { s: 'constructor' }), 0)
  // What is refused, and how, is unchanged.
  assert.match(refusal('match n { "a" => 1 else => 0 }'), /^E0301 Expected Int, found String/)
  assert.match(
    refusal('match s { "a" => 1 else => "x" }'),
    /^E0301 Both branches of an if value need one type/
  )
  assert.match(refusal('match s { "a" => 1 "b" => "x" else => 2 }'), /^E0301 Both branches/)
  assert.match(refusal('match s { "a" => 1 }'), /^E0604 /)
  assert.match(refusal('match s { "a" => 1 "a" => 2 else => 3 }'), /^E0603 Repeated case/)
})

test('the smaller renderer looks a case up the same way', () => {
  const ir = compile(
    'component A(kind: String = "b") { state n: Int = 0\n let label = match kind { "a" => "One" "b" => "Two" else => "Many" }\n action up() { edit { n += 1 } }\n view { Column { Text("{label} {n}") Button("Up", onPress: up) } } }'
  )
  assert.ok(localPlan(ir))
  const engine = localEngine(ir, false)
  const label = ir.components[0].fields.find((field) => field.name === 'label').value
  assert.equal(label.k, 'cases')
  for (const [kind, text] of [
    ['a', 'One'],
    ['b', 'Two'],
    ['z', 'Many']
  ]) {
    engine.reset()
    assert.equal(engine.run(label, { kind }), text)
  }
  assert.equal(mount(ir).getSnapshot().view[0].children[0].args.text, 'Two 0')
})

const rows = (count, codes) =>
  Array.from({ length: count }, (_, i) => `Item(id: ${i}, code: "c${i % codes}")`).join(', ')
const table = (codes, count) => `
record Item { id: Int, code: String }
fn label(code: String) -> String = match code { ${Array.from({ length: codes }, (_, i) => `"c${i}" => "Name ${i}"`).join(' ')} else => "?" }
component A() {
  state items: List<Item> = [${rows(count, codes)}]
  view { Column { for item in items key item.id { Text(label(item.code)) } } }
}`

test('finding a case does not test the cases before it', () => {
  // 250 cases in 600 rows was 150,000 tests on average, each several steps of
  // the 200,000 one update is allowed, and the update was refused.
  const m = mount(compile(table(250, 600)))
  const texts = m.getSnapshot().view[0].children.map((row) => row.args.text)
  assert.equal(texts.length, 600)
  assert.equal(texts[0], 'Name 0')
  assert.equal(texts[249], 'Name 249')
  assert.equal(texts[599], 'Name 99')
  m.dispose()
  // The last case of many costs what the first does.
  const big = mount(compile(table(20000, 2000)))
  assert.equal(big.getSnapshot().view[0].children[1999].args.text, 'Name 1999')
  big.dispose()
})

test('a text match of a hundred thousand cases compiles, emits, runs and formats', () => {
  const count = 100000
  const source = program(
    `match s { ${Array.from({ length: count }, (_, i) => `"k${i}" => ${i}`).join(' ')} else => -1 }`
  )
  const ir = compile(source)
  assert.equal(ir.components[0].fields[0].value.arms.length, count)
  assert.ok(emitReact(ir).length > count * 20)
  const m = mount(ir, { props: { s: 'k' + (count - 1) } })
  assert.equal(m.getSnapshot().derived.x, count - 1)
  m.dispose()
  assert.equal(mount(ir, { props: { s: 'none of them' } }).getSnapshot().derived.x, -1)
  assert.equal(formatFrame(formatFrame(source)), formatFrame(source))
})

test('a style can still be chosen by text', () => {
  const ir = compile(`fn tone(kind: String) -> Style<Button> =
  style { background: match kind { "warm" => #aa3300 "cool" => #0033aa else => #333333 } }
component T(kind: String = "warm") {
  action go() { edit {} }
  view { Button("Go", onPress: go, style: tone(kind)) }
}`)
  const className = (kind) => {
    const m = mount(ir, { props: { kind } })
    try {
      return styleAttributes(ir.design, m.getSnapshot().view[0].appearance).className
    } finally {
      m.dispose()
    }
  }
  const names = ['warm', 'cool', 'other', 'another'].map(className)
  assert.equal(new Set(names).size, 3)
  assert.equal(names[2], names[3])
  for (const color of ['#aa3300', '#0033aa', '#333333']) assert.ok(emitCSS(ir).includes(color), color)
})
