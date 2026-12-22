import test from 'node:test'
import assert from 'node:assert/strict'
import { compile, createResourceCache, mount } from '../src/index.mjs'
import { resourceSnapshot } from '../src/resources.mjs'

const policies = '.cacheFor(1min).staleAfter(30s).refreshOnFocus()'
const src = `record Item { title:String, ink:Color }
source api.search(query:String)->List<Item>
component App() {
  state q=" Ember "
  resource hits=api.search(q.trim().lower()).debounce(100ms)${policies}.latest()
  view{
    match hits {
      Loading => Spinner()
      Failed(reason) => ErrorText(reason)
      Ready(items) => { for item in items key item.title { Text(item.title) } }
    }
  }
}`
const shared = compile(src)
const unshared = compile(src.replace(policies, ''))
const decl = (ir) => ir.components[0].fields[1]
const hits = (m) => m.getSnapshot().resources.hits
const title = (m) => m.getSnapshot().view[0].args.text
const row = (title) => ({ title, ink: '#AAbbCC' })
const seed = (ir = shared, name = 'Solar flare') => ({
  source: 'api.search',
  contract: decl(ir).contract,
  args: { query: 'ember' },
  value: { tag: 'Ready', values: [[row(name)]] }
})
const flush = () => new Promise((resolve) => setImmediate(resolve))
function fixture() {
  let now = 0
  const timers = new Map(),
    reads = [],
    events = []
  const resourceCache = createResourceCache({ now: () => now })
  const read = (args, ctx) =>
    new Promise((resolve, reject) => reads.push({ ...ctx, args, resolve, reject }))
  const options = {
    sources: { 'api.search': read },
    resourceCache,
    resourceClock: {
      setTimeout(fn, ms) {
        timers.set(fn, now + ms)
        return fn
      },
      clearTimeout(fn) {
        timers.delete(fn)
      }
    },
    onResource: (event) => events.push(event)
  }
  function tick(ms = 0) {
    now += ms
    for (const [fn, t] of [...timers]) if (t <= now && timers.delete(fn)) fn()
  }
  return { options, reads, events, timers, resourceCache, tick }
}

test('a server read round trips via JSON into the first render without another read', async () => {
  const server = fixture()
  const first = mount(unshared, server.options)
  assert.equal(resourceSnapshot(decl(unshared), hits(first)), null)
  server.tick(100)
  server.reads[0].resolve([row('Solar flare')])
  await flush()
  const wire = JSON.parse(JSON.stringify(resourceSnapshot(decl(unshared), hits(first))))
  first.dispose()
  assert.deepEqual(Object.keys(wire).sort(), ['args', 'contract', 'source', 'value'])
  assert.equal(wire.value.values[0][0].ink, '#aabbcc')
  assert.equal(typeof wire.contract, 'string')
  assert.equal(wire.contract, decl(shared).contract)
  const client = fixture()
  const m = mount(shared, { ...client.options, initialResources: [wire], deferResources: true })
  assert.equal(title(m), 'Solar flare')
  assert.ok(Object.isFrozen(hits(m).value.values[0][0]))
  wire.value.values[0][0].title = 'changed in transit'
  assert.equal(hits(m).value.values[0][0].title, 'Solar flare')
  assert.equal(client.resourceCache.size, 0)
  assert.deepEqual(client.events, [])
  client.tick(60000)
  m.activate()
  m.activate()
  client.tick(100)
  assert.equal(client.resourceCache.size, 1)
  assert.equal(client.reads.length, 0)
  m.bind('q', 'Ember')
  assert.deepEqual(
    client.events.map((e) => e.phase),
    ['hydrated']
  )
  m.dispose()
})

test('hydration is a one-time input, never a permanent cache for an unshared read', async () => {
  const h = fixture()
  const m = mount(unshared, { ...h.options, initialResources: [seed(unshared)] })
  assert.equal(title(m), 'Solar flare')
  h.tick(1000)
  assert.equal(h.reads.length, 0)
  assert.equal(h.resourceCache.size, 0)
  m.bind('q', 'iris')
  h.tick(99)
  assert.equal(h.reads.length, 0)
  h.tick(1)
  assert.deepEqual(h.reads[0].args, { query: 'iris' })
  h.reads[0].resolve([row('Lunar bloom')])
  await flush()
  assert.equal(title(m), 'Lunar bloom')
  m.bind('q', 'ember')
  assert.equal(hits(m).value.tag, 'Loading')
  h.tick(100)
  assert.equal(h.reads.length, 2)
  m.dispose()
})

test('wrong source, changed record contract, mismatched arguments and invalid replies miss safely', () => {
  const good = seed()
  const changed = seed(compile(src.replace('ink:Color', 'ink:String')))
  assert.notEqual(changed.contract, good.contract)
  const misses = [
    null,
    {},
    changed,
    { ...good, source: 'other.search' },
    { ...good, args: {} },
    { ...good, args: { query: 'iris' } },
    { ...good, args: { query: 'ember', other: 1 } },
    { ...good, value: null },
    { ...good, value: { tag: 'Loading', values: [] } },
    { ...good, value: { tag: 'Failed', values: [{}] } },
    { ...good, value: { tag: 'Ready', values: [[row('Hello')], false] } },
    { ...good, value: { tag: 'Ready', values: [[{ title: 'Unsafe', ink: 'invalid' }]] } }
  ]
  for (const bad of misses) {
    const h = fixture()
    const m = mount(shared, { ...h.options, initialResources: [bad] })
    assert.equal(hits(m).value.tag, 'Loading', JSON.stringify(bad))
    assert.equal(h.resourceCache.size, 0)
    h.tick(100)
    assert.equal(h.reads.length, 1)
    m.dispose()
  }
})

test('full argument matching distinguishes lists from records and ignores object property order', () => {
  const ir = compile(`source api.names(tags:List<String>,page:Int)->String
    component Example(){resource names=api.names(["a"],1).latest() view{}}`)
  const entry = {
    source: 'api.names',
    contract: ir.components[0].fields[0].contract,
    args: { page: 1, tags: ['a'] },
    value: { tag: 'Ready', values: ['ok'] }
  }
  const impostor = {
    ...entry,
    args: { page: 1, tags: { 0: 'a' } },
    value: { tag: 'Ready', values: ['wrong'] }
  }
  const m = mount(ir, { initialResources: [impostor, entry] })
  assert.deepEqual(m.getSnapshot().derived.names.values, ['ok'])
  m.dispose()
})

test('provider failures export no internal messages, remain settled, and retry bypasses debounce', async () => {
  const h = fixture()
  const m = mount(shared, h.options)
  h.tick(100)
  h.reads[0].reject(Error('private host detail'))
  await flush()
  const wire = resourceSnapshot(decl(shared), hits(m))
  assert.ok(!JSON.stringify(wire).includes('private host detail'))
  m.dispose()
  const client = fixture()
  const c = mount(shared, { ...client.options, initialResources: [wire] })
  assert.equal(title(c), 'Request failed')
  assert.equal(client.timers.size, 0)
  assert.equal(client.resourceCache.size, 0)
  c.retry('hits')
  client.tick()
  assert.equal(client.reads[0].refresh, true)
  client.reads[0].resolve([row('Copper light')])
  await flush()
  assert.equal(title(c), 'Copper light')
  c.dispose()
})

test('activation starts local freshness, subsequent peers share reads and focus refreshes stale results', async () => {
  const h = fixture()
  const a = mount(shared, { ...h.options, initialResources: [seed()], deferResources: true })
  h.tick(120000)
  a.activate()
  const b = mount(shared, h.options)
  assert.equal(title(b), 'Solar flare')
  assert.equal(h.timers.size, 0)
  const other = mount(shared, { ...h.options, sources: { 'api.search': () => [] } })
  assert.equal(hits(other).value.tag, 'Loading')
  other.dispose()
  h.tick(29999)
  a.focus()
  assert.equal(h.timers.size, 0)
  h.tick(1)
  a.focus()
  b.focus()
  assert.equal(hits(a).refreshing, true)
  assert.equal(title(a), 'Solar flare')
  h.tick()
  assert.equal(h.reads.length, 1)
  h.reads[0].resolve([row('Copper light')])
  await flush()
  assert.equal(title(a), 'Copper light')
  assert.equal(title(b), 'Copper light')
  a.retry('hits')
  h.tick()
  h.reads[1].resolve([row('Solar flare')])
  await flush()
  assert.equal(title(b), 'Solar flare')
  a.dispose()
  b.dispose()
  h.tick(60000)
  assert.equal(h.resourceCache.size, 0)
})

test('hydration preserves in-flight work and reconciles a newer client result only after commit', async () => {
  const h = fixture()
  const original = mount(shared, h.options)
  h.tick(100)
  const during = mount(shared, { ...h.options, initialResources: [seed()] })
  assert.equal(title(during), 'Solar flare')
  assert.equal(h.resourceCache.size, 0)
  assert.equal(h.reads[0].signal.aborted, false)
  h.reads[0].resolve([row('Copper light')])
  await flush()
  assert.equal(title(during), 'Copper light')
  const after = mount(shared, { ...h.options, initialResources: [seed()], deferResources: true })
  assert.equal(title(after), 'Solar flare')
  after.activate()
  await flush()
  assert.equal(title(after), 'Copper light')
  const subscriber = mount(shared, h.options)
  assert.equal(title(subscriber), 'Copper light')
  assert.equal(h.reads.length, 1)
  for (const m of [original, during, after, subscriber]) m.dispose()
})

test('time-travel checkpoints win over hydration and never prime the client cache', () => {
  const h = fixture()
  const opts = { ...h.options, initialResources: [seed()], restoreResources: true }
  const empty = mount(shared, opts)
  assert.equal(hits(empty).value.tag, 'Loading')
  assert.equal(hits(empty).paused, true)
  const saved = seed(shared, 'Recorded')
  const restored = mount(shared, { ...opts, previous: { resources: { hits: saved } } })
  assert.equal(title(restored), 'Recorded')
  h.tick(40000)
  restored.focus()
  assert.equal(h.timers.size, 0)
  assert.deepEqual(h.events, [])
  assert.equal(h.resourceCache.size, 0)
  empty.dispose()
  restored.dispose()
})

test('an answer arriving during hydration beats both a retained value and the incoming HTML', async () => {
  const h = fixture()
  const a = mount(shared, h.options)
  h.tick(100)
  h.reads[0].resolve([row('Retained')])
  await flush()
  a.retry('hits')
  h.tick()
  h.reads[1].resolve([row('Latest')])
  const b = mount(shared, { ...h.options, initialResources: [seed()] })
  assert.equal(title(b), 'Solar flare')
  await flush()
  assert.equal(title(a), 'Latest')
  assert.equal(title(b), 'Latest')
  assert.equal(h.reads.length, 2)
  a.dispose()
  b.dispose()
})
