import { bindActions } from './app/frame/Frame.server.mjs'
import assert from 'node:assert/strict'
let calls = 0
const execute = bindActions({
  authorize: ({ args }, ctx) => args.id === 2 && ctx.canEdit,
  actions: {
    'catalog.rename': ({ title }, { reject }) => {
      if (!title.trim()) reject('Enter a title.')
      calls++
      return title.trim()
    }
  }
})
const invoke = (payload, canEdit = true) => execute('catalog.rename', payload, { canEdit })
const input = { id: 2, title: '  Drift  ' }
assert.equal((await invoke({ ...input, extra: 1 })).ok, false)
assert.equal((await invoke({ ...input, id: '2' })).ok, false)
assert.equal((await invoke({ ...input, id: 3 })).ok, false)
assert.equal((await invoke(input, false)).ok, false)
assert.deepEqual(await invoke({ ...input, title: ' ' }), { ok: false, error: 'Enter a title.' })
assert.equal(calls, 0)
assert.deepEqual(await invoke(input), { ok: true, value: 'Drift' })
assert.equal(calls, 1)
console.log('Action input, permission, rejection and result checks passed.')
