// Audit a repeat of the RC3 experiment. Keep the original alerts and the
// identical-page control separate from the actual previous application.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { assess, verifySuite } from './budgets.mjs'
import { median } from './harness.mjs'

const archived = fileURLToPath(new URL('measurements/1.3.0-rc.3/', import.meta.url))
const read = (dir, key) => JSON.parse(readFileSync(resolve(dir, key + '.json'), 'utf8'))
const original = read(archived, 'relay')
const variants = ['Frame', 'Previous', 'React', 'Release']
const alerts = (results) =>
  results.filter((item) => item.failed).map((item) => item.name + '.' + item.unit)

const environment = ['engine', 'version', 'node', 'react', 'frame', 'baseline']
function match(
  report,
  reference,
  extra = ['rows', 'units', 'rounds', 'batches', 'warmup', 'edits', 'clicks', 'compiler', 'babel']
) {
  for (const key of [...environment, ...extra]) {
    assert.equal(report[key], reference[key], 'Incompatible ' + key)
  }
}

export function relay(report, reverse = false) {
  verifySuite(report, 'relay')
  match(report, original)
  assert.equal(report.reversePages ?? false, reverse, 'Unexpected page order')
  for (const key of ['previousHostSha256', 'previousCssSha256', 'documentSha256'])
    assert.deepEqual(report[key], original[key], 'Different RC3 fixture: ' + key)
  const hashes = report.documentSha256
  for (const id of variants) assert.match(hashes[id], /^[0-9a-f]{64}$/)
  assert.equal(hashes.Frame, hashes.Previous, 'Not an identical-page control')
  assert.notEqual(hashes.Frame, hashes.Release, 'Missing distinct release')
  assert.equal(report.startup, undefined)
  assert.equal(report.sizes, undefined)
  const control = assess(report)
  function compare(group) {
    for (const row of Object.values(group)) {
      assert.deepEqual(Object.keys(row).sort(), variants)
      for (const id of variants) {
        assert.equal(row[id].length, report.rounds)
        for (const trial of row[id]) {
          assert.equal(trial.length, report.batches)
          assert.ok(
            trial.every((v) => Number.isFinite(v) && v >= 0),
            'Malformed ' + id + ' timing'
          )
        }
      }
    }
    const current = { ...report, timings: group }
    const reference = {
      ...current,
      timings: Object.fromEntries(Object.entries(group).map(([k, v]) => [k, { Frame: v.Release }]))
    }
    return assess(current, reference)
  }
  const release = compare(report.timings)
  const search = {}
  for (const clock of ['layout', 'frames']) {
    assert.deepEqual(Object.keys(report[clock]).sort(), ['Restore', 'Search'])
    search[clock] = compare(report[clock])
  }
  for (const name of ['Search', 'Restore']) {
    for (const id of variants) {
      let previous
      for (const group of [report.timings, report.layout, report.frames]) {
        const samples = group[name][id]
        for (const [i, trial] of samples.entries())
          for (const [j, v] of trial.entries())
            assert.ok(v >= (previous?.[i][j] ?? 0), 'Invalid or unordered search clocks')
        previous = samples
      }
    }
  }
  return { control, release, search }
}

// Report the actual paired observations. Split by order even if the combined
// median looks favorable. The exploratory and repeat samples stay separate.
export function hydration(sample, rows, n, warm = false) {
  match(sample, original, [])
  assert.equal(sample.rows, rows)
  assert.equal(sample.identicalMarkup, true)
  assert.equal(sample.focusBeforeHydration, true)
  assert.equal(sample.metric, 'hydrateMs')
  assert.equal(sample.threadClock, 'blink.user_timing.tts')
  assert.equal(sample.pairs.length, n)
  if (warm) {
    assert.equal(sample.pages, 6)
    assert.equal(sample.warmupPairsPerPage, 2)
    assert.equal(sample.measuredPairsPerPage, 4)
    assert.equal(sample.warmup.length, 6 * sample.warmupPairsPerPage)
    assert.deepEqual(sample.initialWork, {
      Frame: { titleReads: rows, updates: 0, editUpdates: 4 },
      Previous: { titleReads: 2 * rows, updates: 1, editUpdates: 4 }
    })
  } else assert.equal(sample.pages, undefined)
  for (const [i, p] of sample.pairs.entries()) {
    if (warm) assert.equal(p.page, Math.floor(i / 4) + 1)
    const sequence = warm ? i + Math.floor(i / 4) : i
    assert.deepEqual(p.order, sequence % 2 ? ['Previous', 'Frame'] : ['Frame', 'Previous'])
    for (const k of ['timings', 'traceWallMs', 'threadCpuMs'])
      for (const id of p.order) assert.ok(Number.isFinite(p[k][id]) && p[k][id] > 0, 'Invalid ' + k)
  }
  const stats = {}
  for (const [metric, key] of [
    ['hydrateMs', 'timings'],
    ['threadCpuMs', 'threadCpuMs']
  ]) {
    const differences = sample.pairs.map((p) => p[key].Frame - p[key].Previous)
    const byFirst = Object.fromEntries(
      ['Frame', 'Previous'].map((id) => [
        id,
        median(differences.filter((_, i) => sample.pairs[i].order[0] === id))
      ])
    )
    const summary = {
      Frame: median(sample.pairs.map((p) => p[key].Frame)),
      Previous: median(sample.pairs.map((p) => p[key].Previous)),
      slower: differences.filter((d) => d > 0).length,
      medianDeltaMs: median(differences),
      deltaByFirstMs: byFirst
    }
    assert.deepEqual(sample.summary[metric], summary, 'Raw pairs disagree with summary')
    stats[metric] = { ...summary, faster: differences.filter((d) => d < 0).length }
    if (!warm && n === 48) {
      // Each adjacent pair of pairs runs both orders. Average within a
      // block before taking the median so a constant first-page penalty cancels.
      const blocks = Array.from(
        { length: 24 },
        (_, i) => (differences[2 * i] + differences[2 * i + 1]) / 2
      )
      stats[metric].balanced = {
        medianDeltaMs: median(blocks),
        faster: blocks.filter((d) => d < 0).length,
        blocks: blocks.length
      }
    }
  }
  return stats
}

// Independent two-page runs. Each adjacent pair of trials exchanges the
// page roles. Match the same workflow step across those separate trials.
export function crossover(report) {
  verifySuite(report, 'relay')
  match(report, { ...original, rounds: 10 })
  assert.deepEqual(report.documentSha256, {
    Frame: original.documentSha256.Frame,
    Previous: original.documentSha256.Previous
  })
  assert.equal(report.pageOrder.length, 10)
  for (const [i, order] of report.pageOrder.entries()) {
    const swap = (Math.floor(i / 2) + i) % 2
    assert.deepEqual(order, swap ? ['Previous', 'Frame'] : ['Frame', 'Previous'])
  }
  const balanced = {},
    position = {}
  for (const [name, row] of Object.entries(report.timings)) {
    assert.deepEqual(Object.keys(row).sort(), ['Frame', 'Previous'])
    for (const trials of Object.values(row)) {
      assert.equal(trials.length, 10)
      for (const batch of trials) {
        assert.equal(batch.length, report.batches)
        assert.ok(batch.every((v) => Number.isFinite(v) && v >= 0))
      }
    }
    const first = [],
      second = []
    for (const [i, order] of report.pageOrder.entries()) {
      first.push(median(row[order[0]][i]))
      second.push(median(row[order[1]][i]))
    }
    position[name] = {
      first: median(first),
      second: median(second),
      firstSlower: first.filter((x, i) => x > second[i]).length
    }
    balanced[name] = {}
    for (const [id, trials] of Object.entries(row)) {
      balanced[name][id] = Array.from({ length: 5 }, (_, i) =>
        trials[2 * i].map((v, j) => (v + trials[2 * i + 1][j]) / 2)
      )
    }
  }
  return { position, checks: assess({ ...report, rounds: 5, timings: balanced }) }
}

export function verify(dir) {
  const readRun = (key) => read(dir, key)
  const checks = {}
  for (const [file, suite] of [
    ['advanced', 'advanced'],
    ['counters', 'controls'],
    ['saves', 'saves']
  ]) {
    const sample = readRun(file)
    match(sample, read(archived, file))
    verifySuite(sample, suite)
    checks[suite] = assess(sample)
  }
  const primary = relay(readRun('relay'))
  const reversed = relay(readRun('relay-reversed'), true)
  checks.relay = primary.control
  const all = Object.values(checks).flat()
  assert.equal(all.length, 38)
  const cold = {},
    exploratory = {}
  for (const rows of [100, 500, 1000]) {
    cold[rows] = hydration(readRun('hydration-cold-' + rows), rows, 48)
    exploratory[rows] = hydration(
      readRun('hydration-check' + (rows === 500 ? '' : '-' + rows)),
      rows,
      12
    )
  }
  const warm = hydration(readRun('hydration-series'), 500, 24, true)
  const paired = crossover(readRun('relay-control-pairs'))
  const failures = {
    balancedControl: alerts(paired.checks),
    primary: alerts(all),
    reversedControl: alerts(reversed.control),
    release: alerts(primary.release),
    reversedRelease: alerts(reversed.release)
  }
  return {
    originalControlAlerts: alerts(relay(original).control),
    count: all.length,
    failures,
    checks,
    primary,
    reversed,
    paired,
    exploratory,
    cold,
    warm
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = verify(process.argv[2] ?? resolve(archived, 'follow-up'))
  console.log(JSON.stringify(result, null, 2))
  if (Object.values(result.failures).some((a) => a.length)) process.exitCode = 1
}
