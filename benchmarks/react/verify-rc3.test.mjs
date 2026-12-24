import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { relay, hydration, crossover } from './verify-rc3.mjs'

const read = (key) =>
  JSON.parse(readFileSync(new URL('./measurements/1.3.0-rc.3/' + key + '.json', import.meta.url)))

test('archived identical-page alerts stay visible', () => {
  const report = read('relay')
  const audit = relay(report)
  assert.deepEqual(
    audit.control
      .filter((x) => x.failed)
      .map((x) => x.name)
      .sort(),
    ['Bulk', 'Confirm', 'Save']
  )
  assert.equal(audit.release.length, 11)
  assert.notEqual(
    audit.release.find((x) => x.name === 'Save').before,
    audit.control.find((x) => x.name === 'Save').before
  )
})
test('a real regression cannot be hidden by an identical-page control', () => {
  const report = read('relay')
  const r = report.timings.Save
  r.Previous = r.Frame
  r.Release = r.Frame.map((batch) => batch.map((x) => x / 2))
  const audit = relay(report)
  assert.equal(audit.control.find((x) => x.name === 'Save').failed, false)
  assert.equal(audit.release.find((x) => x.name === 'Save').failed, true)
})
test('reject mixed fixtures, missing samples, repeated orders and out-of-sequence clocks', () => {
  const r = read('relay')
  assert.throws(() => relay(r, true))
  for (const change of [
    (x) => delete x.documentSha256,
    (x) => (x.documentSha256.Previous = '0'.repeat(64)),
    (x) => (x.documentSha256.Release = x.documentSha256.Frame),
    (x) => delete x.previousCssSha256,
    (x) => (x.version = 'other'),
    (x) => x.timings.Save.Release.pop(),
    (x) => (x.frames.Search.React[0][1] = 0),
    (x) => delete x.layout.Restore
  ]) {
    const sample = structuredClone(r)
    change(sample)
    assert.throws(() => relay(sample))
  }
})
test('hydration requires matching HTML, balanced pairs and verifiable summaries', () => {
  const r = read('hydration-check')
  hydration(r, 500, 12)
  for (const change of [
    (x) => (x.identicalMarkup = false),
    (x) => x.pairs[0].order.reverse(),
    (x) => x.pairs.pop(),
    (x) => (x.pairs[0].threadCpuMs.Frame = null),
    (x) => (x.summary.hydrateMs.medianDeltaMs = 9999)
  ]) {
    const sample = structuredClone(r)
    change(sample)
    assert.throws(() => hydration(sample, 500, 12))
  }
  const warm = read('hydration-series')
  hydration(warm, 500, 24, true)
  warm.initialWork.Frame.editUpdates = 0
  assert.throws(() => hydration(warm, 500, 24, true))
})

test('averaging opposite orders cancels a fixed first-page penalty', () => {
  const r = read('follow-up/hydration-cold-500')
  // Each first page costs 8 ms more. Neither build is intrinsically faster.
  for (const p of r.pairs) {
    for (const id of p.order) p.timings[id] = p.traceWallMs[id] = id === p.order[0] ? 38 : 30
  }
  r.summary.hydrateMs = {
    Frame: 34,
    Previous: 34,
    slower: 24,
    medianDeltaMs: 0,
    deltaByFirstMs: { Frame: 8, Previous: -8 }
  }
  const stats = hydration(r, 500, 48)
  assert.deepEqual(stats.hydrateMs.balanced, { medianDeltaMs: 0, faster: 0, blocks: 24 })
})

test('control pairs require independent, opposite page assignments', () => {
  const sample = read('follow-up/relay-control-pairs')
  for (const [i, [first, second]] of sample.pageOrder.entries()) {
    sample.timings.Save[first][i] = [80, 80, 80]
    sample.timings.Save[second][i] = [40, 40, 40]
  }
  const result = crossover(sample)
  assert.equal(result.position.Save.firstSlower, 10)
  assert.equal(result.checks.find((x) => x.name === 'Save').delta, 0)
  sample.pageOrder[1].reverse()
  assert.throws(() => crossover(sample))
})
