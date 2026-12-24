// Observe the real Relay controller outside the browser timer. The compiler
// and the mounted application always come from the same SDK.
import { strict as assert } from 'node:assert'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
process.chdir(fileURLToPath(new URL('../', import.meta.url)))
const sdk = resolve(process.env.FRAME_SDK || '../frame')
const { openProject } = await import(pathToFileURL(resolve(sdk, 'src/project-node.mjs')))
const { mount } = await import(pathToFileURL(resolve(sdk, 'src/index.mjs')))
const ir = openProject('Relay.frame').compile()
const issues = Array.from({ length: 1000 }, (_, i) => ({
  id: i + 101,
  title: 'Check the form ' + i,
  notes: 'Draft ' + i,
  priority: (i % 3) + 1,
  owner: i % 5,
  status: (i % 4) + 1,
  project: (i % 4) + 1
}))
const props = { initial: { revision: 7, issues } }
const app = mount(ir, { props, profile: true })
const full = mount(ir, { props, incremental: false })
const counts = []
function inspect(name) {
  const snap = app.getSnapshot()
  assert.deepEqual(snap.derived, full.getSnapshot().derived)
  const ops = snap.collections.filter((c) => c.field === 'rows' || c.field === 'matching')
  const entry = { change: name, rows: snap.derived.rows.length }
  for (const op of ops) {
    entry[op.operation] = op.evaluated
    entry[op.operation + ' reused'] = op.reused
  }
  counts.push(entry)
  return entry
}
async function dispatch(name, action, value) {
  for (const view of [app, full]) await view.dispatch(action, structuredClone(value))
  return inspect(name)
}
try {
  inspect('First render')
  const filters = { project: 0, owner: -1, status: 0, query: '', order: { tag: 'Priority', values: [] } }
  const order = await dispatch('Priority order', 'filterBy', filters)
  assert.equal(order.filter, undefined)
  assert.equal(order.sortBy, 1000)
  const changed = issues.map((x, i) => (i === 649 ? { ...x, priority: 1 } : x))
  const empty = { id: 0, title: '', notes: '', project: 1, owner: 0, status: 1, priority: 2 }
  const data = { board: { revision: 8, issues: changed }, original: empty, draft: empty }
  const one = await dispatch('One priority', 'reload', data)
  assert.deepEqual(
    [one.filter, one.sortBy, one['filter reused'], one['sortBy reused']],
    [1, 1, 999, 999]
  )
  const copy = await dispatch('Identical copy', 'reload', {
    ...data,
    board: { ...data.board, revision: 9 }
  })
  assert.equal(copy.filter ?? 0, 0)
  assert.equal(copy.sortBy ?? 0, 0)
  const opened = await dispatch('Open issue', 'open', changed[451])
  assert.equal(opened.filter, undefined)
  const result = await dispatch('Search for ID', 'filterBy', { ...filters, query: '  fr-1001  ' })
  assert.equal(result.rows, 1)
  assert.equal(result.filter, 1000)
  assert.equal(result.sortBy, 0)
  const equivalent = await dispatch('Same query', 'filterBy', { ...filters, query: 'FR-1001' })
  assert.equal(equivalent.filter, undefined)
  assert.equal(equivalent.sortBy, undefined)
  const reset = await dispatch('Clear search', 'filterBy', filters)
  assert.equal(reset.rows, 1000)
  assert.equal(reset.filter, 0)
  assert.equal(reset.sortBy, 0)
  console.table(counts)
} finally {
  app.dispose()
  full.dispose()
}
