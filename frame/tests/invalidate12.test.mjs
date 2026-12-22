import test from 'node:test'
import assert from 'node:assert/strict'
import { compile, mount, createResourceCache, createDebugSession } from '../src/index.mjs'
import { createResourceManager } from '../src/resources.mjs'

const delay = '.debounce(100ms)'
const policy = delay + '.cacheFor(1min).staleAfter(30s).latest()'
const program = (rule = policy, name = 'api.search') =>
  compile(`source ${name}(query:String)->String
  component Catalog(){
    state query="ocean"
    resource hits=${name}(query)${rule}
    view{match hits {Loading=>Spinner() Failed(reason)=>ErrorText(reason) Ready(title)=>Text(title)}}
  }`)
const shared = program(),
  local = program(delay + '.latest()')
const hit = (m) => m.getSnapshot().resources.hits
const title = (m) => hit(m).value.values[0]
const flush = () => new Promise((resolve) => setImmediate(resolve))
function fixture(t) {
  let now = 0
  const timers = new Map(),
    pending = [],
    events = []
  const cache = createResourceCache({ now: () => now })
  const clock = {
    setTimeout(fn, ms) {
      timers.set(fn, now + ms)
      return fn
    },
    clearTimeout(fn) {
      timers.delete(fn)
    }
  }
  function tick(ms = 0, limit = Infinity) {
    now += ms
    for (const [fn, due] of [...timers])
      if (due <= now && limit > 0 && timers.delete(fn)) {
        limit--
        fn()
      }
  }
  const provider = (args, ctx) =>
    new Promise((resolve, reject) => pending.push({ ...ctx, args, resolve, reject }))
  const options = {
    resourceClock: clock,
    resourceCache: cache,
    sources: { 'api.search': provider },
    onResource: (e) => events.push(e)
  }
  function reader(ir = shared, extra = {}) {
    const m = mount(ir, { ...options, ...extra })
    t.after(() => m.dispose())
    return m
  }
  async function settle(value, ms = 100) {
    tick(ms)
    pending.at(-1).resolve(value)
    await flush()
  }
  return { cache, provider, reader, options, pending, events, timers, tick, settle }
}

test('invalidation evicts all queries for one exact source and provider and only refreshes active readers', async (t) => {
  const h = fixture(t)
  const a = h.reader()
  await h.settle('Ocean')
  a.bind('query', 'ember')
  await h.settle('Ember')
  const b = h.reader(shared, { sources: { 'api.search': (...args) => h.provider(...args) } })
  await h.settle('Other account')
  const c = h.reader(program(policy, 'api.searchMore'), { sources: { 'api.searchMore': h.provider } })
  await h.settle('Different source')
  assert.equal(h.cache.size, 4)
  h.cache.invalidate('api.search', h.provider)
  assert.equal(h.cache.size, 2)
  assert.equal(h.timers.size, 1)
  assert.equal(title(a), 'Ember')
  assert.equal(hit(a).refreshing, true)
  assert.equal(hit(b).refreshing, false)
  assert.equal(hit(c).refreshing, false)
  await h.settle('Renamed', 0)
  assert.deepEqual(h.pending.at(-1).args, { query: 'ember' })
  assert.equal(h.pending.at(-1).refresh, true)
  assert.equal(title(a), 'Renamed')
  assert.equal(title(b), 'Other account')
  assert.equal(title(c), 'Different source')
  a.bind('query', 'ocean')
  assert.equal(hit(a).value.tag, 'Loading')
  await h.settle('Ocean after rename')
  h.cache.invalidate('api.search')
  assert.equal(h.cache.size, 1)
  h.tick()
  assert.equal(h.pending.length, 8)
  assert.equal(hit(c).refreshing, false)
})

test('a write originating in a component with no reads invalidates sibling readers through their shared cache', async (t) => {
  const h = fixture(t)
  const a = h.reader(),
    b = h.reader()
  await h.settle('Original')
  const writer = createResourceManager(
    h.options,
    Object.is,
    () => {},
    () => {}
  )
  t.after(() => writer.dispose())
  writer.invalidate('api.search')
  assert.equal(h.timers.size, 0)
  writer.activate()
  writer.invalidate('unknown')
  assert.equal(h.timers.size, 0)
  writer.invalidate('api.search')
  h.tick()
  assert.equal(h.pending.length, 2)
  assert.equal(h.events.filter((e) => e.phase === 'joined').length, 2)
  h.pending.at(-1).resolve('Confirmed')
  await flush()
  assert.equal(title(a), 'Confirmed')
  assert.equal(title(b), 'Confirmed')
  writer.dispose()
  writer.invalidate('api.search')
  assert.equal(h.timers.size, 0)
})

test('an invalidated flight cannot publish or refill retained values even if the provider ignores cancellation', async (t) => {
  const h = fixture(t)
  const a = h.reader(),
    b = h.reader()
  h.tick(100)
  const [stale] = h.pending
  h.cache.invalidate('api.search')
  assert.equal(stale.signal.aborted, true)
  h.tick()
  const fresh = h.pending.at(-1)
  assert.notEqual(stale, fresh)
  assert.equal(fresh.signal.aborted, false)
  fresh.resolve('New')
  await flush()
  const snapshot = a.getSnapshot()
  stale.resolve('Old')
  await flush()
  assert.equal(a.getSnapshot(), snapshot)
  assert.equal(title(b), 'New')
  assert.equal(title(h.reader()), 'New')
  assert.equal(h.cache.size, 1)
  assert.equal(h.timers.size, 0)
})

test('coalesces even a fast answer that lands between two immediate refresh timers', async (t) => {
  const h = fixture(t)
  const a = h.reader(),
    b = h.reader()
  await h.settle('Original')
  h.cache.invalidate('api.search')
  h.tick(0, 1)
  h.pending.at(-1).resolve('Renamed')
  await flush()
  assert.equal(title(a), 'Renamed')
  h.tick()
  await flush()
  assert.equal(title(b), 'Renamed')
  assert.equal(h.pending.length, 2)
  assert.equal(h.timers.size, 0)
})

test('a repeated invalidation replaces a debounced read and an in-flight refresh', async (t) => {
  const h = fixture(t)
  const m = h.reader()
  h.cache.invalidate('api.search')
  h.cache.invalidate('api.search')
  assert.equal(h.timers.size, 1)
  h.tick()
  assert.equal(h.pending.length, 1)
  h.cache.invalidate('api.search')
  assert.equal(h.pending[0].signal.aborted, true)
  await h.settle('Confirmed', 0)
  h.pending[0].reject(Error('too late'))
  await flush()
  h.tick(1000)
  assert.equal(h.pending.length, 2)
  assert.equal(title(m), 'Confirmed')
  assert.equal(hit(m).refreshError, null)
})

for (const [kind, ir] of [
  ['shared', shared],
  ['unshared', local]
]) {
  test(kind + ' revalidation failures keep visible data and allow an explicit retry', async (t) => {
    const h = fixture(t)
    const m = h.reader(ir)
    await h.settle('Last good')
    h.cache.invalidate('api.search', h.provider)
    assert.equal(title(m), 'Last good')
    assert.equal(hit(m).refreshing, true)
    h.tick()
    h.pending.at(-1).reject(Error('offline'))
    await flush()
    assert.equal(hit(m).value.tag, 'Ready')
    assert.equal(title(m), 'Last good')
    assert.equal(hit(m).refreshing, false)
    assert.equal(hit(m).refreshError, 'offline')
    assert.equal(h.cache.size, 0)
    m.retry('hits')
    await h.settle('Latest', 0)
    assert.equal(hit(m).refreshError, null)
    assert.equal(title(m), 'Latest')
  })
}

test('unshared reads stay independent and disposed readers do not receive invalidations', async (t) => {
  const h = fixture(t)
  const a = h.reader(local),
    b = h.reader(local)
  h.tick(100)
  h.cache.invalidate('api.search')
  assert.ok(h.pending.every((e) => e.signal.aborted))
  h.tick()
  assert.equal(h.pending.length, 4)
  h.pending[2].resolve('A')
  h.pending[3].resolve('B')
  await flush()
  assert.equal(title(a), 'A')
  assert.equal(title(b), 'B')
  assert.equal(h.cache.size, 0)
  a.dispose()
  b.dispose()
  h.cache.invalidate('api.search')
  assert.equal(h.timers.size, 0)
})

test('a deferred render cannot install an invalidated hit or seed before it commits', async (t) => {
  const h = fixture(t)
  const old = h.reader()
  await h.settle('Cached')
  old.dispose()
  const seed = {
    source: 'api.search',
    args: { query: 'ocean' },
    contract: shared.components[0].fields[1].contract,
    value: { tag: 'Ready', values: ['Server'] }
  }
  const pending = h.reader(shared, { deferResources: true })
  const fromServer = h.reader(shared, { deferResources: true, initialResources: [seed] })
  h.cache.invalidate('api.search')
  assert.equal(h.timers.size, 0)
  assert.equal(title(pending), 'Cached')
  assert.equal(title(fromServer), 'Server')
  pending.activate()
  fromServer.activate()
  assert.equal(h.cache.size, 0)
  assert.ok(hit(pending).refreshing && hit(fromServer).refreshing)
  await h.settle('New', 0)
  assert.equal(h.pending.length, 2)
  assert.equal(title(pending), 'New')
  assert.equal(title(fromServer), 'New')
  assert.equal(h.cache.size, 1)
})

test('historical ready and paused states ignore invalidation until a live retry', async (t) => {
  const h = fixture(t)
  const debug = createDebugSession({}, shared, h.options)
  t.after(() => debug.dispose())
  await h.settle('Past')
  const ready = debug.history.steps.at(-1).id
  debug.seek(0)
  h.cache.invalidate('api.search')
  h.tick(500)
  assert.equal(hit(debug.session.m).paused, true)
  debug.seek(ready)
  h.cache.invalidate('api.search')
  h.tick(500)
  assert.equal(h.pending.length, 1)
  assert.equal(title(debug.session.m), 'Past')
  debug.session.m.retry('hits')
  await h.settle('Now', 0)
  h.cache.invalidate('api.search')
  await h.settle('Newer', 0)
  assert.equal(h.pending.length, 3)
  assert.equal(title(debug.session.m), 'Newer')
})

test('invalid selectors fail before any data or timers change', async (t) => {
  const h = fixture(t)
  const m = h.reader()
  await h.settle('Saved')
  for (const bad of [null, 12, '', {}]) assert.throws(() => h.cache.invalidate(bad), TypeError)
  for (const bad of [null, 12, '', {}])
    assert.throws(() => h.cache.invalidate('api.search', bad), TypeError)
  h.cache.invalidate('api.search', () => null)
  assert.equal(h.cache.size, 1)
  assert.equal(h.timers.size, 0)
  assert.equal(title(m), 'Saved')
})

test('a new write after rewind refreshes settled siblings only in its branch and never resumes paused loading', async (t) => {
  const h = fixture(t)
  const ir = compile(`source api.search(query:String)->String
    server action catalog.rename(title:String)->String invalidates api.search
    client component Editor(){action save(){try await catalog.rename("Edited")} view{}}
    component App(){
      state query="ocean"
      resource hits=api.search(query)${policy}
      view{Editor}
    }`)
  let writes = 0
  const options = {
    ...h.options,
    actions: {
      'catalog.rename': ({ title }) => {
        writes++
        return { ok: true, value: title }
      }
    }
  }
  const a = createDebugSession({}, ir, options),
    b = createDebugSession({}, ir, options)
  for (const d of [a, b]) t.after(() => d.dispose())
  await h.settle('Original')
  for (const d of [a, b]) {
    const ready = d.history.steps.at(-1).id
    d.session.m.bind('query', 'elsewhere')
    d.seek(ready)
    assert.equal(title(d.session.m), 'Original')
  }
  assert.equal(writes, 0)
  assert.equal(h.timers.size, 0)
  const save = () => [...a.session.active.values()][1].dispatch('save')
  assert.equal(await save(), true)
  assert.equal(writes, 1)
  assert.equal(h.timers.size, 1)
  assert.equal(hit(a.session.m).refreshing, true)
  assert.equal(hit(b.session.m).refreshing, false)
  await h.settle('Edited', 0)
  assert.equal(title(a.session.m), 'Edited')
  assert.equal(title(b.session.m), 'Original')
  a.seek(0)
  assert.equal(hit(a.session.m).paused, true)
  assert.equal(await save(), true)
  assert.equal(writes, 2)
  h.tick(500)
  assert.equal(h.pending.length, 2)
  assert.equal(hit(a.session.m).paused, true)
})

test('a sleeping sibling adopts the newest answer even if the first refresh fails before another retry', async (t) => {
  const h = fixture(t)
  const a = h.reader()
  await h.settle('Original')
  const sleepy = fixture(t)
  const b = h.reader(shared, { resourceClock: sleepy.options.resourceClock })
  h.cache.invalidate('api.search')
  h.tick()
  h.pending.at(-1).reject(Error('offline'))
  await flush()
  assert.equal(hit(a).refreshError, 'offline')
  a.retry('hits')
  await h.settle('Newer', 0)
  assert.equal(title(a), 'Newer')
  assert.equal(title(b), 'Newer')
  sleepy.tick()
  await flush()
  assert.equal(title(b), 'Newer')
  assert.equal(hit(b).refreshError, null)
  assert.equal(h.pending.length, 3)
})
