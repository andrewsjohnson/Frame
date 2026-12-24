import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { compile, compileProject, mount } from '../src/index.mjs'
import { formatFrame } from '../src/format.mjs'
import { localPlan } from '../src/local-plan.mjs'
import { localStore } from '../src/local-react.mjs'
import { localRows } from '../src/local-rows.mjs'
import { isReusableView } from '../src/machine.mjs'
import { renderInsights } from '../src/render-insights.mjs'
import { languageServer } from '../tools/lsp.mjs'

const source = `record Task { id: Int, name: String, done: Bool }
component Badge(place: Int) { state hits = 0 view { Text("{place} {hits}") } }
component App(tasks: List<Task>, open: Bool = false, unit: String = "#") {
    state picked = -1
    action pick(place: Int) { edit { picked = place } }
    view {
        for task, i in tasks.filter(t => !open || !t.done) key task.id {
            Text("{unit}{i} {task.name}")
            Button("Pick {i}", onPress: pick(i))
            Badge(i)
        }
        Text("Picked {picked}")
    }
}`
const task = (id, done = false) => ({ id, name: 'task ' + id, done })
const flat = (nodes) =>
  nodes.flatMap((n) => [
    { id: n.id, kind: n.kind, text: n.args.text ?? n.args.label, place: n.args.place },
    ...flat(n.children ?? [])
  ])
const texts = (app) =>
  flat(app.getSnapshot().view)
    .filter((n) => n.kind === 'Text')
    .map((n) => n.text)

test('positions count the rows shown, from zero', () => {
  const app = mount(compile(source), { props: { tasks: [task(7), task(4, true), task(9)] } })
  assert.deepEqual(texts(app), ['#0 task 7', '#1 task 4', '#2 task 9', 'Picked -1'])
  app.setProps({ tasks: [task(7), task(4, true), task(9)], open: true })
  assert.deepEqual(texts(app), ['#0 task 7', '#1 task 9', 'Picked -1'])
  app.setProps({ tasks: [] })
  assert.deepEqual(texts(app).slice(0, -1), [])
})

test('identity follows the key when a position changes', () => {
  const app = mount(compile(source), { props: { tasks: [task(1), task(2), task(3)] } })
  const badges = () => {
    const nodes = flat(app.getSnapshot().view).filter((n) => n.kind === 'Badge')
    return Object.fromEntries(nodes.map((n) => [n.id, n.place]))
  }
  const before = badges()
  app.setProps({ tasks: [task(3), task(0), task(1), task(2)] })
  const after = badges()
  // The same instances remain, with new positions as ordinary inputs.
  assert.deepEqual(
    Object.keys(before).map((id) => [before[id], after[id]]),
    [
      [0, 2],
      [1, 3],
      [2, 0]
    ]
  )
})

test('a retained screen always matches a new one', () => {
  // Edits keep the untouched records, so this also covers rows that are reused.
  const ir = compile(`record Task { id: Int, name: String, done: Bool }
component App(initial: List<Task>, only: Bool = false, mark: Int = 0) {
    state tasks = initial
    state open = only
    state count = mark
    action flip() { edit { tasks = reverse(tasks) } }
    action spin() { edit { tasks = rotate(tasks) } }
    action drop(id: Int) { edit { tasks = tasks.filter(t => t.id != id) } }
    action add(id: Int) { edit { tasks = append(tasks, Task(id: id, name: "new", done: id % 3 == 0)) } }
    action toggle() { edit { open = !open } }
    action tick() { edit { count = count + 1 } }
    view {
        for task, i in tasks.filter(t => !open || !t.done) key task.id { Text("{i} {task.name}") }
        for task, i in tasks key task.id { Text("{count} {i} {task.id}") Text(task.name) }
    }
}`)
  let seed = 5
  const random = (n) => (seed = (seed * 48271) % 2147483647) % n
  const app = mount(ir, {
    props: { initial: Array.from({ length: 9 }, (_, i) => task(i, i % 2 === 0)) }
  })
  const steps = ['flip', 'spin', 'drop', 'add', 'toggle', 'tick']
  let reused = 0
  for (let i = 0; i < 300; i++) {
    const old = new Set(app.getSnapshot().view)
    const step = steps[random(steps.length)]
    if (step === 'drop') app.dispatch(step, app.getConfirmedState().tasks[random(12)]?.id ?? -1)
    else if (step === 'add') app.dispatch(step, 20 + i)
    else app.dispatch(step)
    const { view } = app.getSnapshot()
    reused += view.filter((n) => old.has(n)).length
    const { tasks, open, count } = app.getConfirmedState()
    const fresh = mount(ir, { props: { initial: tasks, only: open, mark: count } })
    assert.deepEqual(flat(view), flat(fresh.getSnapshot().view), step + ' at ' + i)
  }
  assert.ok(reused > 1000)
})

test('only rows whose own position changed render again', () => {
  const retained = (body) => {
    const app = mount(
      compile(`component App() {
    state names = ["a", "b", "c", "d", "e"]
    action flip() { edit { names = reverse(names) } }
    view { for name, i in names key name { ${body} } }
}`)
    )
    const old = new Set(app.getSnapshot().view)
    app.dispatch('flip')
    const now = app.getSnapshot().view
    assert.ok(now.every(isReusableView))
    return now.map((n) => old.has(n))
  }
  assert.deepEqual(retained('Text("{i} {name}")'), [false, false, true, false, false])
  // An unused position does not cost anything.
  assert.deepEqual(retained('Text(name)'), [true, true, true, true, true])
})

test('fixed rows keep local updates and agree with the general renderer', () => {
  const fixed = `record Line { id: String, on: Bool }
component Panel(initial: List<Line>) {
    state lines = initial
    view {
        for line, i in lines key line.id {
            Text("{i + 1}. {line.id} {line.on}")
            Text("Row {i}")
            Toggle("Line {i}", bind line.on)
        }
    }
}`
  const initial = ['a', 'b', 'c'].map((id) => ({ id, on: false }))
  const ir = compile(fixed)
  const plan = localPlan(ir)
  assert.ok(plan?.rows)
  assert.equal(renderInsights(ir, 'Panel').renderer, 'local')
  const store = localStore(
    ir,
    ir.components.at(-1),
    plan,
    { initial },
    { onError: assert.fail },
    undefined,
    localRows
  )
  const app = mount(ir, { props: { initial } })
  const local = () => store.tree[0].rows.map((r) => r.children.map((c) => c.value?.label ?? c.value))
  const general = () => {
    const values = app.getSnapshot().view.map((n) => n.args.label ?? n.args.text)
    return [0, 3, 6].map((i) => values.slice(i, i + 3))
  }
  assert.deepEqual(local(), general())
  assert.deepEqual(local()[2], ['3. c false', 'Row 2', 'Line 2'])
  store.tree[0].rows[1].children[2].change({ target: { checked: true } })
  app.bind(app.getSnapshot().view[5].args.value.path, true)
  assert.deepEqual(local(), general())
  assert.equal(local()[1][0], '2. b true')
})

test('a position is not a key, a second name for the row, or writable', () => {
  const loop = (header, body = 'Text("x")') =>
    `record T { id: Int } component App(ts: List<T>, i: Int = 0) { view { for ${header} { ${body} } } }`
  const code = (text) => {
    try {
      compile(text)
    } catch (e) {
      return [e.code, text.slice(e.at).match(/^\w+/)[0]]
    }
  }
  assert.deepEqual(code(loop('t, n in ts key n')), ['E0602', 'n'])
  assert.deepEqual(code(loop('t, n in ts key t.id * 10 + n')), ['E0602', 'n'])
  assert.deepEqual(code(loop('t, t in ts key t.id')), ['E0201', 'for'])
  assert.deepEqual(code(loop('t, i in ts key t.id')), ['E0201', 'for'])
  assert.deepEqual(code(loop('t, n in ts key t.id', 'Slider("n", bind n, 0..9)')), ['E0402', 'bind'])
  assert.deepEqual(code(loop('t, n in ts key t.id', 'Text(n)')), ['E0301', 'n'])
  assert.throws(() => compile(loop('t, n in ts')), /stable key/)
  assert.throws(
    () => compile(loop('t, n in ts')),
    (e) => e.hint.startsWith('Use for t, n in items key t.id')
  )
  for (const header of ['t of ts key t.id', 't, n of ts key t.id'])
    assert.throws(
      () => compile(loop(header)),
      (e) => e.message === "Expected 'in', found 'of'" && /gives each item/.test(e.hint)
    )
  // The position ends with the loop. A lambda in the key can reuse its name.
  assert.throws(
    () => compile(loop('t, n in ts key t.id', 'Text("x") } Text("{n}")  if true { Text("y")')),
    /Unknown name n/
  )
  compile(loop('t, n in ts key [t.id].map(n => n + 1).at(0) ?? 0'))
  // Loops without a position keep the same syntax tree.
  assert.equal('index' in compile(loop('t in ts key t.id')).components[0].views[0], false)
})

test('nested loops have separate positions', () => {
  const app = mount(
    compile(`record G { id: Int, names: List<String> }
component App(gs: List<G>) {
    view { for g, row in gs key g.id { for name, column in g.names key name { Text("{row}.{column} {name}") } } }
}`),
    {
      props: {
        gs: [
          { id: 1, names: ['a', 'b'] },
          { id: 2, names: ['c'] }
        ]
      }
    }
  )
  assert.deepEqual(texts(app), ['0.0 a', '0.1 b', '1.0 c'])
})

test('linked modules can use the same name privately', () => {
  const ir = compileProject(
    {
      'App.frame':
        'import { List3 } from "./List3"\nfn n(x: Int) -> Int = x\ncomponent App() { view { List3(["a", "b"]) for t, i in ["z"] key t { Text("{n(i)} {t}") } } }',
      'List3.frame':
        'fn i(x: Int) -> Int = x * 10\nexport component List3(ts: List<String>) { view { for t, n in ts key t { Text("{i(n)} {t}") } } }'
    },
    'App.frame'
  )
  assert.deepEqual(texts(mount(ir)), ['0 z'])
  const list = ir.components.find((c) => c.name !== ir.entry)
  assert.deepEqual(texts(mount(ir, { name: list.name, props: { ts: ['a', 'b'] } })), ['0 a', '10 b'])
})

test('the formatter keeps both names on one line', () => {
  const messy = 'component App() { view { for name  ,i in ["a"]   key name { Text("{i}") } } }'
  const once = formatFrame(messy)
  assert.match(once, /\n {8}for name, i in \["a"\] key name \{\n/)
  assert.equal(formatFrame(once), once)
})

test('the editor describes, completes and renames a position', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'frame-index-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const log = []
  const send = languageServer(
    (m) => log.push(m),
    () => {},
    'test'
  )
  const request = (method, params) => {
    send({ id: log.length + 1, method, params })
    return log.at(-1).result
  }
  request('initialize', { capabilities: { workspace: { workspaceEdit: { documentChanges: true } } } })
  const uri = pathToFileURL(join(root, 'App.frame')).href
  const text =
    'component App(names: List<String>) { view { for name, place in names key name { Text("{place} {name}") Text("{pl}") } } }'
  const textDocument = { uri, version: 1 }
  const at = (index) => ({ textDocument, position: { line: 0, character: index } })
  const valid = text.replace(' Text("{pl}")', '')
  send({ method: 'textDocument/didOpen', params: { textDocument: { ...textDocument, text: valid } } })
  const declared = valid.indexOf('place')
  const used = valid.lastIndexOf('place')
  assert.match(JSON.stringify(request('textDocument/hover', at(used + 1))), /place: Int/)
  assert.equal(request('textDocument/definition', at(used + 1)).range.start.character, declared)
  const edits = request('textDocument/rename', { ...at(declared + 1), newName: 'row' })
    .documentChanges[0].edits
  assert.deepEqual(
    edits.map((e) => e.range.start.character).sort((a, b) => a - b),
    [declared, used]
  )
  textDocument.version = 2
  send({ method: 'textDocument/didChange', params: { textDocument, contentChanges: [{ text }] } })
  const found = request('textDocument/completion', at(text.indexOf('{pl}') + 3))
  assert.ok((found.items ?? found).some((x) => x.label === 'place'))
  // A key can use the row but not its position.
  textDocument.version = 3
  const partial = text.replace('key name', 'key na')
  send({
    method: 'textDocument/didChange',
    params: { textDocument, contentChanges: [{ text: partial }] }
  })
  const keys = request('textDocument/completion', at(partial.indexOf('key na') + 6))
  assert.ok((keys.items ?? keys).some((x) => x.label === 'name'))
  assert.ok(!(keys.items ?? keys).some((x) => x.label === 'place'))
})

test('key expressions can independently bind a name matching the position', () => {
  const source = (key) => `type Key = Num(Int) | Other
record T { id: Int?, key: Key }
component A(ts: List<T>) {
    view { for t, i in ts key ${key} { Text("{i}") } }
}`
  for (const key of ['if let i = t.id { i } else { 0 }', 'match t.key { Num(i) => i Other => 0 }']) {
    const ir = compile(source(key))
    assert.deepEqual(texts(mount(ir, { props: { ts: [{ id: 1, key: { tag: 'Num', values: [1] } }] } })), ['0'])
  }
  assert.throws(() => compile(source('if let i = t.id { i } else { i }')), /key cannot use the position i/)
  assert.throws(() => compile(source('match t.key { Num(i) => i Other => i }')), /key cannot use the position i/)
})
