// Isolate evaluator work on the two flagged interactions. No React, browser
// or clock. Run all edits against a second mount with collection reuse off.
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { openProject } from '../../frame/src/project-node.mjs'
import { mount } from '../../frame/src/index.mjs'

const ir = openProject(fileURLToPath(new URL('../../Relay/Relay.frame', import.meta.url))).compile()
const initial = {
  revision: 7,
  issues: Array.from({ length: 1000 }, (_, i) => ({
    id: 101 + ((i * 127) % 1000),
    title: 'Offline checks ' + i,
    notes: 'Example ' + i,
    priority: (i % 3) + 1,
    owner: i % 5,
    status: 1 + (Math.floor(i / 5) % 4),
    project: (i % 4) + 1
  }))
}
const actions = {
  'board.commit': async ({ expected, issues }) => ({
    ok: true,
    value: { revision: expected + 1, issues: structuredClone(issues) }
  })
}
const traces = []
const app = mount(ir, { props: { initial }, actions, onProfile: (event) => traces.push(event) })
const ref = mount(ir, { props: { initial }, actions, incremental: false })
const compare = async (name, value) => {
  traces.length = 0
  for (const a of [app, ref]) await a.dispatch(name, structuredClone(value))
  const snapshot = app.getSnapshot()
  assert.deepEqual(snapshot.state, ref.getSnapshot().state)
  assert.deepEqual(snapshot.derived, ref.getSnapshot().derived)
  return snapshot.derived.rows
}
function report(phase, t) {
  const list = t.collections.map((c) => c.operation + ' ' + c.evaluated + '/' + c.input).join(', ')
  console.log(phase, t.recomputed.join(', '), '·', list || 'no list callbacks')
}
try {
  const filters = { project: 0, owner: -1, status: 0, query: '', order: { tag: 'Priority', values: [] } }
  await compare('filterBy', filters)
  const selected = await compare('filterBy', { ...filters, query: 'fr-10' })
  assert.equal(selected.length, 109)
  const restored = await compare('filterBy', filters)
  assert.equal(restored.length, 1000)
  assert.equal(traces.length, 1)
  report('Clear search', traces[0])
  assert.deepEqual(
    traces[0].collections.map((c) => c.evaluated),
    [0, 0]
  )
  let pending
  const unsubscribe = app.subscribe(() => {
    if (app.getSnapshot().status.bulk.pending) pending = app.getSnapshot().state.boardState
  })
  const assigned = await compare(
    'bulk',
    restored.map((i) => ({ ...i, owner: 3 }))
  )
  unsubscribe()
  assert.equal(app.getSnapshot().state.boardState.issues, pending.issues)
  assert.ok(assigned.every((i) => i.owner === 3))
  assert.equal(app.getSnapshot().state.boardState.revision, 8)
  assert.equal(traces.length, 2)
  report('Submit bulk', traces[0])
  report('Confirm bulk', traces[1])
  assert.equal(traces[1].collections.length, 0)
} finally {
  app.dispose()
  ref.dispose()
}
