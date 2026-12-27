import test from 'node:test'
import assert from 'node:assert/strict'
import { compile, mount } from '../src/index.mjs'
import { maxList } from '../src/values.mjs'

const ir = compile(`record Order { id: Int, drug: String, qty: Int }
component Orders(items: List<Order>) {
    state page = 1
    state query = ""
    let found = if query == "" { items } else { items.filter(o => contains(lower(o.drug), lower(query))) }
    let shown = found.sortBy(o => o.qty)
    view {
        for o in shown.pageOf(page, 25) key o.id { Text(o.drug) }
        Pager("Orders", bind page, pages: shown.pageCount(25))
    }
}`)
const orders = (n) =>
  Array.from({ length: n }, (_, i) => ({ id: i, drug: 'Drug ' + i, qty: (i * 7) % 1000 }))

test('a list holds 50,000 items, and one more is refused where it arrives', () => {
  assert.equal(maxList, 50000)
  const m = mount(ir, { props: { items: orders(maxList) } })
  const view = m.getSnapshot().view
  assert.equal(view.length, 26)
  assert.equal(view.at(-1).args.pages, 2000)
  m.bind(['page'], 2000)
  assert.equal(m.getSnapshot().view.length, 26)
  m.dispose()
  assert.throws(
    () => mount(ir, { props: { items: orders(maxList + 1) } }),
    /at most 50000 items, found 50001/
  )
})

test('the work budget still refuses a long update and keeps the state', () => {
  const m = mount(ir, { props: { items: orders(maxList) } })
  const before = m.getSnapshot()
  assert.throws(() => m.bind(['query'], 'drug 4'), /Work limit/)
  assert.equal(m.getSnapshot(), before)
  // The program goes on working after the refusal.
  m.bind(['page'], 3)
  assert.equal(m.getSnapshot().view.at(-1).args.value.value, 3)
  m.dispose()
  // The same search fits on a shorter list.
  const small = mount(ir, { props: { items: orders(10000) } })
  small.bind(['query'], 'drug 4')
  assert.equal(small.getSnapshot().view.at(-1).args.pages, 45)
  small.dispose()
})
