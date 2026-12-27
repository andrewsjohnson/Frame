import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  compile,
  mount,
  createResourceCache,
  createDebugSession,
  createLivePreview,
  findPresets
} from '../src/index.mjs'
const policies = '.debounce(100ms).cacheFor(5min).staleAfter(30s).refreshOnFocus().latest()'
const source = (p = policies) => `source api.search(query:String)->List<String>
component A(){
  state q=" Ember "
  resource hits=api.search(q.trim().lower())${p}
  view{ TextField("Search",bind q) }
}`
const ir = compile(source())
const result = (m) => m.getSnapshot().resources.hits
const value = (m) => result(m).value.values[0]
const flush = () => new Promise((r) => setImmediate(r))
function fixture(limit = 128) {
  const timers = new Map(),
    events = [],
    pending = [],
    focusTarget = new EventTarget()
  let now = 0
  const resourceCache = createResourceCache({ now: () => now, limit })
  function tick(ms = 0) {
    now += ms
    for (const [f, t] of [...timers]) if (t <= now && timers.delete(f)) f()
  }
  const options = {
    resourceClock: {
      setTimeout(f, ms) {
        timers.set(f, now + ms)
        return f
      },
      clearTimeout(f) {
        timers.delete(f)
      }
    },
    resourceCache,
    focusTarget,
    onResource: (e) => events.push(e),
    sources: {
      'api.search': (args, ctx) =>
        new Promise((resolve, reject) => pending.push({ args, ...ctx, resolve, reject }))
    }
  }
  return {
    tick,
    options,
    pending,
    events,
    timers,
    focus: () => focusTarget.dispatchEvent(new Event('focus'))
  }
}
test('policy durations, defaults, units and repeated or conflicting modifiers', () => {
  const field = (p) => compile(source(p)).components[0].fields[1]
  const d = field(policies)
  assert.equal(d.debounce, 100)
  assert.equal(d.staleAfter, 30000)
  assert.equal(d.cacheFor, 300000)
  assert.equal(d.refreshOnFocus, true)
  assert.equal(field('.cacheFor(1h)').staleAfter, 0)
  assert.equal(field('.staleAfter(1min)').cacheFor, 60000)
  assert.equal(field('.latest()').shared, undefined)
  assert.equal(ir.version, 6)
  for (const p of [
    '.cacheFor(2)',
    '.cacheFor(597h)',
    '.staleAfter(3s).cacheFor(1s)',
    '.debounce(597h)',
    '.latest().latest()',
    '.cacheFor(1s).cacheFor(1s)',
    '.refreshOnFocus(true)',
    '.retry()'
  ])
    assert.throws(() => field(p), { code: 'E0701' }, p)
})
test('two components in one preview share a flight by default while another tree is isolated', async () => {
  const program = compile(readFileSync(new URL('../examples/Chains.frame', import.meta.url), 'utf8'))
  const h = fixture()
  const { resourceCache, ...opt } = h.options
  const live = createLivePreview({}, program, opt),
    other = createLivePreview({}, program, opt)
  h.tick(250)
  assert.equal(h.pending.length, 2)
  assert.equal(h.events.filter((e) => e.phase === 'joined').length, 2)
  other.dispose()
  assert.equal(h.pending[1].signal.aborted, true)
  const [root, child] = live.active.values()
  child.dispose()
  assert.equal(h.pending[0].signal.aborted, false)
  h.pending[0].resolve(findPresets({ query: 'ember' }))
  await flush()
  assert.equal(root.getSnapshot().derived.results.values[0].length, 2)
  live.dispose()
})
test('an abandoned late answer cannot fill the cache or win an A → B → A race', async () => {
  const h = fixture(),
    a = mount(ir, h.options),
    b = mount(ir, h.options)
  h.tick(100)
  const [old] = h.pending
  a.bind('q', 'Ocean')
  assert.ok(!old.signal.aborted)
  b.dispose()
  assert.ok(old.signal.aborted)
  a.bind('q', 'ember')
  h.tick(100)
  assert.equal(h.pending.length, 2)
  h.pending[1].resolve(['new'])
  await flush()
  old.resolve(['old'])
  await flush()
  const c = mount(ir, h.options)
  assert.deepEqual(value(a), ['new'])
  assert.deepEqual(value(c), ['new'])
  assert.equal(h.timers.size, 0)
  a.dispose()
  c.dispose()
})
test('a fast provider finishes between two debounce timers', async () => {
  const h = fixture(),
    a = mount(ir, h.options)
  h.tick(25)
  const b = mount(ir, h.options)
  h.tick(75)
  h.pending[0].resolve(['ok'])
  await flush()
  h.tick(25)
  await flush()
  assert.equal(h.pending.length, 1)
  assert.deepEqual(value(b), ['ok'])
  assert.equal(h.events.filter((e) => e.phase === 'cached').length, 1)
  a.dispose()
  b.dispose()
})
test('freshness starts on completion, failed focus refresh keeps ready data and retry updates peers', async () => {
  const h = fixture(),
    a = mount(ir, h.options)
  h.tick(80000)
  h.pending[0].resolve(['cached'])
  await flush()
  const b = mount(ir, h.options)
  h.tick(29999)
  h.focus()
  assert.equal(h.timers.size, 0)
  h.tick(1)
  h.focus()
  h.focus()
  assert.equal(result(a).refreshing, true)
  assert.deepEqual(value(b), ['cached'])
  h.tick()
  assert.equal(h.pending.length, 2)
  assert.equal(h.pending[1].refresh, true)
  h.pending[1].reject(Error('offline'))
  await flush()
  assert.deepEqual(value(a), ['cached'])
  assert.equal(result(b).refreshError, 'offline')
  assert.equal(result(a).refreshing, false)
  a.retry('hits')
  h.tick()
  assert.equal(h.pending[2].refresh, true)
  h.pending[2].resolve(['v2'])
  await flush()
  assert.deepEqual(value(b), ['v2'])
  assert.equal(result(b).refreshError, null)
  a.dispose()
  b.dispose()
  h.tick(40000)
  h.focus()
  assert.equal(h.timers.size, 0)
})
test('stale hits revalidate in the background, expired hits show loading', async () => {
  const h = fixture(),
    a = mount(ir, h.options)
  h.tick(100)
  h.pending[0].resolve(['1'])
  await flush()
  a.dispose()
  h.tick(30000)
  const b = mount(ir, h.options)
  assert.equal(result(b).refreshing, true)
  assert.deepEqual(value(b), ['1'])
  h.tick(100)
  h.pending[1].resolve(['2'])
  await flush()
  assert.deepEqual(value(b), ['2'])
  b.dispose()
  h.tick(300000)
  assert.equal(h.options.resourceCache.size, 0)
  const c = mount(ir, h.options)
  assert.equal(result(c).value.tag, 'Loading')
  c.dispose()
})
test('failed validation never populates cache, keys distinguish providers and eviction bounds retention', async () => {
  const h = fixture(1),
    a = mount(ir, h.options)
  h.tick(100)
  h.pending[0].resolve([32])
  await flush()
  assert.equal(result(a).value.tag, 'Failed')
  assert.equal(h.options.resourceCache.size, 0)
  a.retry('hits')
  h.tick()
  h.pending[1].resolve(['1'])
  await flush()
  const b = mount(ir, { ...h.options, sources: { 'api.search': () => ['different'] } })
  h.tick(100)
  await flush()
  assert.deepEqual(value(b), ['different'])
  assert.equal(h.options.resourceCache.size, 1)
  const c = mount(ir, h.options)
  assert.equal(result(c).value.tag, 'Loading')
  assert.throws(() => createResourceCache({ limit: 0 }), RangeError)
  a.dispose()
  b.dispose()
  c.dispose()
})
test('a new response type cannot reuse an old result from the same provider', async () => {
  const h = fixture(),
    a = mount(ir, h.options)
  h.tick(100)
  h.pending[0].resolve(['ok'])
  await flush()
  const b = mount(compile(source().replace('List<String>', 'List<Int>')), h.options)
  assert.equal(result(b).value.tag, 'Loading')
  h.tick(100)
  h.pending[1].resolve([42])
  await flush()
  assert.deepEqual(value(b), [42])
  assert.deepEqual(value(a), ['ok'])
  a.dispose()
  b.dispose()
})
test('rewinding cancels the last pending refresh, skips even warm cache and ignores focus until explicit retry', async () => {
  const h = fixture(),
    d = createDebugSession({}, ir, h.options)
  h.tick(100)
  h.pending[0].resolve(['seen'])
  await flush()
  const ready = d.history.steps.at(-1).id
  h.tick(30000)
  h.focus()
  h.tick()
  const refreshing = d.history.steps.at(-1).id
  assert.equal(result(d.session.m).refreshing, true)
  d.seek(0)
  assert.ok(h.pending[1].signal.aborted)
  assert.equal(result(d.session.m).paused, true)
  assert.equal(result(d.session.m).value.tag, 'Loading')
  d.seek(ready)
  assert.deepEqual(value(d.session.m), ['seen'])
  d.seek(refreshing)
  assert.equal(result(d.session.m).refreshing, false)
  h.tick(40000)
  h.focus()
  h.tick(100)
  assert.equal(h.pending.length, 2)
  h.pending[1].resolve(['discard'])
  await flush()
  assert.deepEqual(value(d.session.m), ['seen'])
  d.session.m.retry('hits')
  h.tick()
  assert.equal(h.pending.length, 3)
  d.dispose()
})

test('child prop propagation finishes the same history step after a fresh hit, without replay I/O', async () => {
  const program = compile(readFileSync(new URL('../examples/Chains.frame', import.meta.url), 'utf8'))
  const h = fixture(),
    d = createDebugSession({}, program, h.options)
  const [root, summary] = d.session.active.values()
  const finish = async () => {
    h.tick(250)
    const read = h.pending.at(-1)
    read.resolve(findPresets(read.args))
    await flush()
  }
  await finish()
  root.bind('query', 'ocean')
  summary.setProps({ term: 'ocean' })
  await finish()
  const ocean = d.history.steps.at(-1).id
  root.bind('query', 'ember')
  const ember = d.history.steps.at(-1).id
  summary.setProps({ term: 'ember' })
  assert.equal(d.history.steps.at(-1).id, ember)
  for (const [id, total] of [
    [ocean, 326],
    [ember, 308],
    [ocean, 326],
    [ember, 308]
  ]) {
    const [list, child] = d.seek(id).active.values()
    assert.equal(child.getSnapshot().resources.stats.paused, false)
    assert.equal(child.getSnapshot().view[0].args.text, '2 presets · ' + total + ' trails')
    assert.deepEqual(child.getSnapshot().derived.stats, list.getSnapshot().derived.results)
    h.tick(50000)
    h.focus()
    h.tick(250)
    assert.equal(h.pending.length, 2)
  }
  d.dispose()
})
