import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { configure } from 'bench:inbox'
import { observeFrame } from 'bench:profile'
import { study } from 'bench:data'

const $ = (id) => document.getElementById(id)
const fmt = (n) => n.toLocaleString('en-US', { maximumFractionDigits: 2 })
const median = (a) => {
  const b = a.slice().sort((x, y) => x - y)
  return (b[(b.length - 1) >> 1] + b[b.length >> 1]) / 2
}
const el = (tag, text, cls = '') => {
  const node = document.createElement(tag)
  node.className = cls
  node.textContent = text
  return node
}
const names = [
  'Tune search shortcuts',
  'Fix export alignment',
  'Update release notes',
  'Review mobile layout',
  'Polish empty states',
  'Improve keyboard focus',
  'Test offline drafts',
  'Add contrast checks',
  'Review the handbook',
  'Simplify invite flow',
  'Trace slow requests',
  'Restore the last view'
]
const frame = $('frame')
const root = createRoot(frame)
const source = study.source.split('\n')
let session,
  selection = 12,
  sequence = 0,
  manual = true
$('version').textContent = study.version
const site = (at) => study.source.slice(0, at).split('\n').length
function mark(line = 0) {
  $('listing').replaceChildren(
    ...source.map((s, i) => {
      const row = el('div', s || ' ', line === i + 1 ? 'chosen' : '')
      row.prepend(el('i', String(i + 1)))
      return row
    })
  )
}
function appendSite(host, at, title, tail) {
  const line = site(at)
  const b = el('button', '', 'entry')
  b.append(el('b', 'L' + line), el('span', title), el('strong', tail))
  b.onclick = () => {
    mark(line)
    $('codes').open = true
    $('listing').querySelector('.chosen')?.scrollIntoView({ block: 'center' })
  }
  host.append(b)
}
function received({ updates, nodes, dropped }) {
  if (!updates.length) return
  const latest = updates.at(-1)
  const lists = latest.collections
  const filter = lists.find((c) => c.operation === 'filter')
  $('headline').textContent = filter ? fmt(filter.reused) : '0'
  $('of').textContent = ' / ' + fmt(filter?.input ?? selection)
  $('reused').textContent =
    filter?.reused === 0 ? 'Search or filter changed. Every issue was checked.' : 'Filter results reused'
  $('kind').textContent = manual ? 'Your edit' : 'Sample edit'
  $('stamp').textContent = 'Update ' + latest.revision
  $('count').textContent = fmt(nodes.length) + (dropped ? '+' : '')
  $('calcs').textContent = fmt(
    updates.reduce((n, u) => n + u.expressions.reduce((a, b) => a + b.count, 0), 0)
  )
  $('work').replaceChildren()
  for (const op of lists) {
    const row = el('div', '', 'workrow')
    const t = el('div', '', 'split')
    t.append(
      el('strong', op.operation === 'filter' ? 'Filter' : 'Sort keys'),
      el('span', fmt(op.evaluated) + ' evaluated')
    )
    const track = el('div', '', 'track')
    const bar = el('div', '', 'bar')
    bar.style.width = op.input ? (op.reused * 100) / op.input + '%' : '0'
    track.append(bar)
    row.append(t, track)
    $('work').append(row)
  }
  $('summary').textContent =
    updates.length > 1
      ? updates.length + ' updates grouped. Green shows reuse on the latest update.'
      : filter && lists.every((op) => op.evaluated === 0)
        ? 'No predicate or sort key ran. React may still need to update the visible rows.'
        : 'Green shows how many answers Frame reused while checking this list.'
  $('changes').replaceChildren()
  for (const { at, id, tag, changes } of nodes.slice(0, 60))
    appendSite($('changes'), at, tag + ' #' + id, changes.join(' + '))
  if (!nodes.length) $('changes').append(el('p', 'No marked DOM nodes changed.'))
  if (nodes.length > 60)
    $('changes').append(el('p', 'Showing 60 of ' + fmt(nodes.length) + (dropped ? '+' : '') + ' nodes.'))
  $('expressions').replaceChildren()
  for (const e of latest.expressions.slice().sort((a, b) => b.count - a.count || a.at - b.at))
    appendSite(
      $('expressions'),
      e.at,
      e.kind + ' · ' + study.source.slice(e.at, e.at + 29).split('\n')[0],
      fmt(e.count) + '×'
    )
  $('expr-info').textContent =
    'Recomputed ' +
    (latest.recomputed.join(', ') || 'no fields') +
    '. Select a row to see the Frame source.' +
    (dropped ? ' Some entries were omitted.' : '')
  $('simulate').disabled = !frame.querySelector('input[type=range]')
  manual = true
}
function example() {
  const slider = frame.querySelector('input[type=range]')
  if (!slider) return
  manual = false
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
  set.call(slider, +slider.value === 5 ? 1 : +slider.value + 1)
  slider.dispatchEvent(new Event('input', { bubbles: true }))
}
function restart() {
  session?.disconnect()
  session = observeFrame(frame, received)
  const App = configure({
    onProfile: session.onProfile,
    stylesheet: false,
    onError: (e) => {
      throw e
    }
  })
  const initial = Array.from({ length: selection }, (_, i) => ({
    id: i + 1,
    title: names[i % names.length] + (selection > 12 ? ' · ' + (i + 1) : ''),
    priority: ((i * 3) % 5) + 1,
    done: false
  }))
  flushSync(() => root.render(<App key={++sequence} initial={initial} />))
  frame.scrollTop = 0
  session.flush()
  mark()
  example()
}
$('simulate').onclick = example
$('restart').onclick = restart
$('size').onchange = () => {
  selection = Number($('size').value)
  restart()
}
window.addEventListener('pagehide', (e) => {
  if (!e.persisted) session?.disconnect()
})
restart()

const labels = {
  Frame: 'Frame 1.3 RC3',
  Previous: 'Frame 1.3 RC2',
  React: 'React',
  Compiler: 'React Compiler',
  CompilerMemo: 'Compiler + memo',
  Memo: 'React.memo',
  Subscribed: 'Per-row store'
}
const titles = {
  edit: 'Warm edit',
  mountMs: 'First mount',
  hydrateMs: 'Hydration',
  afterBytes: 'Used JS heap',
  gzip: 'Compressed JS'
}
const scopes = {
  edit: 'Microseconds per edit. Eight timed batches of 64 edits per trial.',
  mountMs:
    'Milliseconds from root creation to the layout effect. Scripts and input records are already loaded.',
  hydrateMs: 'Milliseconds to attach to the server markup and finish the first commit.',
  afterBytes:
    'Total V8 JavaScript heap after mounting and garbage collection, in MiB. Includes the harness and loaded code. Differences from before mount were noisy, sometimes negative.',
  gzip: 'Standalone JavaScript including React, compressed using gzip, in KiB. The Frame bundle includes its widget styles.'
}
const reports = study.reports
const primary = reports.advanced
function plot() {
  const n = 'Issues' + $('board-size').value
  const metric = $('metric').value
  $('board-size').disabled = metric === 'gzip'
  $('metric-note').textContent = scopes[metric]
  const data = []
  for (const label of ['Frame', 'Previous', 'Memo', 'Compiler', 'CompilerMemo', 'Subscribed']) {
    const raw =
      metric === 'edit'
        ? primary.timings[n][label].map(median)
        : metric === 'gzip'
          ? [primary.sizes[label]]
          : primary.startup[n][label][metric]
    const value = median(raw) / (metric === 'afterBytes' ? 1048576 : metric === 'gzip' ? 1024 : 1)
    data.push({ label, value })
  }
  const max = Math.max(...data.map((r) => r.value))
  $('chart').replaceChildren()
  const unit = { edit: 'µs', mountMs: 'ms', hydrateMs: 'ms', gzip: 'KiB', afterBytes: 'MiB' }[metric]
  for (const { label, value } of data) {
    const line = el('div', '', 'split')
    line.append(el('span', labels[label]), el('strong', fmt(value) + ' ' + unit))
    const bar = el('div', '', 'track')
    const fill = el('div', '', label === 'Frame' ? 'bar framecolor' : 'bar')
    fill.style.width = (100 * value) / max + '%'
    bar.append(fill)
    $('chart').append(line, bar)
  }
  $('chart-title').textContent = titles[metric]
}
const actions = {
  ChildCounter: 'Child counter',
  ConditionalCounter: 'Conditional label',
  ToggleSeat: 'Add or remove seat',
  Search: 'Search',
  Restore: 'Clear search',
  Sort: 'Reorder',
  Open: 'Open issue',
  Edit: 'Edit draft',
  RejectedSave: 'Submit invalid edit',
  Rollback: 'Roll back',
  Save: 'Submit edit',
  Confirm: 'Confirm edit',
  Bulk: 'Apply to all',
  BulkConfirm: 'Confirm all',
  Optimistic: 'Start saving'
}
function table(name) {
  const extra = name === 'layout' || name === 'frames'
  const relay = name === 'relay' || extra
  const data = extra ? reports.relay[name] : reports[name].timings
  const target = $(name)
  const rows = el('tbody', '')
  for (const [k, raw] of Object.entries(data)) {
    const tr = el('tr', '')
    tr.append(el('th', actions[k] ?? k))
    const keys = relay ? ['Frame', 'Previous', 'React', 'Release'] : ['Frame', 'Previous', 'React']
    const vals = keys.map((l) => median(raw[l].map(median)))
    vals.forEach((v) =>
      tr.append(el('td', fmt(v / (relay ? 1000 : 1)), v === Math.min(...vals) ? 'best' : ''))
    )
    rows.append(tr)
  }
  target.append(rows)
}
function directTable() {
  const { sizes, summary } = reports.direct
  const body = el('tbody', '')
  const columns = ['Direct', 'Current', 'Memo']
  for (const [label, read] of [
    ['Click · µs', (id) => summary.click[id].us],
    ['Slider · µs', (id) => summary.slider[id].us],
    ['Gzip · KiB', (id) => sizes[id].gzip / 1024]
  ]) {
    const row = el('tr', '')
    row.append(el('th', label))
    const values = columns.map(read)
    for (const value of values)
      row.append(el('td', fmt(value), value === Math.min(...values) ? 'best' : ''))
    body.append(row)
  }
  $('direct').append(body)
}
function checks() {
  const all = Object.values(reports.budgets).flat()
  const alerts = all.filter((r) => r.failed)
  const name = (r) => {
    const subject = actions[r.name] ?? r.name.replace(/^Issues(\d+)$/, '$1 rows')
    return (
      subject +
      ' · ' +
      { hydrateMs: 'hydration', mountMs: 'mount', afterBytes: 'heap', editUs: 'update', gzip: 'gzip' }[
        r.unit
      ]
    )
  }
  $('checks-title').textContent =
    alerts.length + ' of ' + all.length + ' comparisons with RC2 flagged for review'
  $('checks').textContent = alerts.length
    ? alerts
        .map(
          (r) =>
            name(r) +
            ' rose ' +
            fmt(100 * r.delta) +
            '%' +
            (r.unit === 'gzip' ? '' : ' and was higher in ' + r.slower + ' of 5 trials') +
            '.'
        )
        .join(' ')
    : 'No thresholds crossed.'
  const cold = reports['hydration-check'].summary
  const { summary: warm, initialWork } = reports['hydration-series']
  const comparison = ({ Frame, Previous }) =>
    fmt(Frame) + ' ms for RC3 and ' + fmt(Previous) + ' ms for RC2'
  $('repeat').textContent =
    'On the 500-row board, 12 additional pairs of fresh pages took ' +
    comparison(cold.hydrateMs) +
    ' by median. RC3 took longer in ' +
    cold.hydrateMs.slower +
    ' of 12 pairs. Renderer CPU time was ' +
    comparison(cold.threadCpuMs) +
    '. The chart keeps the original five trials.'
  $('other-sizes').textContent = [100, 1000]
    .map((n) => {
      const sample = reports['hydration-check-' + n].summary.hydrateMs
      return (
        'At ' +
        fmt(n) +
        ' rows, the fresh-page medians were ' +
        comparison(sample) +
        '. RC3 took longer in ' +
        sample.slower +
        ' of 12 pairs.'
      )
    })
    .join(' ')
  $('series').textContent =
    'With 500 rows and both builds warmed in each page, 24 pairs across six pages took ' +
    comparison(warm.hydrateMs) +
    '. Each run attached to a new copy of the server HTML. In a separate check, reads of the original issue titles fell from ' +
    fmt(initialWork.Previous.titleReads) +
    ' to ' +
    fmt(initialWork.Frame.titleReads) +
    '. Both builds reported all four user edits.'
}
if (primary) {
  $('board-size').onchange = $('metric').onchange = plot
  $('numbers').onclick = () => switchView(true)
  $('live').onclick = () => switchView(false)
  $('download').onclick = () => {
    const a = document.createElement('a')
    a.href = URL.createObjectURL(
      new Blob([JSON.stringify(reports, null, 2)], { type: 'application/json' })
    )
    a.download = 'Frame-1.3-RC3-measurements.json'
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 3000)
  }
  $('engine').textContent =
    'Chromium ' + primary.version + ' · React ' + primary.react + ' · Compiler ' + primary.compiler
  plot()
  directTable()
  checks()
  const restore = (id) => reports.dom.dom[id].find((r) => r.query === 'fr-10').changes.Restore
  const current = restore('Frame')
  const prior = restore('Release')
  $('churn').textContent =
    'Clearing “fr-10” revealed ' +
    fmt(current.visibleAfter - current.visibleBefore) +
    ' rows. RC3 created ' +
    fmt(current.added) +
    ' new rows and ' +
    fmt(current.insertedElements) +
    ' elements. The original app created ' +
    fmt(prior.insertedElements) +
    ' elements. The new interface keeps up to 1,000 rows in memory while filtered.'
  const heap = (id) =>
    fmt(median(reports.memory.retention[id].map((row) => row.filtered.heapBytes)) / 1048576)
  $('memory').textContent =
    'With 11 matches, the page used ' +
    heap('Frame') +
    ' MiB of JavaScript heap in RC3 and ' +
    heap('Release') +
    ' MiB in the original RC2 app. These medians come from three fresh pages per app after garbage collection. Native DOM memory is excluded.'
  $('identical').textContent =
    reports.relay.documentSha256.Frame === reports.relay.documentSha256.Previous
      ? 'The two SDKs generated byte-identical Relay pages with the new host. Differences between the first two columns show timing variability.'
      : 'Use the first two columns to compare SDKs with the same host.'
  const early = reports['relay-retained'].layout.Restore
  const ms = (id) => fmt(median(early[id].map(median)) / 1000)
  $('earlier').textContent =
    'In the earlier trial, retaining rows alone took ' +
    ms('Frame') +
    ' ms to clear search through layout, versus ' +
    ms('Release') +
    ' ms in the original app. RC3 also lets the browser defer offscreen row contents on wide screens. Raw JSON includes both runs.'
  for (const name of ['relay', 'layout', 'frames', 'saves', 'counters']) table(name)
} else $('numbers').disabled = true
function switchView(results) {
  $('workspace').hidden = results
  $('report').hidden = !results
  $('live').setAttribute('aria-pressed', String(!results))
  $('numbers').setAttribute('aria-pressed', String(results))
}
