import test from 'node:test'
import assert from 'node:assert/strict'
import { compile, createDebugSession, mount, querySource } from '../src/index.mjs'

const ir = compile(`source api.search(query: String) -> List<String>
component Search(){
  state term="ember"
  resource results=api.search(term).latest()
  view{TextField("Search",bind term)}
}`)
function options(client, read, scope = 'studio') {
  const sources = { 'api.search': querySource(client, read, { scope, staleTime: 30000 }) }
  return {
    sources,
    resourceClock: {
      setTimeout(fn) {
        queueMicrotask(fn)
      },
      clearTimeout() {}
    }
  }
}
const turn = () => new Promise((resolve) => setImmediate(resolve))
const result = (m) => m.getSnapshot().resources.results.value

test('query adapter keys reads by scope, source and arguments, and respects an explicit refresh', async () => {
  const calls = []
  const client = {
    query(opts) {
      calls.push(opts)
      return opts.queryFn({ signal: new AbortController().signal })
    }
  }
  const m = mount(
    ir,
    options(client, ({ query }) => [query])
  )
  await turn()
  assert.deepEqual(result(m).values[0], ['ember'])
  assert.deepEqual(calls[0].queryKey, ['frame', 'studio', 'api.search', { query: 'ember' }])
  assert.equal(calls[0].staleTime, 30000)
  assert.equal(calls[0].retry, false)
  m.retry('results')
  await turn()
  assert.equal(calls[1].staleTime, 0)
  m.bind('term', 'ocean')
  await turn()
  assert.deepEqual(calls[2].queryKey[3], { query: 'ocean' })
  assert.deepEqual(result(m).values[0], ['ocean'])
  m.dispose()
})
test('a shared read outlives one consumer and seeking never asks the client to fetch', async () => {
  const group = new AbortController()
  let release,
    reads = 0,
    hit = 0,
    flight
  const client = {
    fetchQuery(opts) {
      hit++
      return (flight ??= opts.queryFn({ signal: group.signal }))
    }
  }
  const opts = options(client, (args, { signal }) => {
    assert.equal(signal, group.signal)
    reads++
    return new Promise((r) => {
      release = r
    })
  })
  const one = mount(ir, opts),
    d = createDebugSession({}, ir, opts)
  await turn()
  assert.equal(reads, 1)
  one.dispose()
  assert.equal(group.signal.aborted, false)
  release(['Copper light'])
  await turn()
  assert.equal(result(d.session.m).tag, 'Ready')
  const end = d.history.steps.at(-1).id
  d.seek(0)
  assert.equal(d.session.m.getSnapshot().resources.results.paused, true)
  d.seek(end)
  await turn()
  assert.deepEqual(result(d.session.m).values[0], ['Copper light'])
  assert.equal(hit, 2)
  d.dispose()
})
test('query replies must pass type checks both before insertion and when returned by a host cache', async () => {
  let inserted = 0
  const client = {
    async query(opts) {
      const v = await opts.queryFn({ signal: new AbortController().signal })
      inserted++
      return v
    }
  }
  for (const c of [client, { query: () => [false] }]) {
    const m = mount(
      ir,
      options(c, () => [42])
    )
    await turn()
    assert.equal(result(m).tag, 'Failed')
    assert.match(result(m).values[0], /invalid data/)
    m.dispose()
  }
  assert.equal(inserted, 0)
  assert.throws(() => querySource(client, () => [], {}), /scope/)
  assert.throws(() => querySource(client, () => [], { scope: 'test', staleTime: -1 }), /staleTime/)
})
