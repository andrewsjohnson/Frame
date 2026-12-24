// Separate real timings from deterministic tests. An invalid sample or
// missing workload must never make a performance gate silently turn green.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { median } from './harness.mjs'

const limits = {
  editUs: [0.2, 5],
  mountMs: [0.25, 3],
  hydrateMs: [0.25, 3],
  afterBytes: [0.2, 256 * 1024],
  gzip: [0.03, 1024]
}
function check(values, n, label) {
  assert.ok(Array.isArray(values) && values.length === n, 'Missing or incomplete ' + label)
  assert.ok(
    values.every((x) => Number.isFinite(x) && x >= 0),
    'Invalid samples for ' + label
  )
  return values
}
// For automated runs also check the list of workloads independently. Two
// builds in one harness could otherwise both omit the same workload.
const suites = {
  controls: [
    ['Counter', 'ChildCounter', 'ConditionalCounter', 'Quote', 'ToggleSeat'],
    ['Counter', 'ChildCounter', 'ConditionalCounter', 'Quote']
  ],
  rows: [['Issues100', 'Issues500'], ['Issues']],
  form: [['Team', 'Seats'], ['Checkout']],
  saves: [['Optimistic', 'Confirm', 'Rollback'], ['Save']],
  relay: [
    [
      'Search',
      'Restore',
      'Sort',
      'Open',
      'Edit',
      'RejectedSave',
      'Rollback',
      'Save',
      'Confirm',
      'Bulk',
      'BulkConfirm'
    ],
    []
  ],
  advanced: [['Issues100', 'Issues500', 'Issues1000'], ['']]
}
export function verifySuite(report, suite) {
  assert.ok(Object.hasOwn(suites, suite), 'Unknown suite ' + suite)
  const [names, sizes] = suites[suite]
  assert.deepEqual(
    Object.keys(report.timings).sort(),
    [...names].sort(),
    'Unexpected ' + suite + ' workloads'
  )
  assert.ok(
    report.engine && report.version && report.react && report.frame,
    'Missing platform or package version'
  )
  for (const id of sizes) assert.ok(Object.hasOwn(report.sizes, 'Frame' + id), 'Missing size for ' + id)
  if (suite === 'advanced') assert.deepEqual(Object.keys(report.startup).sort(), [...names].sort())
}
export function assess(current, reference) {
  const { rounds, batches, timings } = current
  assert.equal(rounds, 5, 'Expected five trials')
  assert.ok(Number.isInteger(batches) && batches >= 3)
  if (reference) {
    for (const key of [
      'engine',
      'version',
      'react',
      'warmup',
      'rounds',
      'batches',
      'edits',
      'clicks',
      'rows',
      'timing',
      'compiler',
      'babel',
      'units',
      'node'
    ]) {
      assert.equal(current[key], reference[key], 'Mismatched ' + key)
    }
    for (const key of ['timings', 'startup', 'sizes']) {
      assert.deepEqual(
        Object.keys(current[key] ?? {}).sort(),
        Object.keys(reference[key] ?? {}).sort(),
        'Workload set changed in ' + key
      )
    }
  } else {
    assert.ok(current.baseline, 'Pair compilers using FRAME_BASELINE or provide a reference report')
  }
  const results = []
  function add(name, unit, now, old) {
    const size = unit === 'gzip'
    const n = size ? 1 : rounds
    const before = median(check(old, n, name))
    const after = median(check(now, n, name))
    assert.ok(before > 0 && after > 0, 'Inconclusive timer for ' + name)
    const [fraction, floor] = limits[unit]
    const slower = now.filter((v, i) => v > old[i]).length
    const over = after - before > Math.max(floor, fraction * before)
    const failed = over && (size || slower >= 4)
    results.push({ name, unit, before, after, slower, delta: after / before - 1, failed })
  }
  const trial = (raw, k) => {
    assert.ok(Array.isArray(raw) && raw.length === rounds, 'Missing trials for ' + k)
    return raw.map((a) => median(check(a, batches, k)))
  }
  for (const [key, v] of Object.entries(timings)) {
    const baseline = reference ? reference.timings[key].Frame : v.Previous
    add(key, 'editUs', trial(v.Frame, key), trial(baseline, key))
  }
  assert.ok(results.length, 'No timing workloads found')
  for (const [key, v] of Object.entries(current.startup ?? {})) {
    const old = reference ? reference.startup[key].Frame : v.Previous
    assert.ok(old && v.Frame, 'Missing paired startup results for ' + key)
    for (const field of ['mountMs', 'hydrateMs', 'afterBytes']) {
      if (field === 'afterBytes' && current.engine !== 'chromium') continue
      add(key, field, v.Frame[field], old[field])
    }
  }
  for (const [key, value] of Object.entries(current.sizes ?? {})) {
    if (!key.startsWith('Frame')) continue
    add(
      key,
      'gzip',
      [value],
      [reference ? reference.sizes[key] : current.sizes['Previous' + key.slice(5)]]
    )
  }
  return results
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2)
  const suite = args[0] === '--suite' ? args.splice(0, 2)[1] : null
  const [candidate, baseline, ...extra] = args
  assert.ok(
    candidate && !extra.length,
    'Usage: node budgets.mjs [--suite name] candidate.json [reference.json]'
  )
  const read = (file) => JSON.parse(readFileSync(file, 'utf8'))
  const report = read(candidate)
  const reference = baseline && read(baseline)
  if (suite) verifySuite(report, suite)
  const results = assess(report, reference)
  console.log(
    report.frame,
    'against',
    reference?.frame ?? report.baseline,
    report.engine,
    report.version
  )
  for (const { name, unit, before, after, delta, slower, failed } of results)
    console.log(
      failed ? 'FAIL' : 'PASS',
      name,
      unit,
      before.toFixed(2),
      '→',
      after.toFixed(2),
      (100 * delta).toFixed(1) + '%',
      unit === 'gzip' ? '' : slower + '/5 slower'
    )
  if (results.some((x) => x.failed)) process.exitCode = 1
}
