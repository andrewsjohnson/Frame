import test from 'node:test'
import assert from 'node:assert/strict'
import { compile, mount, FrameError } from '../src/index.mjs'
import { emitDeclarations } from '../src/declarations.mjs'
import { localPlan } from '../src/local-plan.mjs'
import { formatFrame as formatSource } from '../src/format.mjs'

const wrap = (body) => `component A(start: Float = 1.5) {\n${body}\n}`
const text = (source, props) => {
  const m = mount(compile(source), { props })
  try {
    return m.getSnapshot().view[0].args.text
  } finally {
    m.dispose()
  }
}
const code = (source) => {
  try {
    compile(source)
  } catch (error) {
    assert.ok(error instanceof FrameError)
    return error.code + ' ' + error.message
  }
  return 'ok'
}

test('decimal literals are Floats and ranges keep their meaning', () => {
  assert.equal(
    text(wrap('view { Text("{9.99} {0.1 + 0.2 == 0.3} {1.5 * 2.0} {7.0 / 2.0} {-2.5}") }')),
    '9.99 false 3 3.5 -2.5'
  )
  assert.equal(text(wrap('state n = 3 view { Slider("N", bind n, 1..10) }')), undefined)
  assert.equal(text(wrap('view { Text("{7 / 2} {2147483647 + 1}") }')), '3 -2147483648')
})

test('whole literals adapt to a Float context but Int values need a conversion', () => {
  assert.equal(text(wrap('state a: Float = 2 view { Text("{a * 3} {2 * a} {a - 1}") }')), '6 4 1')
  assert.equal(
    text(
      wrap('state n = 3 view { Text("{start * float(n)} {round(start)} {floor(start)} {ceil(start)}") }')
    ),
    '4.5 2 1 2'
  )
  assert.equal(
    code(wrap('state n = 3 let x = start * n view { Text("{x}") }')),
    'E0301 Expected Float, found Int'
  )
  assert.equal(
    code(wrap('state n = 3 let x = n + start view { Text("{x}") }')),
    'E0301 Expected Int, found Float'
  )
  assert.equal(code(wrap('view { Text("{start % 2.0}") }')), 'E0301 Remainder needs Int values')
  assert.equal(code(wrap('state f = 1.5 view { Slider("N", bind f, 1..10) }')).slice(0, 5), 'E0301')
})

test('fixed, sortBy and compound edits accept Floats', async () => {
  assert.equal(text(wrap('view { Text("{fixed(start, 2)} {fixed(2.005, 0)}") }')), '1.50 2')
  const source = `record P { name: String, cost: Float }
component A() {
  state items = [P("b", 2.5), P("a", 0.75)]
  state total: Float = 0
  action add() { edit { total += 0.25
 total *= 2 } }
  let first = items.sortBy(p => p.cost).map(p => p.name)
  view { Text("{count(first)} {total}")
 for name in first key name { Text(name) } }
}`
  const m = mount(compile(source))
  await m.dispatch('add')
  const view = m.getSnapshot().view
  assert.equal(view[0].args.text, '2 0.5')
  assert.deepEqual(m.getSnapshot().derived.first, ['a', 'b'])
  assert.equal(m.getSnapshot().state.total, 0.5)
  m.dispose()
})

test('the host boundary accepts finite numbers only', () => {
  const ir = compile(wrap('view { Text("{start}") }'))
  assert.equal(text(wrap('view { Text("{start}") }'), { start: 2 }), '2')
  for (const start of [NaN, Infinity, '1', null])
    assert.throws(() => mount(ir, { props: { start } }), /Expected a Float value/)
  assert.match(emitDeclarations(ir), /readonly start\?: number/)
  // Float components stay on the general renderer for now.
  assert.equal(localPlan(ir), null)
})

test('runtime results must stay finite and fit an Int when rounded', () => {
  const run = (body) => () => text(wrap(body))
  assert.throws(run('state z: Float = 0 view { Text("{start / z}") }'), /Division by zero/)
  assert.throws(
    run('state big = 3000000000.5 view { Text("{round(big)}") }'),
    /Float does not fit in Int/
  )
  assert.throws(
    run(
      'state big = 100000000000000000000.0 view { Text("{big * big * big * big * big * big * big * big * big * big * big * big * big * big * big * big}") }'
    ),
    /Float result is not finite/
  )
})

test('a project function keeps a name that a newer built-in also uses', () => {
  const source =
    'fn round(n: Int) -> Int = n / 10 * 10\ncomponent A() { view { Text("{round(47)} {floor(2.5)}") } }'
  assert.equal(text(source), '40 2')
})

test('the formatter keeps a decimal literal together', () => {
  const source =
    'component A() {\n    state price = 9.99\n\n    view {\n        Text("{price}", opacity: 0.5)\n    }\n}\n'
  assert.equal(formatSource(source), source)
})
