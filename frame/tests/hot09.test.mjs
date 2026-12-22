import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  createProjectCompiler,
  createDebugSession,
  findPresets,
  projectLocation,
  semanticProgram
} from '../src/index.mjs'
const files = Object.fromEntries(
  ['Search.frame', 'Catalog.frame', 'PresetCard.frame'].map((f) => [
    f,
    readFileSync(new URL('../examples/library/' + f, import.meta.url), 'utf8')
  ])
)
const entry = 'Search.frame',
  card = 'PresetCard.frame',
  catalog = 'Catalog.frame'
function fixture() {
  const timers = new Set(),
    pending = [],
    build = createProjectCompiler()
  const options = {
    resourceClock: {
      setTimeout(f) {
        timers.add(f)
        return f
      },
      clearTimeout(f) {
        timers.delete(f)
      }
    },
    sources: {
      'api.search': (args, ctx) =>
        new Promise((r) => pending.push({ args, ...ctx, resolve: () => r(findPresets(args)) }))
    }
  }
  function tick() {
    for (const f of [...timers]) if (timers.delete(f)) f()
  }
  return { pending, build, options, tick }
}
const flush = () => new Promise((r) => setImmediate(r))
test('a linked caption edit keeps history, live search, correct source coordinates and callback identity', async () => {
  const { pending, build, options, tick } = fixture()
  const first = build(files, entry)
  const d = createDebugSession({}, first, options)
  d.session.m.bind('query', 'ember')
  const step = d.history.steps.at(-1).id
  tick()
  const refresh = d.session.m.getSnapshot().view[0].children[1].args.onPress
  const updated = { ...files, [card]: files[card].replace(' trails', ' paths') }
  const second = build(updated, entry)
  assert.deepEqual(build.stats.parsed, [card])
  assert.equal(build.stats.reused.length, 2)
  assert.deepEqual(build.stats.interfacesChanged, [])
  assert.notEqual(semanticProgram(first), semanticProgram(second))
  assert.equal(d.restyle(second), true)
  assert.equal(d.session.m.getSnapshot().view[0].children[1].args.onPress, refresh)
  assert.equal(d.history.steps.at(-1).id, step)
  assert.equal(d.session.m.getSnapshot().state.query, 'ember')
  assert.equal(pending[0].signal.aborted, false)
  tick()
  assert.equal(pending.length, 1)
  pending[0].resolve()
  await flush()
  const { file, at } = projectLocation(second, d.history.steps.at(-1).at)
  assert.equal(file, entry)
  assert.match(files[file].slice(at), /^resource results/)
  assert.equal(d.session.m.getSnapshot().derived.results.values[0].length, 2)
  const restored = d.seek(step)
  assert.equal(restored.m.getSnapshot().resources.results.paused, true)
  d.seek(d.history.steps.at(-1).id)
  const item = [...d.session.active.values()][1]
  const label = () => item.getSnapshot().view[0].children[0].children[1].args.text
  assert.match(label(), /184 paths/)
  assert.ok(d.restyle(first))
  assert.match(label(), /184 trails/)
  tick()
  assert.equal(pending.length, 1)
  d.dispose()
})
test('a response shape edit rejects late replies and validates the new request independently', async () => {
  const { pending, build, options, tick } = fixture()
  const ir = build(files, entry)
  const d = createDebugSession({}, ir, options)
  d.session.m.bind('query', 'ocean')
  tick()
  const modified = build(
    { ...files, [catalog]: files[catalog].replace('trails: Int', 'trails: Int, owner: String') },
    entry
  )
  assert.ok(build.stats.interfacesChanged.includes(catalog))
  assert.equal(d.restyle(modified), false)
  const next = createDebugSession({}, modified, options, d.session)
  d.dispose()
  assert.ok(pending[0].signal.aborted)
  tick()
  assert.equal(pending.length, 2)
  assert.deepEqual(pending[1].args, { query: 'ocean' })
  pending[0].resolve()
  await flush()
  assert.equal(next.session.m.getSnapshot().derived.results.tag, 'Loading')
  pending[1].resolve()
  await flush()
  assert.equal(next.session.m.getSnapshot().derived.results.tag, 'Failed')
  next.dispose()
})
test('a transitive helper that also computes a read key requires a behavioral reload', () => {
  const { build, options } = fixture()
  const source = `fn normalize(x:String)->String=x.trim()
fn key(x:String)->String=x.normalize()
${files[entry].slice(files[entry].indexOf('component Search')).replace('query.trim().lower()', 'query.key()').replace('"Trail library"', 'query.normalize()')}`
  const text = files[entry].slice(0, files[entry].indexOf('component Search')) + source
  const d = createDebugSession({}, build({ ...files, [entry]: text }, entry), options)
  assert.equal(
    d.restyle(build({ ...files, [entry]: text.replace('x.trim()', 'x.lower()') }, entry)),
    false
  )
  d.dispose()
})
