import test from 'node:test'
import assert from 'node:assert/strict'
import { assess, verifySuite } from './budgets.mjs'
const trials = (...values) => values.map((v) => [v, v, v])
function report() {
  return {
    engine: 'chromium',
    version: '143',
    react: '19',
    baseline: 'a',
    frame: 'b',
    rounds: 5,
    batches: 3,
    timings: {
      toggle: { Frame: trials(100, 100, 100, 100, 800), Previous: trials(100, 100, 100, 100, 100) }
    },
    sizes: { FrameBoard: 72000, PreviousBoard: 71000 }
  }
}
test('skip noise, flag sustained regressions and bundle growth', () => {
  const r = report()
  assert.deepEqual(
    assess(r).map((x) => x.failed),
    [false, false]
  )
  r.timings.toggle.Frame = trials(140, 140, 140, 90, 80)
  assert.equal(assess(r)[0].failed, false)
  r.timings.toggle.Frame = trials(140, 140, 140, 110, 80)
  r.sizes.FrameBoard += 2000
  assert.deepEqual(
    assess(r).map((x) => x.failed),
    [true, true]
  )
  r.timings.toggle.Frame = trials(4, 4, 4, 4, 4)
  r.timings.toggle.Previous = trials(2, 2, 2, 2, 2)
  assert.equal(assess(r)[0].failed, false)
})
test('fail closed on missing, malformed, incompatible or inconclusive comparisons', () => {
  for (const bad of [null, NaN, Infinity, -1, '42']) {
    const r = report()
    r.timings.toggle.Frame[1][0] = bad
    assert.throws(() => assess(r))
  }
  const r = report()
  assert.throws(() => assess({ ...r, timings: {} }))
  assert.throws(() => assess({ ...r, rounds: 1 }))
  assert.throws(() => assess(r, { ...r, version: '144' }))
  assert.throws(() => assess(r, { ...r, timings: {} }))
  delete r.timings.toggle.Previous
  assert.throws(() => assess(r))
  r.timings.toggle.Frame = trials(0, 0, 0, 0, 0)
  assert.throws(() => assess(r, report()))
})
test('independent reference covers startup, hydration and post-GC heap', () => {
  const r = report()
  r.startup = {
    toggle: {
      Frame: {
        mountMs: Array(5).fill(19),
        hydrateMs: Array(5).fill(20),
        afterBytes: Array(5).fill(4000000)
      }
    }
  }
  const now = structuredClone(r)
  now.startup.toggle.Frame.hydrateMs.fill(35)
  now.startup.toggle.Frame.afterBytes.fill(5100000)
  assert.deepEqual(
    assess(now, r).map((x) => x.failed),
    [false, false, true, true, false]
  )
  delete now.startup
  assert.throws(() => assess(now, r))
})

test('a dropped workload cannot pass by disappearing from both compilers', () => {
  const r = report()
  const step = r.timings.toggle
  r.timings = { Optimistic: step, Confirm: step, Rollback: step }
  r.sizes = { FrameSave: 70100 }
  verifySuite(r, 'saves')
  delete r.timings.Confirm
  assert.throws(() => verifySuite(r, 'saves'))
  r.timings.Confirm = step
  delete r.sizes.FrameSave
  assert.throws(() => verifySuite(r, 'saves'))
  assert.throws(() => verifySuite(r, 'unknown'))
})

test('paired startup trials include previous hydration, retained heap and gzip', () => {
  const r = report()
  const startup = {
    mountMs: Array(5).fill(10),
    hydrateMs: Array(5).fill(20),
    afterBytes: Array(5).fill(5000000)
  }
  r.startup = { toggle: { Frame: structuredClone(startup), Previous: startup } }
  r.startup.toggle.Frame.afterBytes.fill(7000000)
  assert.deepEqual(
    assess(r).map((x) => x.failed),
    [false, false, false, true, false]
  )
  delete r.startup.toggle.Previous
  assert.throws(() => assess(r), /paired startup/)
})
