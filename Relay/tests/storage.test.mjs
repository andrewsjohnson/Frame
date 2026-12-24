import { test } from 'node:test'
import assert from 'node:assert/strict'
import { transform } from 'esbuild'
import { readFileSync } from 'node:fs'
const source = readFileSync(new URL('../data.ts', import.meta.url), 'utf8')
const { code } = await transform(source, { loader: 'ts', format: 'esm' })
const { seed, repository, validate, reconcile, bulkChanges } = await import(
  'data:text/javascript;base64,' + Buffer.from(code).toString('base64')
)

function fixture() {
  let value = null
  const store = repository(() => ({
    getItem: () => value,
    setItem: (_, v) => {
      value = v
    }
  }))
  const commit = (expected, issues, signal = new AbortController().signal, action = 'save') =>
    store.commit({ expected, issues }, { signal, action })
  return {
    read: store.read,
    commit,
    set: (v) => {
      value = v
    }
  }
}
test('A stale tab cannot replace a newer revision', async () => {
  const db = fixture()
  const updated = seed.issues.map((i) => ({ ...i, status: 4 }))
  assert.ok((await db.commit(0, updated)).ok)
  const stale = await db.commit(0, seed.issues)
  assert.equal(stale.failure.tag, 'Conflict')
  assert.deepEqual(db.read(), { revision: 1, issues: updated })
})
test('Reject entire batch if any issue is malformed', async () => {
  const db = fixture()
  const item = seed.issues[1]
  for (const changes of [
    { id: 118 },
    { owner: 8 },
    { project: 0 },
    { priority: -1 },
    { title: '  x ' },
    { notes: 'x'.repeat(4001) },
    { status: 5 }
  ]) {
    const rejected = await db.commit(0, [seed.issues[0], { ...item, ...changes }])
    assert.equal(rejected.failure.tag, 'Invalid')
    assert.equal(db.read(), seed)
  }
})
test('Corrupt storage and cancellation cannot silently overwrite data', async () => {
  const db = fixture()
  const controller = new AbortController()
  controller.abort()
  assert.equal((await db.commit(0, seed.issues, controller.signal)).failure.tag, 'Unavailable')
  assert.equal(db.read().revision, 0)
  db.set('{not json')
  assert.equal((await db.commit(0, seed.issues)).failure.tag, 'Unavailable')
  assert.throws(db.read)
})
test('A new draft gets the next free ID after a competing insert', () => {
  const original = { ...seed.issues[0], title: '' }
  const draft = { ...original, title: 'New pending issue' }
  const merged = reconcile(seed, original, draft, true)
  assert.equal(merged.original.id, 119)
  assert.deepEqual(merged.draft, { ...draft, id: 119 })
  assert.equal(validate([...merged.board.issues, merged.draft]), undefined)
})
test('Existing drafts can be explicitly kept or discarded', () => {
  const original = seed.issues[1]
  const draft = { ...original, title: 'changed locally' }
  const newer = { ...original, title: 'saved elsewhere' }
  const updated = { revision: 1, issues: [newer] }
  const keep = reconcile(updated, original, draft, true)
  assert.equal(keep.original, newer)
  assert.equal(keep.draft, draft)
  assert.equal(reconcile(updated, original, draft, false).draft, newer)
})

test('Bulk edits preserve hidden rows, break ties in selection order and scale to a full board', async () => {
  const issues = Array.from({ length: 1000 }, (_, n) => ({
    ...seed.issues[n % seed.issues.length],
    id: 101 + n
  }))
  const selected = [issues[7], issues[1], issues[550]]
  const patch = (item) => ({ ...item, status: 4 })
  const expected = selected.reduce(
    (result, item) => [...result.filter((i) => i.id !== item.id), patch(item)],
    issues
  )
  assert.deepEqual(bulkChanges(issues, selected, 'status', 4), expected)
  assert.deepEqual(bulkChanges(issues, issues, 'status', 4), issues.map(patch))
  const db = fixture()
  db.set(JSON.stringify({ revision: 1, issues }))
  const updated = bulkChanges(issues, issues, 'owner', 3)
  assert.ok((await db.commit(1, updated, undefined, 'bulk')).ok)
  assert.deepEqual(db.read().issues, updated)
  for (const bad of [updated.slice(1), [{ ...updated[0], id: 9999 }, ...updated.slice(1)]]) {
    const result = await db.commit(2, bad, undefined, 'bulk')
    assert.equal(result.failure.tag, 'Invalid')
    assert.equal(db.read().revision, 2)
  }
})
