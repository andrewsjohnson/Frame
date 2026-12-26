import test from 'node:test'
import assert from 'node:assert/strict'
import { compile, mount } from '../src/index.mjs'
import { runTests } from '../src/testing.mjs'
import { createTextInput } from '../src/text-input.mjs'

const shown = (source, props) => {
  const m = mount(compile(source), { props })
  const text = m.getSnapshot().view[0].args.text
  m.dispose()
  return text
}
const code = (source) => {
  try {
    compile(source)
    return 'ok'
  } catch (error) {
    return error.code + ' ' + error.message
  }
}

test('sum adds a list of whole numbers or of decimals', () => {
  const source = `record Line { qty: Int, price: Float }
component A(xs: List<Int>, fs: List<Float>, lines: List<Line>) {
    let total = sum(map(lines, l => float(l.qty) * l.price))
    view { Text("{sum(xs)} {sum(fs)} {xs.sum()} {sum(filter(xs, x => x > 5))} {fixed(total, 2)}") }
}`
  const lines = [
    { qty: 2, price: 1.25 },
    { qty: 1, price: 3 }
  ]
  assert.equal(shown(source, { xs: [1, 2, 3], fs: [0.5, 0.25], lines }), '6 0.75 6 0 5.50')
  // It adds exactly as + does, so whole numbers wrap as they do there.
  assert.equal(
    shown('component A(xs: List<Int>) { view { Text("{sum(xs)}") } }', { xs: [2147483647, 1] }),
    '-2147483648'
  )
  assert.equal(
    code('component A(xs: List<String>) { view { Text("{sum(xs)}") } }'),
    'E0301 sum adds a List<Int> or a List<Float>, found List<String>'
  )
})

test('a program’s own sum keeps its meaning', () => {
  assert.equal(
    shown('fn sum(a: Int, b: Int) -> Int { a + b }\ncomponent A() { view { Text("{sum(2, 3)}") } }', {}),
    '5'
  )
})

const field = (args) => `component A() { state s = "" view { TextField("Code", bind s, ${args}) } }`
test('a field can limit how much is typed', () => {
  assert.equal(code(field('maxLength: 6')), 'ok')
  for (const bad of ['0', '70000', 'n'])
    assert.match(
      code(field('maxLength: ' + bad).replace('state s = ""', 'state s = "" state n = 3')),
      /^E0416 maxLength must be written as a whole number from 1 to 65536/
    )
  const React = {
    Fragment: 'f',
    createElement: (type, props, ...children) => ({ type, props, children }),
    useState: (start) => [start, () => {}],
    useRef: (current) => ({ current }),
    useId: () => 'id',
    useEffect() {},
    useLayoutEffect() {}
  }
  const draw = (p) =>
    createTextInput(React)({ p: { label: 'x', value: { value: '' }, ...p }, bind() {}, attrs: {} })
      .children[0].props
  assert.equal(draw({ maxLength: 6 }).maxLength, 6)
  assert.equal(draw({}).maxLength, 65536)
})

test('a test cannot enter more than a person could type', async () => {
  const run = (text) =>
    runTests(
      `import "./A.frame"\ntest "demo" {\nmount A()\nenter "${text}" into "Code"\nexpect state.s == "${text}"\n}`,
      compile(field('maxLength: 6'))
    )
  assert.equal((await run('123456')).failed, 0)
  const over = await run('1234567')
  assert.equal(over.failed, 1)
  assert.equal(over.results[0].error.code, 'R1302')
  assert.match(over.results[0].error.message, /TextField\("Code"\) takes at most 6 characters/)
})
