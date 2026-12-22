// Run with node tools/verify-rc.mjs. Correctness checks are deterministic.
// Timings describe this process and machine, never a pass/fail threshold.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import {
  compile,
  createDebugSession,
  createProjectCompiler,
  createResourceCache,
  mount,
  splitProgram
} from '../src/index.mjs'
import { emitReact, emitRSC } from '../src/web.mjs'
import { firstEdition } from '../examples/tidepress/collection.mjs'
import { makePrintControls } from '../examples/tidepress/controls.mjs'
import { localLibrary } from '../examples/tidepress/local.mjs'

const read = (path) => readFileSync(new URL('../' + path, import.meta.url), 'utf8')
const files = Object.fromEntries(
  ['Catalog.frame', 'Studio.frame', 'Page.frame'].map((file) => [
    file,
    read('examples/tidepress/' + file)
  ])
)
const changed = { ...files, 'Studio.frame': files['Studio.frame'].replace('Title("', 'Title("Test ') }
assert.notEqual(files['Studio.frame'], changed['Studio.frame'])
const components = makePrintControls({})
const props = { initial: firstEdition[0] }
const flush = () => new Promise((resolve) => setImmediate(resolve))

function measure(samples, work) {
  for (let i = 0; i < 4; i++) work(i)
  const ms = []
  for (let i = 0; i < samples; i++) {
    const start = performance.now()
    work(i)
    ms.push(performance.now() - start)
  }
  ms.sort((a, b) => a - b)
  const middle = (ms[Math.floor((samples - 1) / 2)] + ms[Math.floor(samples / 2)]) / 2
  return {
    samples,
    medianMs: Number(middle.toFixed(4)),
    p95Ms: Number(ms[Math.ceil(samples * 0.95) - 1].toFixed(4))
  }
}

function build(entry, emit) {
  const rebuild = createProjectCompiler()
  const ir = rebuild(files, entry)
  const original = emit(ir)
  // Alternate a visible edit and its reversal. Time linking, checking and
  // emission together. File reads and compression are outside this interval.
  let last
  const rebuildTime = measure(24, (i) => {
    last = emit(rebuild(i % 2 ? files : changed, entry))
  })
  assert.deepEqual(rebuild.stats.parsed, ['Studio.frame'])
  assert.deepEqual(last, original, 'Reverting the edit must reproduce the original output')
  const sizes = Object.fromEntries(
    Object.entries(original)
      .filter(([k]) => k.endsWith('.mjs'))
      .map(([name, text]) => [
        name,
        { bytes: Buffer.byteLength(text), gzipBytes: gzipSync(text, { level: 9 }).length }
      ])
  )
  for (const [name, size] of Object.entries(sizes))
    assert.ok(size.gzipBytes <= 50 * 1024, name + ' exceeds the 50 KiB generated module budget')
  return {
    client: splitProgram(ir).client,
    report: { rebuildTime, reused: rebuild.stats.reused, sizes }
  }
}

// Run each scheduled wave under direct control so no wall-clock sleeps
// influence the debounce, invalidation or recovery checks.
function clock() {
  const timers = new Map()
  return {
    setTimeout(fn, ms) {
      timers.set(fn, ms)
      return fn
    },
    clearTimeout(fn) {
      timers.delete(fn)
    },
    async fire(delay) {
      assert.equal(timers.size, 1)
      const fn = timers.keys().next().value
      if (delay !== undefined) assert.equal(timers.get(fn), delay)
      timers.delete(fn)
      fn()
      await flush()
    },
    get active() {
      return timers.size
    }
  }
}

async function exercise(ir) {
  let value,
    reads = 0,
    writes = 0
  const local = localLibrary(() => ({
    getItem: () => value,
    setItem: (_, v) => {
      value = v
    }
  }))
  const resourceClock = clock()
  const options = {
    props,
    components,
    resourceClock,
    sources: {
      'prints.find': (...args) => {
        reads++
        return local.sources['prints.find'](...args)
      }
    },
    actions: {
      'prints.save': (...args) => {
        writes++
        return local.actions['prints.save'](...args)
      }
    }
  }
  const d = createDebugSession({}, ir, options)
  const m = d.session.m
  try {
    await resourceClock.fire()
    m.bind('query', ' ' + firstEdition[1].title.toUpperCase() + ' ')
    await resourceClock.fire(160)
    const result = m.getSnapshot().resources.collection.value
    assert.deepEqual(result, { tag: 'Ready', values: [[firstEdition[1]]] })
    await m.dispatch('open', firstEdition[1])
    await m.dispatch('remix')
    const remixed = m.getSnapshot().state.draft
    assert.notEqual(remixed.seed, firstEdition[1].seed)
    await m.dispatch('restore')
    assert.deepEqual(m.getSnapshot().state.draft, firstEdition[1])
    await m.dispatch('restore')
    assert.deepEqual(m.getSnapshot().state.draft, remixed)
    m.bind(['draft', 'title'], 'x')
    assert.equal(await m.dispatch('save'), false)
    assert.deepEqual(m.getSnapshot().state.saved, firstEdition[1])
    assert.equal(m.getSnapshot().state.draft.title, 'x')
    assert.equal(resourceClock.active, 0, 'a refusal must not invalidate a read')
    m.bind(['draft', 'title'], 'Proof copy')
    assert.equal(await m.dispatch('save'), true)
    await resourceClock.fire(0)
    const final = m.getSnapshot()
    assert.equal(final.state.saved.title, 'Proof copy')
    assert.deepEqual(local.read()[1], final.state.saved)
    assert.deepEqual([reads, writes], [3, 2])
    const beforeReplay = { reads, writes }
    const steps = d.history.steps
    for (const step of [...steps].reverse()) d.seek(step.id)
    assert.deepEqual(d.session.m.getSnapshot().state.saved, props.initial)
    for (const step of steps) d.seek(step.id)
    await flush()
    assert.deepEqual(d.session.m.getSnapshot().state, final.state)
    assert.deepEqual(
      d.session.m.getSnapshot().resources.collection.value,
      final.resources.collection.value
    )
    assert.equal(resourceClock.active, 0)
    assert.deepEqual({ reads, writes }, beforeReplay, 'replay triggered host I/O')
    return {
      ...beforeReplay,
      checkpoints: steps.length,
      replayReads: reads - beforeReplay.reads,
      replayWrites: writes - beforeReplay.writes
    }
  } finally {
    d.dispose()
  }
}

async function lifecycle(ir) {
  const resourceClock = clock()
  const resourceCache = createResourceCache()
  let pending,
    aborted = 0,
    turn = 0
  const options = {
    props,
    components,
    resourceClock,
    resourceCache,
    sources: {
      'prints.find': (_, ctx) => {
        pending = ctx.signal
        if (turn % 3 === 2) return ctx.fail({ tag: 'Unavailable', values: [] })
        return new Promise((resolve) =>
          ctx.signal.addEventListener('abort', () => resolve([]), { once: true })
        )
      }
    }
  }
  // Dispose during debounce, during the read, and during retry backoff.
  for (; turn < 90; turn++) {
    pending = undefined
    const m = mount(ir, options)
    try {
      assert.equal(resourceClock.active, 1)
      if (turn % 3) {
        await resourceClock.fire()
        assert.equal(pending?.aborted, false)
      }
      if (turn % 3 === 2) assert.equal(resourceClock.active, 1)
    } finally {
      m.dispose()
    }
    await flush()
    if (turn % 3) {
      assert.ok(pending.aborted)
      aborted++
    }
    assert.equal(resourceClock.active, 0)
  }
  assert.equal(resourceCache.size, 0, 'aborted reads must not populate the shared cache')
  resourceCache.invalidate('prints.find')
  await flush()
  assert.equal(resourceClock.active, 0)
  assert.equal(resourceCache.size, 0)
  return {
    mounts: turn,
    aborted,
    remainingTimers: resourceClock.active,
    remainingEntries: resourceCache.size
  }
}

// The 0.12 style host still returns a plain value for a read and either
// { ok, value } or { ok, error } for a write, without a throws declaration.
async function legacyHost() {
  const resourceClock = clock()
  const ir = splitProgram(compile(read('examples/Rename.frame'))).client
  let title = 'Tidal glass'
  const m = mount(ir, {
    props: { initial: title },
    resourceClock,
    sources: { 'api.title': () => title },
    actions: {
      'catalog.rename': (args) => {
        if (args.title === 'Rejected') return { ok: false, error: 'Refused' }
        title = args.title
        return { ok: true, value: title }
      }
    }
  })
  try {
    await resourceClock.fire()
    m.bind('draft', 'Rejected')
    assert.equal(await m.dispatch('save'), false)
    assert.equal(m.getSnapshot().status.save.error, 'Refused')
    assert.equal(m.getSnapshot().state.title, title)
    m.bind('draft', 'Accepted')
    assert.equal(await m.dispatch('save'), true)
    await resourceClock.fire()
    assert.equal(m.getSnapshot().resources.saved.value.values[0], 'Accepted')
    assert.equal(m.getSnapshot().status.save.error, null)
    return 'read, rejection, rollback, save and refresh passed'
  } finally {
    m.dispose()
  }
}

const studio = build('Studio.frame', (ir) => ({ 'Studio.mjs': emitReact(ir) }))
const page = build('Page.frame', emitRSC)
const m = mount(studio.client, { props, components, deferResources: true })
const binding = measure(400, (i) => m.bind(['draft', 'swell'], 40 + (i % 2)))
assert.equal(m.getSnapshot().state.draft.swell, 41)
m.dispose()
console.log(
  JSON.stringify(
    {
      version: JSON.parse(read('package.json')).version,
      node: process.version,
      generated: { react: studio.report, rsc: page.report },
      interpreter: {
        binding,
        react: await exercise(studio.client),
        island: await exercise(page.client),
        lifecycle: await lifecycle(studio.client)
      },
      legacyHost: await legacyHost()
    },
    null,
    2
  )
)
