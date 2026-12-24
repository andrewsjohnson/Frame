import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { compile, mount } from '../src/index.mjs'
import { emitReact, emitReactClient } from '../src/web.mjs'
import { localPlan } from '../src/local-plan.mjs'
import { localStore } from '../src/local-react.mjs'

const counter = readFileSync(new URL('../examples/Counter.frame', import.meta.url), 'utf8')
function fixture(source, inputs = {}) {
  const ir = compile(source)
  const plan = localPlan(ir)
  assert.ok(plan)
  const errors = []
  const store = localStore(ir, ir.components.at(-1), plan, inputs, { onError: (e) => errors.push(e) })
  return { ir, store, errors }
}

test('lower only closed scalar trees and keep the general runtime for other programs', () => {
  const ir = compile(counter)
  assert.deepEqual(localPlan(ir), { derived: [2], views: [2, 8, 4, 0, 4, 3], direct: [2] })
  const text = emitReact(ir)
  assert.match(text, /return createLocalComponent\(/)
  assert.doesNotMatch(text, /function createReactHost\(/)
  assert.equal(emitReactClient(ir), "'use client'\n" + text)
  assert.match(emitReact(ir, { local: false }), /function createReactHost\(/)
  for (const file of ['Tasks', 'Studio', 'Search', 'Dice', 'Models', 'Styles', 'Gallery']) {
    const app = compile(readFileSync(new URL('../examples/' + file + '.frame', import.meta.url), 'utf8'))
    assert.equal(localPlan(app), null, file)
    assert.doesNotMatch(emitReact(app), /createLocalComponent\(/)
  }
  for (const source of [
    'component A(){ state n=1 view { Text("ok", opacity:n) } }',
    'component A(){ state n=1 view { if n==1 { Text("ok", opacity:n) } } }',
    'component A(go:Action){ state n=1 view { Button("ok",onPress:go) } }',
    'component A(){ state n=1 action go(x:Int){edit{ n=x }} view { Button("go",onPress:go(2)) } }',
    'component A(){ state x=#123456 view { Palette("Edit",bind x) } }'
  ])
    assert.equal(localPlan(compile(source)), null)
})

test('compiled component and machine agree across bindings, actions, props and Int overflow', async () => {
  const { ir, store, errors } = fixture(counter, { initial: 2147483647 })
  const m = mount(ir, { props: { initial: 2147483647 } })
  const [title, double, slider, row] = store.tree
  const [add, reset] = row.children
  let notifications = 0
  const stop = reset.subscribe(() => notifications++)
  function compare() {
    const [t, d, s, r] = m.getSnapshot().view
    assert.deepEqual(
      [title.value, double.value, slider.value.value, add.value.label, reset.value.enabled],
      [
        t.args.text,
        d.args.text,
        s.args.value.value,
        r.children[0].args.label,
        r.children[1].args.enabled
      ]
    )
  }
  compare()
  for (let i = 0; i < 25; i++) {
    add.value.onPress()
    await m.dispatch('increment')
    compare()
    if (i === 0) assert.equal(title.value, 'Count is -2147483648')
    slider.change({ target: { value: String((i % 10) + 1) } })
    m.bind('step', (i % 10) + 1)
    compare()
  }
  assert.equal(notifications, 1)
  stop()
  for (const initial of [9, undefined]) {
    store.setProps({ initial })
    m.setProps({ initial })
    compare()
    reset.value.onPress()
    await m.dispatch('reset')
    compare()
  }
  assert.equal(notifications, 1)
  assert.throws(() => store.setProps({ initial: null }), /Expected a Int/)
  assert.equal(errors.length, 0)
  m.dispose()
})

test('publish only after all expressions succeed and reattach to the latest text', () => {
  const { store, errors } = fixture(`component A(){
    state n=1
    action down(){edit{n-=1}}
    action up(){edit{n+=1}}
    view{ Title("{n}") Text("{10 / n}") Button("down",onPress:down) Button("up",onPress:up) }
  }`)
  const [title, quotient, down, up] = store.tree
  const node = { textContent: '1' }
  title.attach(node)
  down.value.onPress()
  assert.equal(errors[0].code, 'R0001')
  assert.equal(node.textContent, '1')
  assert.equal(quotient.value, '10')
  up.value.onPress()
  assert.equal(node.textContent, '2')
  assert.equal(quotient.value, '5')
  title.attach(null)
  down.value.onPress()
  assert.equal(node.textContent, '2')
  title.attach(node)
  assert.equal(node.textContent, '1')
})

test('a multi-edit uses current state and captures, then updates derived dependencies once', () => {
  const { store } = fixture(`component A(){
    state x=2 state y=3 state ok=false
    let total=x+y
    let twice=total*2
    action go(){let old=x edit{x=y y=old y+=x}}
    view{Row { Text("{x}:{y}") Text("{twice}") } Toggle("ok",bind ok)
      Button("Go",onPress:go,enabled:ok) Column }
  }`)
  const [row, toggle, button, empty] = store.tree
  assert.deepEqual(empty.children, [])
  toggle.change({ target: { checked: true } })
  assert.equal(button.value.enabled, true)
  button.value.onPress()
  assert.deepEqual(
    row.children.map((c) => c.value),
    ['3:5', '16']
  )
})

test('maximum mask width is conservative and higher bits never alias', () => {
  const program = (count) =>
    compile(
      'component A(){' +
        Array.from({ length: count }, (_, i) => 'state n' + i + '=0').join(' ') +
        ' view{Text("{n30}")}}'
    )
  assert.equal(localPlan(program(31)).views[0], 1 << 30)
  assert.equal(localPlan(program(32)), null)
})

test('mapped modules retain exact runtime diagnostics and escaped source text', () => {
  const source = 'component A(){state n=0 view{Text("</script>{1/n}")}}'
  const ir = compile(source)
  const code = emitReact(ir, { sourceMap: source })
  assert.doesNotMatch(code, /<\/script>/)
  assert.match(code, /sourceMappingURL/)
  assert.throws(() => fixture(source), { code: 'R0001', message: 'Division by zero' })
})

test('child masks follow each call through nested lets, named arguments and defaults', () => {
  const { ir, store, errors } = fixture(`
    component Badge(n:Int, offset:Int=1) {
      let amount=n+offset
      view { Text("{amount}",part:message) }
    }
    component Item(n:Int) {
      let shown=n*2
      view { Badge(shown) Badge(offset:n,n:5) }
    }
    component Panel(initial:Int=2) {
      state n=1
      action advance(){edit{n+=1}}
      view { Item(n) Item(initial) Button("Next",onPress:advance) }
    }`)
  assert.deepEqual(localPlan(ir).views, [2, 2, 2, 2, 2, 1, 1, 1, 1, 1, 0])
  assert.match(emitReact(ir), /return createLocalComponent\(/)
  const [left, right, next] = store.tree
  const labels = (cell) => cell.children.map((item) => item.children[0].value)
  let updates = 0
  const original = right.evaluate
  right.evaluate = (data) => {
    updates++
    return original(data)
  }
  assert.deepEqual(labels(left), ['3', '6'])
  assert.deepEqual(labels(right), ['5', '7'])
  next.value.onPress()
  assert.deepEqual(labels(left), ['5', '7'])
  assert.equal(updates, 0)
  store.setProps({ initial: 19 })
  assert.deepEqual(labels(right), ['39', '24'])
  assert.equal(updates, 1)
  assert.deepEqual(labels(left), ['5', '7'])
  assert.deepEqual(errors, [])
})

test('staging observes only the chosen branch and commits nested children and tests atomically', () => {
  const { store, errors } = fixture(`
    component Ratio(n:Int) {
      let result=20/n
      view { if result>1 { Text("{result}") } else { Text("Small") } }
    }
    component Panel() {
      state n=0
      state shown=false
      action flip(){edit{shown=!shown}}
      action step(){edit{n+=1}}
      action zero(){edit{n=0}}
      action hide(){edit{shown=false n=0}}
      view {
        Title("{n} {shown}")
        if shown { Row { Ratio(n) } } else { Text("Hidden") }
        Button("Flip",onPress:flip)
        Button("Step",onPress:step)
        Button("Zero",onPress:zero)
        Button("Hide",onPress:hide)
      }
    }`)
  const [title, branch, flip, step, zero, hide] = store.tree
  const inner = branch.yes[0].children[0].children[0]
  const visible = []
  branch.subscribe(() => visible.push([title.value, branch.read(), inner.yes[0].value]))
  assert.equal(errors.length, 0)
  assert.equal(branch.no[0].value, 'Hidden')
  flip.value.onPress()
  assert.equal(errors[0].code, 'R0001')
  assert.equal(title.value, '0 false')
  assert.deepEqual(visible, [])
  step.value.onPress()
  flip.value.onPress()
  assert.deepEqual(visible, [['1 true', true, '20']])
  zero.value.onPress()
  assert.equal(errors[1].code, 'R0001')
  assert.equal(title.value, '1 true')
  assert.equal(inner.yes[0].value, '20')
  hide.value.onPress()
  step.value.onPress()
  step.value.onPress()
  flip.value.onPress()
  assert.deepEqual(visible, [
    ['1 true', true, '20'],
    ['0 false', false, '20'],
    ['2 true', true, '10']
  ])
  for (let i = 0; i < 9; i++) step.value.onPress()
  assert.equal(inner.read(), false)
  assert.equal(inner.no[0].value, 'Small')
  assert.equal(visible.length, 3)
  assert.equal(errors.length, 2)
})

test('a hidden control reopens with fresh props and the same binding target', () => {
  const { store, errors } = fixture(`component Panel(caption:String="Before") {
    state n=2 state shown=false
    view {
      Toggle("Show",bind shown)
      if shown { Slider(caption,bind n,1..5) }
      Text("{n}")
    }
  }`)
  const [show, branch, label] = store.tree
  const slider = branch.yes[0]
  show.change({ target: { checked: true } })
  assert.equal(slider.read().label, 'Before')
  slider.change({ target: { value: '4' } })
  assert.equal(label.value, '4')
  show.change({ target: { checked: false } })
  store.setProps({ caption: 'After' })
  assert.equal(slider.read().label, 'Before')
  show.change({ target: { checked: true } })
  assert.equal(slider.read().label, 'After')
  assert.equal(slider.read().value, 4)
  assert.deepEqual(errors, [])
})

test('Exposure uses local branch updates and swaps both controlled values together', () => {
  const { store } = fixture(readFileSync(new URL('../examples/Exposure.frame', import.meta.url), 'utf8'))
  const [title, lower, upper, branch, swap] = store.tree
  assert.equal(branch.read(), false)
  assert.equal(branch.no[0].value, 'Positive image')
  swap.value.onPress()
  assert.equal(branch.read(), true)
  assert.equal(branch.yes[0].value, 'Negative image')
  assert.deepEqual([lower.value.value, upper.value.value], [88, 24])
  assert.equal(title.value, 'Contrast · 64%')
})

test('fallback reports the first unsupported source location without affecting production output', () => {
  for (const [child, call, kind] of [
    ['component Badge(x:Int) { state n=x view {Text("{n}")} }', 'Badge(n)', 'child'],
    ['component Badge(x:Int) { view {Text("{x}")} }', 'Badge(n) key n', 'view'],
    ['react component Badge(x:Int)', 'Badge(n)', 'view']
  ]) {
    const source = child + '\ncomponent App() {state n=1 view { if n==1 { ' + call + ' } } }'
    const ir = compile(source)
    const failures = []
    assert.equal(
      localPlan(ir, (issue) => failures.push(issue)),
      null
    )
    assert.equal(failures.length, 1)
    assert.equal(failures[0].kind, kind)
    assert.equal(failures[0].at, source.indexOf(call))
    assert.ok(failures[0].reason.includes('Badge'))
    assert.match(emitReact(ir), /return createReactHost\(/)
  }
})

test('a small component DAG cannot expand into unbounded local code', () => {
  const defs = ['component Leaf0(){view{' + 'Text("x") '.repeat(34) + '}}']
  for (let i = 1; i <= 7; i++)
    defs.push('component Leaf' + i + '(){view{Leaf' + (i - 1) + '() Leaf' + (i - 1) + '()}}')
  const ir = compile(defs.join('\n') + '\ncomponent App(){state n=0 view{Leaf7()}}')
  const errors = []
  assert.equal(
    localPlan(ir, (e) => errors.push(e)),
    null
  )
  assert.deepEqual(
    errors.map((e) => e.kind),
    ['size']
  )
})

test('local text input uses checked strings, ordered submit, and rejects stale invalid changes', () => {
  const { store, errors } = fixture(`component Form() {
    state response = ""
    state draft = ""
    action send(){edit { response = draft }}
    view {
      TextField("Team", bind draft, onSubmit:send, submitEnabled:draft!="")
      Title(response)
    }
  }`)
  const [field, title] = store.tree
  assert.equal(field.read().submitEnabled, false)
  field.bind('進捗')
  assert.equal(field.read().submitEnabled, true)
  field.read().onSubmit()
  assert.equal(title.value, '進捗')
  field.bind(42)
  assert.equal(errors.length, 1)
  assert.equal(field.read().value, '進捗')
})

test('reopened nested branches refresh changed text without touching detached nodes or listeners', () => {
  const { store } = fixture(`component A() {
    state open = true
    state n = 1
    action step(){ edit { n += 1 } }
    view {
      Toggle("Show", bind open)
      if open { if n > 0 { Text("{n}") } }
      Button("Up", onPress:step)
    }
  }`)
  const [toggle, outer, button] = store.tree
  const inner = outer.yes[0]
  const label = inner.yes[0]
  const old = { textContent: '1' }
  label.attach(old)
  let calls = 0
  const stop = outer.subscribe(() => calls++)
  toggle.change({ target: { checked: false } })
  stop()
  label.attach(null)
  button.value.onPress()
  button.value.onPress()
  toggle.change({ target: { checked: true } })
  const fresh = { textContent: label.initial }
  label.attach(fresh)
  assert.equal(fresh.textContent, '3')
  button.value.onPress()
  assert.equal(fresh.textContent, '4')
  assert.equal(old.textContent, '1')
  assert.equal(calls, 1)
  label.attach(null)
})
