import test from 'node:test'
import assert from 'node:assert/strict'
import { compile, mount } from '../src/index.mjs'
import { runTests } from '../src/testing.mjs'
import { createTextInput } from '../src/text-input.mjs'
import { drawSelectField } from '../src/controls.mjs'
import { localPlan } from '../src/local-plan.mjs'
import { emitReact } from '../src/web.mjs'

const form = `component Form() {
    state name = ""
    state size = ""
    state agree = false
    state dose = 1
    state ink = #000000
    state locked = false
    let missing: String? = if name == "" { "Enter a name" } else { none }
    action lock() { edit { locked = true } }
    view {
        TextField("Name", bind name, enabled: !locked, error: missing)
        Select("Size", bind size, ["S", "M"], enabled: !locked, error: if size == "" { "Choose a size" } else { none })
        Toggle("Agree", bind agree, enabled: !locked)
        Slider("Dose", bind dose, 1..9, enabled: !locked)
        Palette("Ink", bind ink, enabled: !locked)
        Button("Lock", onPress: lock)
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
const one = (args) =>
  `component A() { state s = "" state e: String? = none view { TextField("N", bind s, ${args}) } }`

test('fields take enabled, and a text field or a choice takes its own error', () => {
  assert.equal(code(form), 'ok')
  for (const args of [
    'error: "Required"',
    'error: e',
    'error: none',
    'enabled: false',
    'enabled: s == ""'
  ])
    assert.equal(code(one(args)), 'ok', args)
  assert.match(code(one('error: 3')), /^E0301 Expected String, found Int/)
  assert.match(code(one('enabled: "no"')), /^E0301/)
  // Neither is offered where it has no meaning.
  assert.match(
    code('component A() { state b = false view { Toggle("T", bind b, error: "x") } }'),
    /^E0302/
  )
  assert.match(code('component A() { view { Text("T", enabled: false) } }'), /^E0302/)
})

test('the running program hands each control its state', () => {
  const m = mount(compile(form))
  const args = () => Object.fromEntries(m.getSnapshot().view.map((v) => [v.kind, v.args]))
  assert.equal(args().TextField.enabled, true)
  assert.equal(args().TextField.error, 'Enter a name')
  assert.equal(args().Select.error, 'Choose a size')
  m.bind('name', 'Ada')
  assert.equal(args().TextField.error, null)
  for (const kind of ['TextField', 'Select', 'Toggle', 'Slider', 'Palette'])
    assert.equal(args()[kind].enabled, true)
  m.dispatch('lock')
  for (const kind of ['TextField', 'Select', 'Toggle', 'Slider', 'Palette'])
    assert.equal(args()[kind].enabled, false)
  m.dispose()
})

// React with just enough in it to read what a field draws.
const React = {
  Fragment: 'fragment',
  createElement: (type, props, ...children) =>
    typeof type === 'function' ? type(props) : { type, props: props ?? {}, children: children.flat() },
  useState: (start) => [start, () => {}],
  useRef: (current) => ({ current }),
  useId: () => 'id-1',
  useEffect() {},
  useLayoutEffect() {}
}
const text = (p) =>
  createTextInput(React)({ p: { label: 'Name', value: { value: '' }, ...p }, bind() {}, attrs: {} })

test('a text field with an error is marked, described by it, and keeps its place', () => {
  // A field with no error draws the one element it always did.
  const plain = text({})
  assert.equal(plain.type, 'fragment')
  assert.equal(plain.children.filter(Boolean).length, 1)
  assert.equal(plain.children[0].type, 'input')
  assert.equal(plain.children[0].props.disabled, false)
  assert.equal(plain.children[0].props['aria-invalid'], undefined)

  const bad = text({ error: 'Enter a name' })
  assert.equal(bad.type, 'fragment')
  const [input, message] = bad.children
  assert.equal(input.type, 'input')
  assert.equal(input.props['aria-invalid'], true)
  assert.equal(input.props['aria-describedby'], 'id-1')
  assert.deepEqual(
    [message.type, message.props.id, message.children],
    ['span', 'id-1', ['Enter a name']]
  )
  assert.match(message.props.className, /frame-errortext/)

  // With no error now, the field is still the first child, so React keeps it.
  for (const error of [null, '', undefined]) {
    const fine = text({ error })
    assert.equal(fine.type, 'fragment')
    assert.equal(fine.children[0].type, 'input')
    assert.equal(fine.children[0].props['aria-invalid'], undefined)
    assert.equal(fine.children[0].props['aria-describedby'], undefined)
    assert.equal(fine.children.filter(Boolean).length, 1)
  }
  assert.equal(text({ enabled: false }).children[0].props.disabled, true)
  assert.equal(text({ enabled: true }).children[0].props.disabled, false)
  // A visible label still wraps the field, inside the same arrangement.
  assert.equal(text({ error: 'x', showLabel: true }).children[0].type, 'label')
})

test('the field asks React for the same things whether or not it has an error', () => {
  // A hook that ran only for a field with an error broke the page when the
  // error went away. Count them.
  const count = (p) => {
    let calls = 0
    const counting = {
      ...React,
      useId: () => 'id-' + ++calls,
      useState: (v) => (calls++, [v, () => {}])
    }
    createTextInput(counting)({ p: { label: 'N', value: { value: '' }, ...p }, bind() {}, attrs: {} })
    return calls
  }
  const plain = count({})
  assert.ok(plain >= 2)
  for (const p of [{ error: 'x' }, { error: null }, { error: undefined }, { enabled: false }])
    assert.equal(count(p), plain)
})

test('a choice with an error is marked and described the same way', () => {
  const p = { label: 'Size', selected: -1, choices: [{ value: 'S', text: 'S' }], enabled: true }
  const plain = drawSelectField(React, p, {}, 'k', () => {})
  assert.equal(plain.type, 'select')
  const bad = drawSelectField(React, { ...p, error: 'Choose a size' }, {}, 'k', () => {})
  assert.equal(bad.type, 'fragment')
  assert.equal(bad.children[0].props['aria-invalid'], true)
  assert.equal(bad.children[0].props['aria-describedby'], 'id-1')
  assert.deepEqual(bad.children[1].children, ['Choose a size'])
  const fine = drawSelectField(React, { ...p, error: null }, {}, 'k', () => {})
  assert.equal(fine.children[0].type, 'select')
  assert.equal(fine.children[0].props['aria-invalid'], undefined)
})

test('a form that turns its fields off keeps the smaller renderer', () => {
  const ir = compile(`component A() {
    state name = ""
    state busy = false
    action go() { edit { busy = true } }
    view {
        TextField("Name", bind name, enabled: !busy, error: if name == "" { "Enter a name" } else { none })
        Button("Go", onPress: go)
    }
}`)
  assert.ok(localPlan(ir))
  assert.match(emitReact(ir), /createLocalComponent\(/)
})

const run = (steps) =>
  runTests('import "./Form.frame"\ntest "demo" {\nmount Form()\n' + steps + '\n}', compile(form))
test('a test can read a field’s state and its error, and cannot write to a field that is off', async () => {
  const ok = await run(
    'expect enabled TextField("Name")\nexpect enabled Toggle("Agree")\nexpect enabled Slider("Dose")\nexpect enabled Palette("Ink")\n' +
      'expect ErrorText("Enter a name")\nexpect ErrorText("Choose a size")\n' +
      'enter "Ada" into "Name"\nexpect absent ErrorText("Enter a name")\n' +
      'choose "M" from "Size"\nexpect absent ErrorText()\n' +
      'press "Lock"\n' +
      'expect disabled TextField("Name")\nexpect disabled Select("Size")\nexpect disabled Toggle("Agree")\n' +
      'expect disabled Slider("Dose")\nexpect disabled Palette("Ink")\nexpect state.name == "Ada"'
  )
  assert.equal(ok.failed, 0, ok.results[0].error?.message)
  const off = await run('press "Lock"\nenter "Bo" into "Name"\nexpect state.name == "Bo"')
  assert.equal(off.failed, 1)
  assert.equal(off.results[0].error.code, 'R1302')
  assert.match(off.results[0].error.message, /Cannot enter into disabled TextField\("Name"\)/)
  const wrong = await run('expect disabled TextField("Name")')
  assert.match(wrong.results[0].error.message, /enabled/)
  await assert.rejects(
    run('expect disabled Text("x")'),
    /Only a control that can be turned off has an enabled state/
  )
})
