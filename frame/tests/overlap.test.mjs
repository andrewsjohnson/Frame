import test from 'node:test'
import assert from 'node:assert/strict'
import { compile, mount } from '../src/index.mjs'

const head = `type Refusal = Denied
record Item { id: Int, title: String }
fn put(xs: List<Item>, id: Int, to: String) -> List<Item> = xs.map(x => put1(x, id, to))
fn put1(x: Item, id: Int, to: String) -> Item = if x.id == id { Item(x.id, to) } else { x }
server action api.rename(id: Int, title: String) -> String throws Refusal
client component A() {
  state items = [Item(1, "a"), Item(2, "b")]
`
const send = (assign, final = '') =>
  `optimistic { items = ${assign} } ${final ? 'let saved = ' : ''}try await api.rename(id, to) recover { Denied => fail "no" } ${final}`
const source = `${head}
  action rename(id: Int, to: String) { ${send('put(items, id, to)')} }
  action renameSaved(id: Int, to: String) { ${send('put(items, id, to)', 'edit { items = put(items, id, saved) }')} }
  action reset(id: Int, to: String) { ${send('[Item(1, to), Item(2, to)]')} }
  view { for x in items key x.id { Text(x.title) } }
}`
const ir = compile(source)

function* permutations(xs) {
  if (!xs.length) yield []
  for (const x of xs) for (const rest of permutations(xs.filter((y) => y !== x))) yield [x, ...rest]
}
const settle = () => new Promise((done) => setImmediate(done))

// steps: [action, row, title]. Checks the screen after every reply.
async function check(steps, order, accepted, expected) {
  const replies = []
  const m = mount(ir, { actions: { 'api.rename': () => new Promise((done) => replies.push(done)) } })
  const titles = () =>
    m
      .getSnapshot()
      .state.items.map((x) => x.title)
      .join()
  for (const step of steps) m.dispatch(...step)
  await settle()
  const state = steps.map(() => 'open')
  assert.equal(titles(), expected(state, []))
  const settled = []
  for (const i of order) {
    const title = steps[i][2]
    // The server can store a slightly different title.
    const value = steps[i][0] === 'renameSaved' ? title + '!' : title
    replies[i](accepted[i] ? { ok: true, value } : { ok: false, failure: { tag: 'Denied', values: [] } })
    await settle()
    state[i] = accepted[i] ? 'yes' : 'no'
    settled.push(i)
    assert.equal(titles(), expected(state, settled), JSON.stringify({ steps, order, accepted, settled }))
  }
  m.dispose()
}

test('list changes keep their order for every set of replies', async () => {
  let runs = 0
  for (const action of ['rename', 'renameSaved'])
    for (const rows of [
      [1, 1, 1],
      [1, 1, 2],
      [1, 2, 1],
      [2, 1, 1]
    ]) {
      const steps = rows.map((row, i) => [action, row, 't' + i])
      // The original list plus every change that was not refused, oldest first.
      const expected = (state) => {
        const titles = ['a', 'b']
        steps.forEach(([, row, title], i) => {
          if (state[i] === 'no') return
          titles[row - 1] = title + (action === 'renameSaved' && state[i] === 'yes' ? '!' : '')
        })
        return titles.join()
      }
      for (const order of permutations([0, 1, 2]))
        for (let bits = 0; bits < 8; bits++, runs++)
          await check(
            steps,
            order,
            [0, 1, 2].map((i) => !!(bits & (1 << i))),
            expected
          )
    }
  assert.equal(runs, 384)
})

test('whole values and list changes mix in invocation order', async () => {
  // A confirmed whole value also replaces everything older on the field.
  const kinds = ['rename', 'reset']
  for (let mix = 0; mix < 8; mix++) {
    const steps = [0, 1, 2].map((i) => [kinds[(mix >> i) & 1], (i % 2) + 1, 't' + i])
    const expected = (state) => {
      let titles = ['a', 'b']
      steps.forEach(([kind, row, title], i) => {
        if (state[i] === 'no') return
        titles = kind === 'reset' ? [title, title] : titles.map((t, k) => (k === row - 1 ? title : t))
      })
      return titles.join()
    }
    for (const order of permutations([0, 1, 2]))
      for (let bits = 0; bits < 8; bits++)
        await check(
          steps,
          order,
          [0, 1, 2].map((i) => !!(bits & (1 << i))),
          expected
        )
  }
})

test('a local edit still replaces outstanding and waiting changes', async () => {
  const replies = []
  const app = compile(source.replace('  view {', '  action clear() { edit { items = [] } }\n  view {'))
  const m = mount(app, { actions: { 'api.rename': () => new Promise((done) => replies.push(done)) } })
  m.dispatch('rename', 1, 'x')
  m.dispatch('rename', 1, 'y')
  await settle()
  replies[1]({ ok: true, value: 'y' })
  await settle()
  // The newer change is confirmed, so hot reload keeps it without the older one.
  assert.deepEqual(
    m.getConfirmedState().items.map((x) => x.title),
    ['y', 'b']
  )
  await m.dispatch('clear')
  replies[0]({ ok: true, value: 'x' })
  await settle()
  assert.deepEqual(m.getSnapshot().state.items, [])
  m.dispose()
})
