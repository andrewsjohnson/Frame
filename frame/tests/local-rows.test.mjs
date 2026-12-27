import test from 'node:test'
import assert from 'node:assert/strict'
import { compile, mount } from '../src/index.mjs'
import { emitReact } from '../src/web.mjs'
import { localPlan } from '../src/local-plan.mjs'
import { createLocalComponent, localStore } from '../src/local-react.mjs'
import { localRows } from '../src/local-rows.mjs'
import { renderInsights } from '../src/render-insights.mjs'

const reading = 'record Meter { code: String, label: String, level: Int, live: Bool }'
const board = `${reading}
component Panel(initial: List<Meter>, threshold: Int = 2) {
    state meters = initial
    let total = count(meters)
    let online = count(filter(meters, x => x.live))
    let loud = count(filter(meters, x => x.level >= threshold && x.live))
    let muted = total - online
    view {
        Title("{online} live, {loud} loud, {muted} muted")
        Column {
            for x in meters key x.code {
                Row {
                    Text("{x.label} {x.level}")
                    Slider("Level", bind x.level, 1..10)
                    Toggle("Live", bind x.live)
                    TextField("Label", bind x.label)
                }
            }
        }
        for y in meters key y.code {
            Toggle("Mirror {y.label}", bind y.live)
            Text("{y.code} {online} {y.live}")
        }
        Text("{total} meters")
    }
}`
function records(n) {
  return Array.from({ length: n }, (_, i) => ({
    code: 'R–' + (1009 + i * 31),
    label: 'Line ' + i,
    live: i % 2 === 0,
    level: 1 + (i % 10)
  }))
}
function setup(source, props, observe) {
  const ir = compile(source)
  const plan = localPlan(ir)
  assert.ok(plan?.rows, 'expected local rows')
  const errors = []
  const store = localStore(
    ir,
    ir.components.at(-1),
    plan,
    props,
    { onError: (e) => errors.push(e) },
    undefined,
    (ir, plan, fields, run) =>
      localRows(ir, plan, fields, (e, env) => {
        observe?.(e)
        return run(e, env)
      })
  )
  return { ir, plan, errors, store, tree: store.tree }
}
const toggle = (control, checked) => control.change({ target: { checked } })
const slide = (control, value) => control.change({ target: { value: String(value) } })
const rowAt = (tree, i) => tree[1].children[0].rows[i].children[0].children

test('two projections and captured counts follow the general renderer through edits and new props', () => {
  const initial = records(17)
  const copy = structuredClone(initial)
  const { ir, store, errors, tree } = setup(board, { initial })
  const app = mount(ir, { props: { initial } })
  for (let i = 0; i < 87; i++) {
    const k = (i * 7) % initial.length
    const controls = rowAt(tree, k)
    const view = app.getSnapshot().view
    const fields = view[1].children[k].children
    switch (i % 5) {
      case 0: {
        const next = !controls[2].value.value
        toggle(controls[2], next)
        app.bind(fields[2].args.value.path, next)
        break
      }
      case 1: {
        const next = (i % 10) + 1
        slide(controls[1], next)
        app.bind(fields[1].args.value.path, next)
        break
      }
      case 2: {
        const next = 'Edited ' + i
        controls[3].bind(next)
        app.bind(fields[3].args.value.path, next)
        break
      }
      case 3: {
        const next = !controls[2].value.value
        toggle(tree[2].rows[k].children[0], next)
        app.bind(view[2 + 2 * k].args.value.path, next)
        break
      }
      case 4: {
        const props = { initial: [], threshold: (i % 8) + 1 }
        app.setProps(props)
        store.setProps(props)
        break
      }
    }
    const expected = app.getSnapshot().view
    assert.equal(tree[0].value, expected[0].args.text)
    assert.equal(tree.at(-1).value, expected.at(-1).args.text)
    for (let j = 0; j < initial.length; j++) {
      const row = rowAt(tree, j)
      const actual = expected[1].children[j].children
      assert.equal(row[0].value, actual[0].args.text)
      for (const n of [1, 2, 3]) assert.equal(row[n].value.value, actual[n].args.value.value)
      const mirror = tree[2].rows[j].children
      assert.equal(mirror[0].value.label, expected[2 + 2 * j].args.label)
      assert.equal(mirror[0].value.value, expected[2 + 2 * j].args.value.value)
      assert.equal(mirror[1].value, expected[3 + 2 * j].args.text)
    }
  }
  assert.deepEqual(errors, [])
  assert.deepEqual(initial, copy)
  app.dispose()
})

const simple = `${reading}
component Bank(input: List<Meter>){
    state bank = input
    let active = count(filter(bank, m => !m.live))
    view {
        Title("Count {active}")
        for meter in bank key meter.code {
            Row { Text(meter.label) Toggle("Live",bind meter.live) }
        }
    }
}`

test('one write evaluates two predicate values and only the edited row at any supported length', () => {
  for (const n of [1, 100, 500, 1364]) {
    let tests = 0
    const { tree, errors } = setup(simple, { input: records(n) }, (e) => {
      if (e.k === 'unary') tests++
    })
    const rows = tree[1].rows
    assert.equal(tests, n)
    tests = 0
    for (const row of rows.slice(0, -1)) {
      for (const leaf of row.children[0].children)
        leaf.evaluate = () => {
          throw Error('Visited a sibling')
        }
    }
    const target = rows.at(-1).children[0].children[1]
    toggle(target, !target.value.value)
    assert.deepEqual(errors, [])
    assert.equal(tests, 2)
    assert.equal(tree[0].value, 'Count ' + (Math.floor(n / 2) + (n % 2 ? 1 : -1)))
    const after = target.value.value
    toggle(target, after)
    assert.equal(tests, 2)
  }
})

test('empty loops preserve following controls and every mount owns its edits', () => {
  const empty = setup(board, { initial: [] })
  assert.equal(empty.tree.at(-1).value, '0 meters')
  const literal = `${reading}
  component Deck() {
    state levels=[Meter("a","Pad",3,true),Meter("b","Lead",5,false)]
    let active=count(filter(levels, x=>x.live))
    view { for x in levels key x.code { Toggle("Live",bind x.live) } Title("{active}") }
  }`
  const a = setup(literal, {})
  const b = setup(literal, {})
  toggle(a.tree[0].rows[0].children[0], false)
  assert.equal(a.tree.at(-1).value, '0')
  assert.equal(b.tree.at(-1).value, '1')
  const input = records(2)
  const x = setup(simple, { input })
  input[0].live = false
  assert.equal(x.tree[1].rows[0].children[0].children[1].value.value, true)
  assert.throws(() => x.store.setProps({ input: [{}] }), /Meter/)
})

test('reject invalid shapes, duplicate keys, overflow and edits that cannot publish atomically', () => {
  const all = records(2)
  assert.throws(() => setup(simple, { input: [all[0], all[0]] }), { code: 'R0602' })
  assert.throws(() => setup(simple, { input: [{ ...all[0], live: 1 }] }), /Bool/)
  assert.throws(() => setup(simple, { input: records(1365) }), { code: 'R0601' })
  assert.throws(() => setup(simple, { input: records(50001) }), /List/)
  const { tree, errors } = setup(
    simple.replace('Title("Count {active}")', 'Title("Quotient {12 / active}")'),
    { input: all }
  )
  const control = tree[1].rows[1].children[0].children[1]
  const checkbox = { checked: false, defaultChecked: false }
  control.attachInput(checkbox)
  checkbox.checked = true
  toggle(control, true)
  assert.equal(errors[0].code, 'R0001')
  assert.equal(tree[0].value, 'Quotient 12')
  assert.equal(control.value.value, false)
  assert.equal(checkbox.checked, false)
  toggle(tree[1].rows[0].children[0].children[1], false)
  assert.equal(tree[0].value, 'Quotient 6')
  toggle(control, true)
  assert.equal(checkbox.checked, true)
  assert.equal(tree[0].value, 'Quotient 12')
})

test('computed lists, structural edits, alternate keys and whole-list comparisons fall back safely', () => {
  for (const text of [
    simple.replace('in bank key', 'in sortBy(bank, x=>x.label) key'),
    simple.replace('in bank key', 'in filter(bank, x=>x.live) key'),
    simple.replace('view {', 'action flip(){edit{bank=reverse(bank)}} view {'),
    simple.replace('view {', 'let same=bank == input view {'),
    simple.replace('view {', 'view { for r in bank key r.label { Text(r.code) }')
  ]) {
    const ir = compile(text)
    assert.equal(localPlan(ir), null)
    assert.equal(renderInsights(ir).renderer, 'general')
    assert.match(emitReact(ir), /return createReactHost\(/)
  }
  const ir = compile(simple)
  assert.match(emitReact(ir), /return createLocalComponent\(/)
  assert.match(emitReact(ir, { local: false }), /return createReactHost\(/)
  assert.match(emitReact(ir, { vite: { dev: false } }), /runtime\/local-rows.mjs/)
})

test('one validation per store on hydration and no caption refs for 500 immutable labels', () => {
  const ir = compile(`${reading}
    component GridView(input: List<Meter>, prefix: String = "Count"){
      state bank = input
      let n = count(filter(bank, m => m.live))
      view {
        Title("{prefix} {n}")
        for m in bank key m.code { Row { Text(m.label,part:caption) Toggle("Live",bind m.live) } }
      }
    }`)
  let normalized = 0
  const input = records(500).map((row) => ({
    ...row,
    get label() {
      normalized++
      return row.label
    }
  }))
  let store
  const updates = []
  const effects = []
  const captions = []
  // Capture the generated output and replay the layout effects of one
  // committed store, independently of how often React tries a fresh render.
  const React = {
    useState: (init) => [(store ??= init())],
    useEffect: (effect) => effects.push(effect),
    createElement(type, props) {
      if (type === 'span') captions.push(props)
    }
  }
  const App = createLocalComponent(
    React,
    ir,
    localPlan(ir),
    { onProfile: (e) => updates.push(e) },
    { localRows }
  )
  function render(props) {
    effects.length = 0
    captions.length = 0
    App(props)
    for (const effect of effects) {
      effect()
      effect()
    }
  }
  render({ input, partProps: { caption: { className: 'first', style: { color: 'blue' } } } })
  assert.equal(normalized, 500)
  assert.equal(updates.length, 0)
  assert.equal(captions.length, 500)
  assert.ok(captions.every((p) => p.ref === undefined && p.style.color === 'blue'))
  const [heading, list] = store.tree
  assert.equal(heading.value, 'Count 250')
  const [caption, live] = list.rows[0].children[0].children
  assert.equal(caption.mask, 0)
  assert.equal(caption.attach, undefined)
  assert.equal(caption.value, 'Line 0')
  caption.evaluate = () => assert.fail('an edit revisited an immutable caption')
  toggle(live, false)
  assert.equal(heading.value, 'Count 249')
  assert.equal(updates.length, 1)
  render({
    input: [],
    prefix: 'Now',
    partProps: { caption: { className: 'second', style: { color: 'green' } } }
  })
  assert.equal(heading.value, 'Now 249')
  assert.equal(updates.length, 2)
  assert.ok(captions.every((p) => p.className === 'frame-text second' && p.style.color === 'green'))
  const invalid = { input: [{}] }
  assert.throws(() => render(invalid), /Meter/)
  assert.throws(() => render(invalid), /Meter/)
  render({ input: [], prefix: 'Back' })
  assert.equal(heading.value, 'Back 249')
  assert.equal(captions.length, 500)
  assert.ok(captions.every((p) => p.className === 'frame-text'))
})

test('row masks follow later aliases and live props, independently per source list', () => {
  const { tree, store, errors } = setup(
    `${reading}
    component Pair(input:List<Meter>, prefix:String="A") {
      state left=input
      state right=input
      view {
        for first in left key first.code {
          Text(first.label)
          Text("{prefix}: {first.code}")
          Toggle("Live",bind first.live)
        }
        for second in right key second.code { Text(second.label) }
        for again in left key again.code {
          Column { TextField("Name",bind again.label) }
        }
      }
    }`,
    { input: records(2) }
  )
  const [caption, tag, live] = tree[0].rows[0].children
  const other = tree[1].rows[0].children[0]
  const editor = tree[2].rows[0].children[0].children[0]
  assert.equal(caption.mask, live.mask)
  assert.ok(tag.mask && !(tag.mask & live.mask))
  assert.equal(other.mask, 0)
  const node = { textContent: '' }
  caption.attach(node)
  assert.equal(node.textContent, 'Line 0')
  editor.bind('Updated')
  assert.equal(node.textContent, 'Updated')
  assert.equal(other.value, 'Line 0')
  caption.attach(null)
  editor.bind('Offline')
  assert.equal(node.textContent, 'Updated')
  const replacement = { textContent: '' }
  caption.attach(replacement)
  assert.equal(replacement.textContent, 'Offline')
  store.setProps({ input: [], prefix: 'B' })
  assert.equal(tag.value, 'B: R–1009')
  assert.equal(caption.value, 'Offline')
  assert.deepEqual(errors, [])
})
