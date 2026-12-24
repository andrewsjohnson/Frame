import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
import { compile } from '../../frame/src/check.mjs'
import { emitReact } from '../../frame/src/web.mjs'
import { bundle, median } from './harness.mjs'
import { assess, verifySuite } from './budgets.mjs'

const output = resolve(process.argv[2] ?? 'Frame-Performance-Lab.html')
const demo = process.argv.includes('--demo')
process.chdir(fileURLToPath(new URL('.', import.meta.url)))
const read = (name) => readFileSync(name, 'utf8')
// The displayed comparison always identifies the compiler actually measured.
const version = '1.3.0-rc.3'
const reports = {}
const budgets = {}
for (const suite of demo ? [] : ['advanced', 'relay', 'saves', 'counters']) {
  const report = JSON.parse(read('measurements/' + version + '/' + suite + '.json'))
  if (report.frame !== version || report.rounds !== 5) throw Error('Mismatched ' + suite)
  verifySuite(report, suite === 'counters' ? 'controls' : suite)
  budgets[suite] = assess(report)
  if (reports.advanced) {
    for (const key of ['engine', 'version', 'react', 'node'])
      if (report[key] !== reports.advanced[key]) throw Error('Inconsistent ' + key + ' in ' + suite)
    if (!report.baseline || reports.advanced.baseline !== report.baseline)
      throw Error('Inconsistent baseline in ' + suite)
  }
  reports[suite] = report
}
if (!demo) {
  const d = JSON.parse(read('measurements/' + version + '/direct.json'))
  if (
    d.frame !== version ||
    d.browser !== reports.advanced.version ||
    d.engine !== reports.advanced.engine ||
    d.react !== reports.advanced.react ||
    d.node !== reports.advanced.node ||
    d.rounds !== 6 ||
    d.batches !== 24 ||
    d.count !== 400 ||
    d.units !== 'microseconds'
  )
    throw Error('Mismatched Direct benchmark')
  for (const key of ['Direct', 'Current', 'Memo']) {
    if (!Number.isInteger(d.sizes[key].gzip) || d.sizes[key].gzip <= 0)
      throw Error('Missing Direct size')
    for (const mode of ['click', 'slider']) {
      const runs = d.samples[mode]
      if (
        runs.length !== d.rounds ||
        runs.some(
          (r) => r[key].length !== d.batches || r[key].some((n) => !Number.isFinite(n) || n < 0)
        ) ||
        median(runs.map((r) => median(r[key]))) !== d.summary[mode][key].us
      )
        throw Error('Invalid Direct sample')
    }
  }
  for (const record of Object.values(reports.relay.timings)) {
    for (const key of ['Frame', 'Previous', 'React', 'Release']) {
      if (
        record[key].length !== 5 ||
        record[key].some((row) => row.length !== 3 || row.some((n) => !Number.isFinite(n) || n < 0))
      )
        throw Error('Invalid Relay sample')
    }
  }
  const memory = JSON.parse(read('measurements/' + version + '/memory.json'))
  if (memory.rounds !== 3) throw Error('Incomplete Relay memory comparison')
  const trace = JSON.parse(read('measurements/' + version + '/dom.json'))
  for (const key of [
    'frame',
    'baseline',
    'engine',
    'version',
    'react',
    'node',
    'rows',
    'previousHostSha256',
    'previousCssSha256'
  ]) {
    if (memory[key] !== reports.relay[key]) throw Error('Inconsistent memory check ' + key)
    if (!trace[key] || trace[key] !== reports.relay[key]) throw Error('Inconsistent DOM trace ' + key)
  }
  for (const name of ['relay-retained', 'memory-retained']) {
    const earlier = JSON.parse(read('measurements/' + version + '/' + name + '.json'))
    for (const key of [
      'frame',
      'baseline',
      'engine',
      'version',
      'react',
      'node',
      'rows',
      'previousHostSha256',
      'previousCssSha256'
    ])
      if (earlier[key] !== reports.relay[key]) throw Error('Inconsistent first pass ' + key)
    if (name === 'relay-retained') verifySuite(earlier, 'relay')
    reports[name] = earlier
  }
  for (const id of ['Frame', 'Previous', 'React', 'Release']) {
    const hash = reports.relay.documentSha256[id]
    if (
      !/^[0-9a-f]{64}$/.test(hash) ||
      trace.documentSha256[id] !== hash ||
      memory.documentSha256[id] !== hash
    )
      throw Error('Relay used different pages for tracing and timing')
    for (const key of ['Search', 'Restore']) {
      for (const report of [reports.relay, reports['relay-retained']]) {
        let lower = report.timings[key][id]
        for (const field of report === reports.relay ? ['layout', 'frames'] : ['layout']) {
          const values = report[field][key][id]
          if (
            values.length !== 5 ||
            values.some(
              (row, i) => row.length !== 3 || row.some((n, j) => !Number.isFinite(n) || n < lower[i][j])
            )
          )
            throw Error('Invalid ' + field + ' samples for ' + id)
          lower = values
        }
      }
    }
    const records = memory.retention[id]
    if (records.length !== memory.rounds) throw Error('Missing memory trial')
    for (const record of records) {
      for (const key of ['initial', 'filtered', 'restored', 'repeated']) {
        const data = record[key]
        const visible = key === 'initial' || key === 'restored' ? memory.rows : 11
        if (
          data.visible !== visible ||
          data.mounted !== (id === 'Release' ? visible : memory.rows) ||
          !Number.isSafeInteger(data.elements) ||
          data.elements < data.mounted ||
          !Number.isSafeInteger(data.heapBytes) ||
          data.heapBytes <= 0
        )
          throw Error('Invalid Relay memory observation')
      }
    }
    const runs = trace.dom[id]
    if (runs.length !== 2) throw Error('Missing trace')
    for (const {
      query,
      changes: { Search, Restore, BulkConfirm }
    } of runs) {
      if (
        Search.visibleBefore !== trace.rows ||
        Search.visibleAfter !== { 'FR-11': 11, 'fr-10': 109 }[query] ||
        Restore.visibleBefore !== Search.visibleAfter ||
        Restore.visibleAfter !== trace.rows ||
        (id !== 'Release' && (Restore.retained !== trace.rows || Restore.insertedElements !== 0)) ||
        (id === 'Release' && Restore.added !== trace.rows - Search.visibleAfter) ||
        Restore.after !== trace.rows ||
        Restore.before !== Search.after ||
        Restore.added !== Search.removed ||
        !Number.isInteger(Restore.insertedElements) ||
        Restore.insertedElements < Restore.added ||
        BulkConfirm.retained !== trace.rows
      )
        throw Error('Invalid trace for ' + id)
    }
  }
  for (const [name, rows] of [
    ['hydration-check', 500],
    ['hydration-series', 500],
    ['hydration-check-100', 100],
    ['hydration-check-1000', 1000]
  ]) {
    const focus = JSON.parse(read('measurements/' + version + '/' + name + '.json'))
    const series = name === 'hydration-series'
    for (const key of ['frame', 'baseline', 'node', 'engine', 'version', 'react']) {
      if (focus[key] !== reports.advanced[key]) throw Error('Inconsistent hydration check ' + key)
    }
    if (
      focus.pairs.length !== (series ? 24 : 12) ||
      focus.rows !== rows ||
      focus.metric !== 'hydrateMs' ||
      !focus.identicalMarkup ||
      !focus.focusBeforeHydration ||
      focus.threadClock !== 'blink.user_timing.tts' ||
      (series &&
        (focus.pages !== 6 ||
          focus.warmupPairsPerPage !== 2 ||
          focus.measuredPairsPerPage !== 4 ||
          focus.warmup.length !== 12))
    )
      throw Error('Missing hydration pairs')
    if (series) {
      const { Frame, Previous } = focus.initialWork
      if (
        Frame.titleReads !== focus.rows ||
        Frame.updates !== 0 ||
        !Number.isInteger(Previous.titleReads) ||
        Previous.titleReads < focus.rows ||
        !Number.isInteger(Previous.updates) ||
        Previous.updates < 0 ||
        Frame.editUpdates !== 4 ||
        Previous.editUpdates !== 4
      )
        throw Error('Inconsistent hydration work counts')
    }
    for (const records of series ? [focus.pairs, focus.warmup] : [focus.pairs]) {
      for (const [i, pair] of records.entries()) {
        const page = series ? Math.floor(i / (records === focus.pairs ? 4 : 2)) : 0
        if (
          (series && pair.page !== page + 1) ||
          pair.order.join() !== ((page + i) % 2 ? 'Previous,Frame' : 'Frame,Previous') ||
          pair.order.some((id) =>
            ['timings', 'threadCpuMs', 'traceWallMs'].some(
              (key) => !Number.isFinite(pair[key][id]) || pair[key][id] <= 0
            )
          )
        )
          throw Error('Invalid hydration pair')
      }
    }
    for (const [key, field] of [
      ['hydrateMs', 'timings'],
      ['threadCpuMs', 'threadCpuMs']
    ]) {
      const stats = focus.summary[key]
      const diffs = focus.pairs.map((pair) => pair[field].Frame - pair[field].Previous)
      if (stats.medianDeltaMs !== median(diffs) || stats.slower !== diffs.filter((n) => n > 0).length)
        throw Error('Invalid paired hydration summary')
      for (const id of ['Frame', 'Previous']) {
        if (
          stats[id] !== median(focus.pairs.map((pair) => pair[field][id])) ||
          stats.deltaByFirstMs[id] !== median(diffs.filter((_, i) => focus.pairs[i].order[0] === id))
        )
          throw Error('Invalid hydration medians')
      }
    }
    reports[name] = focus
  }
  reports.budgets = budgets
  reports.dom = trace
  reports.memory = memory
  reports.direct = d
}
const source = read('Inbox.frame')
const modules = {
  inbox: emitReact(compile(source)),
  profile: read('../../frame/src/profile.mjs'),
  data: 'export const study=' + JSON.stringify({ source, version, reports })
}
const app = (await bundle(modules, read('lab.jsx'))).text
const fonts = '../../frame/examples/tidepress/app/fonts/'
const licenses = ['react', 'react-dom', 'scheduler'].map(
  (name) => name + '\n' + read('node_modules/' + name + '/LICENSE')
)
let html = read('lab.html')
for (const name of ['dm-sans', 'newsreader']) {
  licenses.push(read(fonts + name + '-LICENSE.txt'))
  html = html.replace(
    'FONT_' + name,
    () => 'data:font/woff2;base64,' + readFileSync(fonts + name + '.woff2').toString('base64')
  )
}
writeFileSync(
  output,
  html
    .replace('<!--BRAND-->', () => read('../../frame/brand/Frame.svg'))
    .replace('<!--NOTICES-->', () => '<!--' + licenses.join('\n').replaceAll('--', '—') + '-->')
    .replace('/*BOOT*/', () => app.replace(/<\/script/gi, '<\\/script'))
)
