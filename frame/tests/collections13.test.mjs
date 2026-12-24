import test from 'node:test'
import assert from 'node:assert/strict'
import { compile, mount } from '../src/index.mjs'
import { emitReact } from '../src/web.mjs'

const issue = 'record Issue { id: Int, title: String, rank: Int, live: Bool }'
const source = `${issue}
record Board { revision: Int, issues: List<Issue> }
type Order = ByRank | ByName
fn arrange(items: List<Issue>, order: Order) -> List<Issue> = match order {
    ByRank => items.sortBy(i => i.rank)
    ByName => items.sortBy(i => i.title.lower())
}
fn active(i: Issue, term: String) -> Bool = i.live && i.title.lower().contains(term)
component Panel(initial: List<Issue>) {
    state board = Board(0, initial)
    state query = ""
    state order: Order = ByRank
    state note = ""
    let visible = arrange(board.issues.filter(i => active(i, query)), order)
    let remaining = count(visible)
    action add(i: Issue) { edit { board.issues = board.issues.append(i) } }
    action drop(id: Int) { edit { board.issues = board.issues.filter(i => i.id != id) } }
    action flip() { edit { board.issues = board.issues.reverse() } }
    action renameSort() { edit { order = ByName } }
    view { Title("{remaining} visible") Text(note) }
}`
function rows(n) {
  return Array.from({ length: n }, (_, i) => ({
    id: 101 + i * 13,
    title: 'Task ' + i,
    rank: i % 7,
    live: true
  }))
}
function tracker(t, text, options) {
  const ir = JSON.parse(JSON.stringify(compile(text)))
  const app = mount(ir, { profile: true, ...options })
  t.after(() => app.dispose())
  return app
}
const work = (app) =>
  app
    .getSnapshot()
    .collections.map(({ operation, input, output, evaluated, reused, sorted }) =>
      [operation, input, output, evaluated, reused, sorted].filter((x) => x !== undefined)
    )

test('normalized board replaces, moves, inserts and removes one issue among 1,000', async (t) => {
  const initial = rows(1000)
  const app = tracker(t, source, { props: { initial } })
  const first = app.getSnapshot()
  assert.deepEqual(first.recomputed, ['visible', 'remaining'])
  assert.deepEqual(work(app), [
    ['filter', 1000, 1000, 1000, 0],
    ['sortBy', 1000, 1000, 1000, 0, 1000]
  ])
  const changed = { ...initial[647], rank: -1 }
  const revised = [...initial.filter((i) => i.id !== changed.id), changed]
  app.bind('board', { revision: 1, issues: structuredClone(revised) })
  assert.deepEqual(
    app.getSnapshot().derived.visible,
    revised.toSorted((a, b) => a.rank - b.rank)
  )
  assert.deepEqual(
    first.derived.visible,
    initial.toSorted((a, b) => a.rank - b.rank)
  )
  assert.ok(Object.isFrozen(first.collections) && Object.isFrozen(first.collections[0]))
  assert.deepEqual(work(app), [
    ['filter', 1000, 1000, 1, 999],
    ['sortBy', 1000, 1000, 1, 999, 1]
  ])
  const extra = { ...changed, id: -400 }
  await app.dispatch('add', extra)
  assert.deepEqual(app.getSnapshot().derived.visible.slice(0, 2), [changed, extra])
  assert.deepEqual(work(app), [
    ['filter', 1001, 1001, 1, 1000],
    ['sortBy', 1001, 1001, 1, 1000, 1]
  ])
  await app.dispatch('drop', changed.id)
  assert.deepEqual(work(app), [
    ['filter', 1000, 1000, 0, 1000],
    ['sortBy', 1000, 1000, 0, 1000, 0]
  ])
  await app.dispatch('flip')
  const current = app.getSnapshot()
  assert.equal(current.collections[1].evaluated, 0)
  assert.deepEqual(
    current.derived.visible,
    current.state.board.issues.toSorted((a, b) => a.rank - b.rank)
  )
  assert.ok(Object.isFrozen(current.derived.visible))
  app.bind('note', 'Unrelated')
  assert.deepEqual(app.getSnapshot().recomputed, [])
  assert.deepEqual(app.getSnapshot().collections, [])
  assert.equal(app.getSnapshot().derived.visible, current.derived.visible)
})

test('captures invalidate predicate work and a new sort arm cannot inherit the old keys', async (t) => {
  const initial = rows(37)
  const app = tracker(t, source, { props: { initial } })
  app.bind('query', 'task 1')
  assert.deepEqual(work(app), [
    ['filter', 37, 11, 37, 0],
    ['sortBy', 11, 11, 0, 11, 0]
  ])
  assert.equal(app.getSnapshot().collections[0].mode, 'full')
  await app.dispatch('renameSort')
  assert.deepEqual(work(app), [
    ['filter', 37, 11, 0, 37],
    ['sortBy', 11, 11, 11, 0, 11]
  ])
  assert.deepEqual(
    app.getSnapshot().derived.visible.map((i) => i.title),
    initial
      .map((i) => i.title)
      .filter((title) => title.startsWith('Task 1'))
      .sort()
  )
  app.bind('query', 'missing')
  assert.deepEqual(work(app), [
    ['filter', 37, 0, 37, 0],
    ['sortBy', 0, 0, 0, 0, 0]
  ])
  app.bind('board.issues', [])
  app.bind('query', '')
  await app.dispatch('add', initial[0])
  assert.deepEqual(app.getSnapshot().derived.visible, [initial[0]])
  const another = tracker(t, source, { props: { initial } })
  assert.equal(another.getSnapshot().collections[0].evaluated, 37)
})

test('keyed controls retain write addresses when an edit changes sort order or visibility', (t) => {
  const app = tracker(
    t,
    `${issue}
  component ListUI(initial: List<Issue>){
      state items=initial
      let active=items.filter(i=>i.live).sortBy(i=>i.rank)
      view { for i in active key i.id { Row {
          Text(i.title)
          Slider("Rank",bind i.rank,0..10)
          Toggle("Active",bind i.live)
      } } }
  }`,
    { props: { initial: rows(25) } }
  )
  const [original, second] = app.getSnapshot().view
  app.bind(original.children[1].args.value.path, 10)
  assert.equal(app.getSnapshot().view[0], second)
  assert.equal(app.getSnapshot().view.at(-1).children[0].args.text, 'Task 0')
  assert.deepEqual(work(app), [
    ['filter', 25, 25, 1, 24],
    ['sortBy', 25, 25, 1, 24, 1]
  ])
  app.bind(original.children[2].args.value.path, false)
  assert.equal(app.getSnapshot().state.items[0].live, false)
  assert.deepEqual(work(app), [
    ['filter', 25, 24, 1, 24],
    ['sortBy', 24, 24, 0, 24, 0]
  ])
  assert.equal(app.getSnapshot().view.length, 24)
  assert.equal(app.getSnapshot().view[0], second)
})

test('duplicate fields, tied keys and arbitrary moves agree with full re-evaluation', (t) => {
  const text = source.replace(
    'id: Int, title: String, rank: Int, live: Bool',
    'live: Bool, id: Int, title: String, rank: Int'
  )
  const initial = rows(30)
  const fast = tracker(t, text, { props: { initial } })
  const full = tracker(t, text, { props: { initial }, incremental: false })
  let seed = 239
  const random = (n) => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) % n
  const input = initial.slice()
  for (let n = 0; n < 143; n++) {
    const i = random(input.length)
    switch (n % 7) {
      case 0:
        input.reverse()
        break
      case 1:
        input[i] = { ...input[i], rank: random(4) }
        break
      case 2:
        input.splice(random(input.length), 0, { ...input[i] })
        break
      case 3:
        input.splice(i, 1)
        break
      case 4:
        input[i] = { ...input[i], live: !input[i].live }
        break
      case 5:
        input.splice(random(input.length), 0, ...input.splice(i, 1))
        break
      case 6:
        for (const app of [fast, full]) app.bind('query', n % 2 ? 'task 2' : '')
        break
    }
    for (const app of [fast, full]) app.bind('board', { revision: n + 1, issues: input })
    assert.deepEqual(fast.getSnapshot().derived, full.getSnapshot().derived)
    assert.deepEqual(fast.getSnapshot().metrics, full.getSnapshot().metrics)
  }
})

test('failed callback or view never installs a partial projection', (t) => {
  const app = tracker(
    t,
    `${issue}
  component Failures(initial:List<Issue>){
      state items=initial
      let ordered=items.filter(i=>i.live).sortBy(i=>40/i.rank)
      view { Title("{10 / count(ordered)}") }
  }`,
    { props: { initial: rows(6).slice(1) } }
  )
  const before = app.getSnapshot()
  const original = before.state.items
  assert.throws(() => app.bind('items', [...original, rows(1)[0]]), /Division by zero/)
  assert.equal(app.getSnapshot(), before)
  assert.throws(
    () =>
      app.bind(
        'items',
        original.map((x) => ({ ...x, live: false }))
      ),
    /Division by zero/
  )
  assert.equal(app.getSnapshot(), before)
  app.bind('items', original.slice(1))
  assert.deepEqual(work(app), [
    ['filter', 4, 4, 0, 4],
    ['sortBy', 4, 4, 0, 4, 0]
  ])
})

test('higher-order values, opaque JS helpers and custom builtins retain their own semantics', (t) => {
  const fn = `fn positive(n:Int)->Bool=n>0
  component Demo(){
      state ns=[1,2,3]
      let via=ns.filter(positive)
      let nested=ns.filter(n=>positive(n))
      let key:(Int)->Bool=n=>n>0
      let unknown=ns.filter(n=>key(n))
      view{}
  }`
  const app = tracker(t, fn)
  app.bind('ns', [0, 2, 3])
  assert.deepEqual(
    app.getSnapshot().collections.map((x) => x.mode),
    ['incremental', 'incremental', 'fallback']
  )
  const ir = structuredClone(compile(fn))
  let calls = 0
  Object.assign(ir.functions[0], {
    js: { exportName: 'positive', effects: [] },
    implementation: (n) => {
      calls++
      return n > 0
    }
  })
  const foreign = mount(ir, { profile: true })
  t.after(() => foreign.dispose())
  foreign.bind('ns', [0, 2, 3])
  assert.equal(calls, 12)
  assert.deepEqual(
    foreign.getSnapshot().collections.map((x) => x.mode),
    ['fallback', 'fallback', 'fallback']
  )
  const custom = tracker(t, fn, { builtins: { filter: (xs, keep) => xs.filter((x) => !keep(x)) } })
  custom.bind('ns', [0, 2, 3])
  assert.deepEqual(custom.getSnapshot().derived.via, [0])
  assert.deepEqual(custom.getSnapshot().collections, [])
})

test('cached callback costs preserve the work limit on list expansion', (t) => {
  const expensive = Array(55).fill('n').join('+')
  const app = tracker(
    t,
    `
  component Limits(initial:List<Int>){
      state ns=initial
      let included=ns.filter(n=>${expensive}>0)
      view{}
  }`,
    { props: { initial: Array(1400).fill(1) } }
  )
  const before = app.getSnapshot()
  assert.throws(() => app.bind('ns', Array(2048).fill(1)), /Work limit/)
  assert.equal(app.getSnapshot(), before)
  app.bind('ns', Array(1401).fill(1))
  assert.deepEqual(work(app), [['filter', 1401, 1401, 1, 1400]])
})

test('profiling is opt-in and plans reset on source replacement', (t) => {
  const initial = rows(6)
  const quiet = tracker(t, source, { profile: false, props: { initial } })
  assert.equal('collections' in quiet.getSnapshot(), false)
  assert.equal('recomputed' in quiet.getSnapshot(), false)
  const app = tracker(t, source, { props: { initial } })
  app.prepareStyles(compile(source.replace('visible")', 'displayed")')), true)()()
  app.bind('board.issues', initial.slice(1))
  assert.equal(app.getSnapshot().collections[0].mode, 'full')
  const js = emitReact(compile(source))
  assert.match(js, /function collectionPass\(/)
  assert.doesNotMatch(
    emitReact(compile('component Tiny(){ state n=1 view { Text("{n}") }}')),
    /function collectionPass\(/
  )
})

test('profile events count actual predicate and sort key expression visits', (t) => {
  const ir = compile(`${issue}
    component Visits(initial: List<Issue>) {
        state items = initial
        let shown = items.filter(i => i.live).sortBy(i => i.rank)
        view {}
    }`)
  const sort = ir.components[0].fields[1].value
  const filter = sort.args[0].value
  const events = []
  const initial = rows(17)
  const app = mount(ir, { props: { initial }, onProfile: (event) => events.push(event) })
  t.after(() => app.dispose())
  const visits = (event, call) =>
    event.expressions.find((e) => e.at === call.args[1].value.body.at && e.kind === 'ref')?.count ?? 0
  const first = app.getSnapshot()
  assert.equal(visits(first, filter), 17)
  assert.equal(visits(first, sort), 17)
  app.bind('items', [...initial, { ...initial[0], id: -1, live: false }])
  assert.equal(events.length, 1)
  assert.equal(visits(events[0], filter), 1)
  assert.equal(visits(events[0], sort), 0)
  assert.deepEqual(events[0].recomputed, ['shown'])
  assert.equal(events[0].collections[0].reused, 17)
})

test('clearing a multi-step search restores the complete filter and stable sort for unchanged data', (t) => {
  const initial = rows(1000)
  const app = tracker(t, source, { props: { initial } })
  const all = app.getSnapshot().derived.visible
  for (const term of ['task 2', 'task 20', 'nothing']) app.bind('query', term)
  app.bind('board', { revision: 2, issues: structuredClone(initial) })
  app.bind('query', '')
  assert.deepEqual(work(app), [
    ['filter', 1000, 1000, 0, 1000],
    ['sortBy', 1000, 1000, 0, 1000, 0]
  ])
  assert.deepEqual(app.getSnapshot().derived.visible, all)
  app.bind('query', 'task 80')
  app.bind('query', '')
  assert.equal(
    app.getSnapshot().collections.every((s) => s.evaluated === 0),
    true
  )
})

test('changing a hidden record, its order or a sort capture prevents stale restoration', async (t) => {
  const initial = rows(42)
  const app = tracker(t, source, { props: { initial } })
  app.bind('query', 'task 13')
  const changed = structuredClone(initial).reverse()
  changed[0].title = 'A new title'
  changed[0].rank = 0
  changed[3].live = false
  app.bind('board', { revision: 1, issues: changed })
  app.bind('query', '')
  assert.deepEqual(
    app.getSnapshot().derived.visible,
    changed.filter((i) => i.live).sort((a, b) => a.rank - b.rank)
  )
  assert.equal(app.getSnapshot().collections[0].evaluated, 42)
  app.bind('board.issues', initial)
  app.bind('query', 'task 11')
  await app.dispatch('renameSort')
  app.bind('query', '')
  assert.deepEqual(
    app.getSnapshot().derived.visible.map((i) => i.title),
    initial.map((i) => i.title).sort()
  )
  assert.equal(app.getSnapshot().collections[1].evaluated, 41)
})

test('typed success preserves only validated rows, with rollback on malformed confirmation', async (t) => {
  const initial = rows(16)
  const replies = []
  const app = tracker(
    t,
    `${issue}
 record Board { revision: Int, issues: List<Issue> }
 server action store.save(board:Board) -> Board
 client component Panel(initial:List<Issue>) {
    state current=Board(0,initial)
    action save(board:Board) {
      optimistic { current=board }
      let saved = try await store.save(board)
      edit { current=saved }
    }
    view { Title("{current.revision}") }
 }`,
    {
      props: { initial },
      actions: { 'store.save': () => new Promise((resolve) => replies.push(resolve)) }
    }
  )
  const current = () => app.getSnapshot().state.current
  const start = (revision) => app.dispatch('save', { revision, issues: structuredClone(initial) })
  const one = start(1),
    first = current()
  const two = start(2),
    second = current()
  replies[0]({ ok: true, value: structuredClone(first) })
  await one
  assert.equal(current(), second)
  const reply = structuredClone(second)
  reply.revision = 3
  reply.issues[7].rank = 48
  replies[1]({ ok: true, value: reply })
  await two
  const saved = current()
  assert.deepEqual(saved, reply)
  assert.notEqual(saved.issues[7], second.issues[7])
  assert.equal(saved.issues[6], second.issues[6])
  assert.ok(Object.isFrozen(saved.issues[7]))
  reply.issues[7].rank = 69
  assert.equal(saved.issues[7].rank, 48)
  const three = start(4)
  const malformed = structuredClone(current())
  malformed.issues[15].live = 'yes'
  replies[2]({ ok: true, value: malformed })
  await three
  assert.equal(current(), saved)
  assert.equal(app.getSnapshot().status.save.error, 'Action failed')
  const four = start(5)
  const clone = current()
  replies[3]({ ok: true, value: structuredClone(clone) })
  await four
  assert.equal(current(), clone)
})
