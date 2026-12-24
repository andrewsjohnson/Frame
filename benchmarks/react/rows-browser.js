const $ = (id) => document.getElementById(id)
const sizes = [...document.querySelectorAll('[data-size]')]
const names = { chromium: 'Chromium', firefox: 'Firefox', webkit: 'WebKit', device: 'This device' }
const labels = { Frame: 'Frame ' + lab.report.frame, Memo: 'React.memo', Previous: 'Frame ' + lab.report.baseline, React: 'React' }
const reports = lab.results
let size = 500
let running = false
let stop = false
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const number = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 })
const fmt = (n) => (n > 0 ? number.format(n) : '< resolution')
const samples = () => reports[$('engine').value]?.timings['Issues' + size]
const selected = () => [...$('engine').options].some((o) => o.value === $('engine').value && !o.disabled)
const element = (tag, text, cls) => {
  const el = document.createElement(tag)
  if (text != null) el.textContent = text
  if (cls) el.className = cls
  return el
}
function showSeries() {
  const body = $('series')
  body.replaceChildren()
  for (const [engine, report] of Object.entries(lab.series)) {
    const data = report.timings['Issues' + size]
    if (!data) continue
    const frame = data.Frame.map(median)
    const memo = data.Memo.map(median)
    const f = median(frame)
    const m = median(memo)
    const row = element('tr')
    const label = element('th', names[engine])
    label.scope = 'row'
    row.append(label, element('td', fmt(f)), element('td', fmt(m)))
    const wins = frame.filter((v, i) => v < memo[i]).length
    row.append(element('td', f && m ? (m / f).toFixed(2) + '×' : '—'))
    row.append(element('td', wins + '/' + frame.length))
    body.append(row)
  }
  $('batchTitle').textContent = 'Timing 64 edits together · ' + size + ' rows'
  $('crosscheck').hidden = !body.children.length
}
function draw() {
  showSeries()
  const engine = $('engine')
  const previous = engine.value
  engine.replaceChildren()
  for (const [name, report] of Object.entries(reports)) {
    if (report.timings['Issues' + size]) engine.add(new Option(names[name], name))
  }
  if ([...engine.options].some((o) => o.value === previous)) engine.value = previous
  for (const control of sizes)
    control.setAttribute('aria-pressed', String(size === +control.dataset.size))
  engine.disabled = running || engine.options.length === 0
  $('save').hidden = !selected()
  $('bars').replaceChildren()
  $('dots').replaceChildren()
  $('trials').replaceChildren()
  $('source').textContent = ''
  $('progress').textContent = ''
  if (!samples()) {
    $('ratio').textContent = '—'
    $('outcome').textContent = ''
    $('note').textContent = 'Run the test to collect five trials.'
    $('bars').textContent = 'Ready to measure ' + size + ' rows on this device.'
    return
  }
  const report = reports[engine.value]
  const trials = Object.fromEntries(Object.entries(samples()).map(([id, raw]) => [id, raw.map(median)]))
  const scores = Object.fromEntries(Object.entries(trials).map(([id, raw]) => [id, median(raw)]))
  const max = Math.max(1, ...Object.values(scores))
  for (const [id, name] of Object.entries(labels)) {
    const line = element('div', null, 'metric')
    line.append(element('span', name), element('strong', fmt(scores[id]) + ' µs'))
    const track = element('div', null, 'track')
    const fill = element('div', null, 'fill ' + id)
    fill.style.width = (scores[id] * 100) / max + '%'
    track.append(fill)
    $('bars').append(line, track)
  }
  let wins = 0
  for (let i = 0; i < report.rounds; i++) {
    const row = element('tr')
    const first = element('th', i + 1)
    first.scope = 'row'
    row.append(first)
    for (const id of Object.keys(labels)) row.append(element('td', fmt(trials[id][i])))
    $('trials').append(row)
    const won = trials.Frame[i] < trials.Memo[i]
    if (won) wins++
    $('dots').append(element('i', null, won ? 'win' : 'loss'))
  }
  const ratio = scores.Memo / scores.Frame
  const valid = scores.Frame > 0 && scores.Memo > 0
  $('ratio').textContent = valid ? ratio.toFixed(2) + '×' : '—'
  const delta = Math.round((1 - scores.Frame / scores.Memo) * 100)
  $('note').textContent = !valid
    ? 'The timer could not resolve this comparison. Try a larger list or another browser.'
    : delta === 0
      ? 'The two medians were within 0.5% for ' + size + ' rows.'
      : 'With ' + size + ' rows, Frame took ' + Math.abs(delta) +
        '% ' + (delta > 0 ? 'less' : 'more') + ' time per edit than React.memo.'
  $('outcome').textContent = valid
    ? 'Frame led in ' + wins + ' of ' + report.rounds + ' trials'
    : 'Timing inconclusive'
  $('source').textContent =
    (engine.value === 'device' ? 'This device' : names[engine.value] + ' ' + report.version) +
    ' · ' +
    report.edits * report.batches * report.rounds +
    ' edits per version'
}
function controls(busy) {
  running = busy
  for (const control of sizes) control.disabled = busy
  $('engine').disabled = busy || !$('engine').options.length
  $('run').querySelector('span').textContent = busy ? 'Stop test' : 'Run on this device'
  $('run').querySelector('svg').style.visibility = busy ? 'hidden' : 'visible'
  $('save').disabled = busy
}
function guard() {
  if (stop) throw Error('Run stopped. Partial results discarded.')
  if (document.hidden) throw Error('The page was hidden. Keep it visible and run again.')
}
function stopOnEscape(e) {
  if (running && e.key === 'Escape') stop = true
}
window.addEventListener('keydown', stopOnEscape)
async function trial(index, report) {
  const frame = document.createElement('iframe')
  frame.setAttribute('aria-hidden', 'true')
  frame.title = 'Benchmark test page'
  frame.tabIndex = -1
  try {
    // Firefox can replace the initial blank document on the next task.
    // Create the mounts only after the new document has finished loading.
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(Error('The test page could not load.')), 15000)
      frame.onload = () => {
        clearTimeout(timeout)
        resolve()
      }
      frame.srcdoc = '<!doctype html><html><head></head><body></body></html>'
      document.body.append(frame)
    })
    guard()
    const doc = frame.contentDocument
    const win = frame.contentWindow
    win.addEventListener('keydown', stopOnEscape)
    let failure
    win.addEventListener('error', (e) => {
      failure = e.error || Error(e.message)
    })
    for (const id of lab.labels) {
      const section = doc.createElement('section')
      section.id = id
      doc.body.append(section)
    }
    const script = doc.createElement('script')
    script.textContent =
      '(' + lab.setup + ')(' + size + ');window.measure=(' + lab.measure + ');\n' + lab.script
    doc.body.append(script)
    const ready = performance.now()
    while (!lab.labels.every((id) => doc.querySelector('#' + id + ' input'))) {
      guard()
      if (failure) throw failure
      if (performance.now() - ready > 30000) throw Error('The browser could not start the benchmark.')
      await pause(20)
    }
    // Activate the browsing context first. In Firefox the initial focus
    // can otherwise stop at the frame before reaching the requested checkbox.
    frame.focus({ preventScroll: true })
    const { warmup, batches, edits, rounds } = report
    const group = report.timings['Issues' + size]
    const n = lab.labels.length
    for (let batch = 0; batch < warmup + batches; batch++) {
      await pause(5)
      guard()
      $('progress').textContent =
        'Trial ' +
        (index + 1) +
        ' of ' +
        rounds +
        ' · ' +
        (batch < warmup ? 'Warming up' : 'Batch ' + (batch - warmup + 1) + ' of ' + batches) +
        ' · Esc to stop'
      for (let k = 0; k < n; k++) {
        const at = (batch + k + index) % n
        const label = lab.labels[index % 2 ? n - at - 1 : at]
        const stats = await win.measure({ label, edits, start: batch * edits })
        if (failure) throw failure
        if (batch >= warmup) group[label][index].push(stats['Issues' + size])
      }
    }
  } finally {
    frame.remove()
  }
}
async function run() {
  if (running) {
    stop = true
    return
  }
  stop = false
  controls(true)
  $('source').textContent = ''
  $('progress').textContent = 'Preparing the boards…'
  const key = 'Issues' + size
  const data = Object.fromEntries(
    lab.labels.map((id) => [id, Array.from({ length: lab.report.rounds }, () => [])])
  )
  const report = { ...lab.report, engine: 'device', timings: { [key]: data }, source: 'offline HTML' }
  try {
    for (let i = 0; i < report.rounds; i++) {
      guard()
      await trial(i, report)
    }
    guard()
    report.timings = { ...reports.device?.timings, ...report.timings }
    reports.device = report
    draw()
    $('engine').value = 'device'
    draw()
    $('progress').textContent = 'Completed · '
  } catch (e) {
    $('progress').textContent = e.message || 'Run interrupted. No results saved.'
  } finally {
    controls(false)
    $('run').focus({ preventScroll: true })
  }
}
$('versions').textContent = 'Frame ' + lab.report.frame + ' · React ' + lab.report.react
$('engine').addEventListener('change', draw)
for (const btn of sizes)
  btn.addEventListener('click', () => {
    size = Number(btn.dataset.size)
    draw()
  })
$('save').addEventListener('click', () => {
  const file = new Blob([JSON.stringify(reports[$('engine').value], null, 2)], {
    type: 'application/json'
  })
  const a = element('a')
  a.download = 'frame-rows-' + $('engine').value + '.json'
  a.href = URL.createObjectURL(file)
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
})
$('run').addEventListener('click', run)
draw()
