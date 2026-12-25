import test from 'node:test'
import assert from 'node:assert/strict'
import { compile, createServerPage, mount, splitProgram } from '../src/index.mjs'
import { runTests } from '../src/testing.mjs'
import { localPlan } from '../src/local-plan.mjs'
import { emitReact } from '../src/web.mjs'
import { createReactHost } from '../src/react.mjs'

const page = (level) => `component A() {
    state n = 0
    action add() { edit { n += 1 } }
    view {
        Title("Count {n}"${level})
        Button("Add", onPress: add)
    }
}`
const code = (source) => {
  try {
    compile(source)
    return 'ok'
  } catch (error) {
    return error.code + ' ' + error.message
  }
}

test('a Title takes a level from 1 to 6, written in the program', () => {
  for (const n of [1, 2, 3, 4, 5, 6]) assert.equal(code(page(', level: ' + n)), 'ok')
  for (const bad of ['0', '7', 'n', '1 + 1'])
    assert.equal(
      code(page(', level: ' + bad)),
      'E0416 level must be written as a whole number from 1 to 6'
    )
  assert.match(code(page(', level: "1"')), /^E0301/)
  assert.match(code('component A() { view { Text("x", level: 1) } }'), /^E0302/)
})

const h = (type, props, ...children) =>
  typeof type === 'function' ? type(props) : { type, props: props ?? {}, children: children.flat(9) }
const headings = (node, found = []) => {
  if (!node || typeof node !== 'object') return found
  if (Array.isArray(node)) node.forEach((x) => headings(x, found))
  else {
    if (/^h[1-6]$/.test(node.type)) found.push(node.type)
    headings(node.children, found)
  }
  return found
}

test('with no level a Title is the second-level heading it always was', () => {
  const ir = compile(page(''))
  assert.equal(ir.components[0].views[0].level, undefined)
  assert.deepEqual(mount(ir).getSnapshot().view[0].args, { text: 'Count 0' })
  assert.match(emitReact(ir, { direct: true }), /h\("h2"/)
})

test('the full runtime, the smaller renderer, Direct and a server page all write the level', () => {
  const ir = compile(page(', level: 1'))
  // The running program hands the level to the full host.
  const m = mount(ir)
  assert.equal(m.getSnapshot().view[0].args.level, 1)
  m.dispose()
  // The smaller renderer and Direct read it from the program, and still apply.
  assert.deepEqual(localPlan(ir), localPlan(compile(page(''))))
  assert.match(emitReact(ir), /createLocalComponent\(/)
  assert.match(emitReact(ir), /"level":1/)
  let fallback = null
  const direct = emitReact(ir, { direct: true, onDirectFallback: (reason) => (fallback = reason) })
  assert.equal(fallback, null)
  assert.match(direct, /h\("h1"/)
  assert.match(emitReact(compile(page(', level: 4')), { direct: true }), /h\("h4"/)

  const server = compile(`server component Page() {
    view {
        Title("Clinic", level: 1)
        Title("Today")
        Title("Morning", level: 3)
    }
}`)
  const draw = createServerPage(
    { createElement: h, Fragment: 'f', Suspense: 's' },
    splitProgram(server),
    null,
    {}
  )
  assert.deepEqual(headings(draw({})), ['h1', 'h2', 'h3'])
})

test('the full host draws the level', () => {
  const ir = compile(
    page(', level: 3')
      .replace('Button("Add", onPress: add)', 'Palette("Ink", bind ink)')
      .replace('state n = 0', 'state n = 0\n    state ink = #000000')
  )
  assert.equal(localPlan(ir), null)
  const React = {
    createElement: h,
    Fragment: 'f',
    useState: (v) => [typeof v === 'function' ? v() : v, () => {}],
    useEffect() {},
    useLayoutEffect() {},
    useRef: (current) => ({ current }),
    useSyncExternalStore: (_, read) => read(),
    useId: () => 'id'
  }
  const m = mount(ir)
  const { Render } = createReactHost(React, ir, {})
  assert.deepEqual(headings(Render({ instance: m })), ['h3'])
  m.dispose()
})

test('a test finds a Title whatever its level', async () => {
  const result = await runTests(
    'import "./A.frame"\ntest "demo" {\nmount A()\nexpect Title("Count 0")\npress "Add"\nexpect Title("Count 1")\n}',
    compile(page(', level: 1'))
  )
  assert.equal(result.failed, 0, result.results[0].error?.message)
})
