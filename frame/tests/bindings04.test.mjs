import { readFileSync } from 'node:fs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { compile, complete, mount, createDebugSession, createLivePreview } from '../src/index.mjs'
import { emitHTML, emitReact } from '../src/web.mjs'
const source = readFileSync(new URL('../examples/Tasks.frame', import.meta.url), 'utf8')
const tasks = compile(source)
const rows = (m) => m.getSnapshot().view.filter((v) => v.kind === 'TaskRow')
const field = (src, needle, text) => {
  const s = src.replace(needle, text)
  return complete(s.replace('^', ''), s.indexOf('^'), { explicit: true, ir: tasks }).items
}
test('search, sort, bind, rewind and fork update the original task ID', async () => {
  const d = createDebugSession({}, JSON.parse(JSON.stringify(tasks)))
  const m = d.session.m
  await m.dispatch('sort')
  assert.equal(rows(m)[0].args.title.value, 'Add keyboard shortcuts')
  const gesture = Symbol()
  for (const q of ['K', 'Ke', 'KEYboard']) m.bind('query', q, gesture)
  assert.equal(d.history.index, 2)
  assert.equal(rows(m).length, 1)
  const r = rows(m)[0]
  r.args.title.write('Review keyboard changes')
  r.args.done.write(true)
  const after = m.getSnapshot()
  assert.equal(after.state.tasks[2].title, 'Review keyboard changes')
  assert.deepEqual(
    after.state.tasks.map((t) => t.done),
    [true, false, true, false]
  )
  assert.equal(after.derived.remaining, 2)
  assert.deepEqual(d.history.steps.at(-1).changes, [
    { name: 'tasks[3].done', before: false, after: true }
  ])
  m.bind('hideDone', true)
  assert.equal(rows(m).length, 0)
  const prior = d.seek(2).m
  assert.equal(rows(prior)[0].args.done.value, false)
  rows(prior)[0].args.title.write('Keyboard QA')
  assert.equal(d.history.branch, 1)
  assert.equal(d.seek(5, 0).m.getSnapshot().derived.remaining, 2)
  assert.equal(d.seek(6, 1).m.getSnapshot().state.tasks[2].title, 'Keyboard QA')
  d.dispose()
})
test('a control remains bound after reorder but cannot write to a removed row', async () => {
  const m = mount(tasks)
  const before = m.getSnapshot().state.tasks
  const r = rows(m)[2].args
  m.bind('tasks', before.toReversed())
  const ordered = m.getSnapshot().state.tasks
  r.done.write(true)
  const changed = m.getSnapshot().state.tasks
  assert.equal(changed[1].done, true)
  assert.equal(changed[0], ordered[0])
  assert.notEqual(changed[1], ordered[1])
  assert.equal(before[2].done, false)
  await r.removeTask()
  assert.throws(() => r.title.write('Stale'), /no longer in the list/)
  assert.deepEqual(
    m.getSnapshot().state.tasks.map((t) => t.id),
    [4, 2, 1]
  )
})
test('wrong-typed writes and hidden duplicate keys leave the last state intact', () => {
  const m = mount(tasks)
  m.bind('query', 'wire')
  const before = m.getSnapshot(),
    items = before.state.tasks
  assert.throws(() => rows(m)[0].args.done.write('true'), TypeError)
  assert.throws(() => m.bind('tasks', [...items, { id: 2, title: 'Hidden', done: true }]), {
    code: 'R0602'
  })
  assert.equal(m.getSnapshot(), before)
})
test('add is one transaction, resets search and draft, allocates monotone IDs, and undo restores the draft', async () => {
  const d = createDebugSession({}, tasks)
  const m = d.session.m
  m.bind('query', 'no results')
  m.bind('draft', '  Test offline  ')
  await m.dispatch('add')
  assert.equal(d.history.index, 3)
  const { state } = m.getSnapshot()
  assert.deepEqual(state.tasks[4], { id: 5, title: 'Test offline', done: false })
  assert.deepEqual([state.query, state.draft, state.nextId], ['', '', 6])
  await m.dispatch('discard', 5)
  m.bind('draft', 'Next')
  await m.dispatch('add')
  assert.equal(m.getSnapshot().state.tasks.at(-1).id, 6)
  await m.dispatch('clearDone')
  assert.equal(m.getSnapshot().state.tasks.length, 4)
  assert.equal(d.seek(2).m.getSnapshot().state.draft, '  Test offline  ')
  d.dispose()
})
test('hot rebuild preserves task data and retargets child bindings to the new owner', async () => {
  const a = createLivePreview({}, tasks)
  a.m.bind('query', 'keyboard')
  await a.m.dispatch('sort')
  rows(a.m)[0].args.title.write('Keyboard QA')
  const b = createLivePreview({}, compile(source.replace('Project tasks', 'Next')), {}, a)
  a.dispose()
  const [, child] = [...b.active.values()]
  assert.equal(child.getSnapshot().view[0].children[1].args.value.value, 'Keyboard QA')
  child.bind('done', true)
  assert.equal(b.m.getSnapshot().state.tasks[2].done, true)
  assert.equal(a.m.getSnapshot().state.tasks[2].done, false)
  b.dispose()
})
test('multi-level bindings read through to the latest owner during edits', async () => {
  const ir = compile(`
    record Settings { value:Int, label:String }
    component Child(n:Binding<Int>){
      action increment() !{State}{ edit {n+=1} }
      view { Slider("Count",bind n,0..10) Text("{n}") }
    }
    component Middle(s:Binding<Settings>){view{Child(bind s.value)}}
    component Parent(){state options=Settings(4,"Keep") view{Middle(bind options)}}
  `)
  const d = createDebugSession({}, ir)
  const [root, , child] = [...d.session.active.values()]
  child.bind('n', 6)
  await child.dispatch('increment')
  await child.dispatch('increment')
  assert.deepEqual(root.getSnapshot().state.options, { value: 8, label: 'Keep' })
  assert.equal(d.history.steps.at(-1).name, 'options.value')
  assert.equal(d.seek(1).m.getSnapshot().state.options.value, 6)
  d.dispose()
})
const listProgram = (collection, target = 'r.name', key = 'r.id', view = 'TextField') => `
  record R{id:Int,name:String}
  component Main(){state items=[R(1,"first"),R(2,"second")]
    let result=${collection}
    view{for r in result key ${key} {${view}("Name", bind ${target})}}}
`
test('direct edit controls resolve their original record through chained, key-preserving operations', () => {
  const m = mount(compile(listProgram('rotate(sortBy(filter(reverse(items),x=>true),x=>x.id))')))
  const ref = m.getSnapshot().view[0].args.value
  assert.equal(ref.value, 'second')
  m.bind(ref.path, 'new name')
  assert.equal(m.getSnapshot().state.items[1].name, 'new name')
})
test('bindings complete by compatible type and TextField snippets reuse the visible input', () => {
  assert.deepEqual(
    field(source, 'bind title', 'bind ^').map((x) => x.name),
    ['title']
  )
  assert.deepEqual(
    field(source, 'bind task.done', 'bind task.^').map((x) => x.name),
    ['done']
  )
  assert.equal(field(source, 'Binding<String>', 'Bin^')[0].text, 'Binding<String>')
  const item = field(source, 'TextField("Task title", bind title,', 'TextF^')[0]
  assert.match(item.text, /TextField.*bind title/)
})
test('offline and React targets include the controls and contain no execute-source escape hatch', () => {
  for (const body of [emitReact(tasks), emitHTML(tasks)]) {
    assert.match(body, /frame-textfield/)
    assert.match(body, /Project tasks/)
    assert.doesNotMatch(body, /\beval\s*\(/)
  }
  assert.match(
    readFileSync(new URL('../demo/Playground.html', import.meta.url), 'utf8'),
    /Project tasks/
  )
})
for (const [name, src, code] of [
  ['computed rows', listProgram('map(items,x=>x)'), 'E0402'],
  ['editing a key', listProgram('items', 'r.id'), 'E0402'],
  ['non-field key', listProgram('items', 'r.name', 'r.id+1'), 'E0402'],
  ['ordinary input', 'component A(s:String=""){view{TextField("Name",bind s)}}', 'E0402'],
  ['derived field', 'component A(){let s="x" view{TextField("Name",bind s)}}', 'E0402'],
  ['wrong field type', 'component A(){state n=1 view{TextField("Name",bind n)}}', 'E0301'],
  [
    'plain value in place of a binding',
    'component A(text:Binding<String>){view{}} component B(){view{A("test")}}',
    'E0301'
  ],
  [
    'mixed ownership transaction',
    'component A(n:Binding<Int>){state b=0 action go(){edit{n+=1 b+=1}} view{}}',
    'E0403'
  ],
  ['stored binding', 'record Bad { field:Binding<String> } component A(){view{}}', 'E0203'],
  [
    'binding passed through effectful callback',
    'component A(){state n=1 let x=map([1],a=>bind n) view{}}',
    'E0402'
  ]
])
  test('prevents ' + name, () => assert.throws(() => compile(src), { code }))
