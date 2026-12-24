// Use the same pinned production React for every board, including the server.
// The Babel plugin is a build dependency only. Runtime code is bundled by esbuild.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { gzipSync } from 'node:zlib'
import { transformSync } from '@babel/core'
import reactCompiler from 'babel-plugin-react-compiler'
import { transform } from 'esbuild'
import { compile } from '../../frame/src/check.mjs'
import { emitReact } from '../../frame/src/web.mjs'
import { engine, launch } from './browser.mjs'
import { bundle, median, previousCompiler } from './harness.mjs'

process.chdir(fileURLToPath(new URL('.', import.meta.url)))
process.env.NODE_ENV = 'production'
const { createElement } = await import('react')
const { renderToString } = await import('react-dom/server')
const read = (name) => readFileSync(name, 'utf8')
const version = (name) => JSON.parse(read(name + '/package.json')).version
const smoke = process.argv.includes('--smoke')
const series = process.argv.includes('--hydration-series')
const extraSizes = process.argv.includes('--check-hydration-sizes')
// Separate, fixed-size replication. Do not pool these with the exploratory pairs.
const replicate = process.argv.includes('--verify-cold')
if (replicate && (smoke || series || extraSizes || process.argv.includes('--check-hydration')))
  throw Error('Run --verify-cold separately')
const focused = replicate || series || extraSizes || process.argv.includes('--check-hydration')
const direct = process.argv.includes('--direct')
if (direct && focused) throw Error('Use --direct with the board comparison or --smoke')
if (series && extraSizes) throw Error('Run the warm series separately')
// Only the isolated Chromium diagnostic emits marks. The ordinary benchmark
// keeps its original timer, bundles and registration of layout effects.
const threadClock = focused && engine === 'chromium'
const beginMark = 'frame.hydration.begin'
const endMark = 'frame.hydration.end'
const rounds = smoke ? 1 : 5
const warmup = smoke ? 0 : 3
const batches = smoke ? 1 : 8
const edits = smoke ? 4 : 64
const sizes = [100, 500, 1000]
const tsx = read('Issues.tsx')
const transforms = {}
const compiled = transformSync(tsx, {
  filename: 'Issues.tsx',
  babelrc: false,
  configFile: false,
  parserOpts: { plugins: ['typescript', 'jsx'] },
  plugins: [
    [
      reactCompiler,
      {
        target: '19',
        panicThreshold: 'all_errors',
        logger: {
          logEvent(_, event) {
            if (event.kind === 'CompileSuccess') {
              const { fnName, memoSlots, memoBlocks } = event
              transforms[fnName] = { memoSlots, memoBlocks }
            }
          }
        }
      }
    ]
  ]
}).code
assert.match(compiled, /from ['"]react\/compiler-runtime['"]/)
for (const name of ['Issues', 'IssueRow', 'MemoIssues']) {
  assert.ok(transforms[name]?.memoSlots > 0, 'React Compiler skipped ' + name)
}
assert.equal(version('node_modules/react'), version('node_modules/react-dom'))
const code = {
  frame: emitReact(compile(read('Issues.frame'))),
  react: tsx,
  compiled,
  subscribed: read('SubscribedIssues.tsx')
}
const targets = {
  Frame: ['frame', 'default'],
  Memo: ['react', 'MemoIssues'],
  Compiler: ['compiled', 'default'],
  CompilerMemo: ['compiled', 'MemoIssues'],
  Subscribed: ['subscribed', 'default']
}
if (direct) {
  // Exercise the same Frame source, production React and transaction
  // checks. A fallback must never be timed as specialized Direct output.
  code.direct = emitReact(compile(read('Issues.frame')), { direct: true })
  assert.match(code.direct, /function DirectFrame/)
  targets.Direct = ['direct', 'default']
}
// The archived reference may have been measured in different conditions.
// Load the trusted previous compiler into the same trial when available.
const previous = process.env.FRAME_ADVANCED_REFERENCE ? null : await previousCompiler()
if (previous) {
  code.previous = previous.build(read('Issues.frame'))
  targets.Previous = ['previous', 'default']
}
const labels = Object.keys(targets)
const report = {
  frame: version('../../frame'),
  ...(previous && { baseline: previous.version }),
  node: process.version,
  react: version('node_modules/react'),
  compiler: version('node_modules/babel-plugin-react-compiler'),
  babel: version('node_modules/@babel/core'),
  transforms,
  engine,
  rounds,
  warmup,
  batches,
  edits,
  sizes: {},
  timings: {},
  startup: {}
}

// Render each target's own server output. Only the TS/JSX lowering is done
// here, after the Frame / React compiler steps. Node resolves React locally.
async function serverViews() {
  const tmp = mkdtempSync('verify-server-')
  const modules = {}
  try {
    for (const [id, source] of Object.entries(code)) {
      const path = tmp + '/' + id + '.mjs'
      const result = await transform(source, { loader: 'tsx', jsx: 'automatic', format: 'esm' })
      writeFileSync(path, result.code)
      modules[id] = await import(pathToFileURL(path))
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
  return (label, initial) => {
    const [id, name] = targets[label]
    return renderToString(createElement(modules[id][name], { initial }))
  }
}
const render = await serverViews()
const startup = {}
const imports = (label, local) => {
  const [id, name] = targets[label]
  return 'import {' + name + ' as ' + local + '} from "bench:' + id + '"'
}
for (const label of labels) {
  const mount = `
    import { createRoot } from 'react-dom/client'
    ${imports(label, 'App')}
    createRoot(document.getElementById('root')).render(<App initial={window.rows}/>)
  `
  report.sizes[label] = gzipSync((await bundle(code, mount)).contents, { level: 9 }).length
  startup[label] = (
    await bundle(
      code,
      `
    import { useLayoutEffect, useEffect } from 'react'
    import { createRoot, hydrateRoot } from 'react-dom/client'
    ${imports(label, 'App')}
    window.start = hydrate => new Promise(resolve => {
      let ms
      function Probe() {
        useLayoutEffect(() => { ms = performance.now() - start${threadClock ? '; performance.mark("' + endMark + '")' : ''} }, [])
        // This callback lets subscriptions settle before collecting memory.
        useEffect(() => resolve(ms), [])
        return <App initial={window.rows}/>
      }
      const el = document.getElementById('root')
      const options = { onRecoverableError: error => console.error(error.message) }
      ${threadClock ? 'performance.mark("' + beginMark + '")' : ''}
      const start = performance.now()
      if (hydrate) hydrateRoot(el, <Probe/>, options)
      else createRoot(el, options).render(<Probe/>)
    })
  `
    )
  ).text
}
const together = (
  await bundle(
    code,
    `
  import { createRoot } from 'react-dom/client'
  import { useEffect } from 'react'
  ${labels.map((label) => imports(label, label)).join('\n')}
  const apps = { ${labels.join(',')} }
  window.ready = 0
  function Board({ App }) {
    useEffect(() => { window.ready++ }, [])
    return <App initial={window.rows}/>
  }
  for (const id of window.order) {
    createRoot(document.getElementById(id)).render(<Board App={apps[id]}/>)
  }
`
  )
).text

function issues(n) {
  return Array.from({ length: n }, (_, i) => ({
    id: 101 + i * 7,
    title: ['Improve keyboard shortcuts', 'Review offline mode', 'Polish editor'][i % 3],
    closed: i % 4 === 0
  }))
}

// Playwright runs this function in the page. Keep references across batches,
// and for hydrateRoot, all the way from the original parsed server markup.
async function exercise({ label, n, start, edits }) {
  const root = document.getElementById(label)
  const state = (window.boards[label] ??= {
    heading: root.querySelector('h2'),
    boxes: [...root.querySelectorAll('input')],
    expected: window.rows.map((issue) => issue.closed)
  })
  const { heading, boxes, expected } = state
  if (boxes.length !== n) throw Error('Wrong number of rows ' + label)
  function verify() {
    const inputs = root.querySelectorAll('input')
    if (inputs.length !== n || document.activeElement !== boxes[0]) throw Error('Lost row or focus')
    if (!heading.isConnected || heading.textContent !== expected.filter((v) => !v).length + ' open')
      throw Error('Incorrect heading ' + label)
    for (let i = 0; i < n; i++) {
      const r = window.rows[i]
      const text = inputs[i].closest('div').querySelector('span').textContent
      if (
        inputs[i] !== boxes[i] ||
        inputs[i].checked !== expected[i] ||
        text !== '#' + r.id + ' ' + r.title
      )
        throw Error('Wrong issue or remount ' + label + ' at ' + i)
    }
  }
  boxes[0].focus({ preventScroll: true })
  verify()
  let open = expected.filter((closed) => !closed).length
  const before = performance.now()
  for (let i = 0; i < edits; i++) {
    // 41 is coprime to 99, 499 and 999. Leave the first row focused.
    const k = 1 + ((n - 2 + (start + i) * 41) % (n - 1))
    boxes[k].click()
    await Promise.resolve()
    open += expected[k] ? 1 : -1
    expected[k] = !expected[k]
    if (boxes[k].checked !== expected[k] || heading.textContent !== open + ' open')
      throw Error('Stale issue state ' + label)
  }
  const elapsed = performance.now() - before
  verify()
  return (elapsed * 1000) / edits
}

function order(trial, batch = 0) {
  // Rotate by trial and batch, reversing direction on alternate batches.
  // Rotate all participants including the optional previous compiler.
  const dir = batch % 2 ? -1 : 1
  return labels.map((_, k) => labels[(trial + batch + dir * k + labels.length) % labels.length])
}

async function withPage(browser, html, rows, fn) {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text())
  })
  try {
    await page.setContent('<!doctype html>' + html)
    await page.evaluate((rows) => {
      window.boards = {}
      window.rows = Object.freeze(rows.map((row) => Object.freeze(row)))
    }, rows)
    await fn(page)
    assert.deepEqual(errors, [])
  } finally {
    await page.close()
  }
}

async function heap(cdp) {
  await cdp.send('HeapProfiler.collectGarbage')
  return (await cdp.send('Runtime.getHeapUsage')).usedSize
}

// User Timing marks carry both a monotonic timestamp (ts) and a CPU
// timestamp for the thread that emitted the mark (tts), in microseconds.
// Read both from the very same interval, excluding CDP round trips.
async function traceHydration(page, measure, output) {
  const cdp = await page.context().newCDPSession(page)
  const marks = []
  cdp.on('Tracing.dataCollected', ({ value }) => {
    for (const event of value)
      if (event.cat === 'blink.user_timing' && (event.name === beginMark || event.name === endMark))
        marks.push(event)
  })
  await cdp.send('Tracing.start', {
    categories: '-*,blink.user_timing',
    transferMode: 'ReportEvents'
  })
  let ms
  try {
    ms = await measure()
  } finally {
    const done = once(cdp, 'Tracing.tracingComplete')
    await cdp.send('Tracing.end')
    const [status] = await done
    await cdp.detach()
    assert.ok(!status.dataLossOccurred, 'Incomplete hydration trace')
  }
  assert.deepEqual(
    marks.map((m) => m.name),
    [beginMark, endMark],
    'Missing or duplicate hydration marks'
  )
  const [start, end] = marks
  assert.ok(start.pid === end.pid && start.tid === end.tid, 'Hydration marks changed threads')
  output.traceWallMs = (end.ts - start.ts) / 1000
  output.threadCpuMs = (end.tts - start.tts) / 1000
  for (const value of [output.traceWallMs, output.threadCpuMs])
    assert.ok(Number.isFinite(value) && value > 0, 'Chromium did not provide usable hydration clocks')
  return ms
}

async function rememberBoard(page) {
  await page.evaluate((checkFocus) => {
    window.boards.root = {
      heading: document.querySelector('h2'),
      boxes: [...document.querySelectorAll('input')],
      expected: window.rows.map((row) => row.closed)
    }
    if (checkFocus) window.boards.root.boxes[0].focus({ preventScroll: true })
  }, focused)
}

async function measureCommit(page, hydrate, output) {
  const measure = () =>
    page.evaluate(async (hydrate) => {
      let deadline
      try {
        return await Promise.race([
          window.start(hydrate),
          new Promise((_, reject) => {
            deadline = setTimeout(() => reject(Error('No React commit within 30 seconds')), 30000)
          })
        ])
      } finally {
        clearTimeout(deadline)
      }
    }, hydrate)
  const ms = threadClock ? await traceHydration(page, measure, output) : await measure()
  if (focused)
    assert.ok(
      await page.evaluate(() => document.activeElement === window.boards.root.boxes[0]),
      'Hydration lost the focused server input'
    )
  assert.ok(Number.isFinite(ms) && ms >= 0)
  return ms
}

async function cold(browser, label, rows, html, output) {
  const hydrate = html !== ''
  await withPage(browser, '<main id="root">' + html + '</main>', rows, async (page) => {
    if (hydrate) {
      await rememberBoard(page)
    }
    await page.addScriptTag({ content: startup[label] })
    const cdp = !hydrate && engine === 'chromium' ? await page.context().newCDPSession(page) : null
    const before = cdp ? await heap(cdp) : null
    const ms = await measureCommit(page, hydrate, output)
    output[hydrate ? 'hydrateMs' : 'mountMs'].push(ms)
    if (cdp) {
      const after = await heap(cdp)
      output.heapBytes.push(after - before)
      output.beforeBytes.push(before)
      output.afterBytes.push(after)
    }
    await page.evaluate(exercise, { label: 'root', n: rows.length, start: 0, edits: 4 })
  })
}

async function warm(browser, rows, trial, output) {
  const n = rows.length
  const html = labels.map((label) => '<main id="' + label + '"></main>').join('')
  await withPage(browser, html, rows, async (page) => {
    await page.evaluate((order) => {
      window.order = order
    }, order(trial))
    await page.addScriptTag({ content: together })
    await page.waitForFunction(() => window.ready === window.order.length)
    for (let batch = 0; batch < warmup + batches; batch++) {
      for (const label of order(trial, batch)) {
        const start = (trial * (warmup + batches) + batch) * edits
        const us = await page.evaluate(exercise, { label, n, start, edits })
        if (batch >= warmup) output[label][trial].push(us)
      }
    }
  })
}

// Paired differences keep same-round observations together. Show the two
// start orders separately as a check for a systematic first-page effect.
function pairedStats(pairs, key) {
  const changes = pairs.map((p) => p[key].Frame - p[key].Previous)
  return {
    Frame: median(pairs.map((p) => p[key].Frame)),
    Previous: median(pairs.map((p) => p[key].Previous)),
    slower: changes.filter((x) => x > 0).length,
    medianDeltaMs: median(changes),
    deltaByFirstMs: Object.fromEntries(
      ['Frame', 'Previous'].map((label) => [
        label,
        median(changes.filter((_, i) => pairs[i].order[0] === label))
      ])
    )
  }
}

// A separate real hydration makes the startup work count independent of
// scheduling. Accessors and profiling are never present in timing samples.
async function hydrationWork(browser, label, rows, html) {
  const client = await bundle(
    code,
    `
    import { useEffect } from 'react'
    import { hydrateRoot } from 'react-dom/client'
    import { configure } from 'bench:${targets[label][0]}'
    const work = window.work = { titleReads: 0, updates: 0 }
    const initial = Object.freeze(window.rows.map(row => Object.freeze({
      ...row, get title() { work.titleReads++; return row.title }
    })))
    const Issues = configure({ onProfile() { work.updates++ } })
    function Probe() {
      useEffect(() => { window.ready = true }, [])
      return <Issues initial={initial}/>
    }
    const el = document.getElementById('root')
    hydrateRoot(el,<Probe/>,{ onRecoverableError: e => console.error(e.message) })
  `
  )
  let result
  await withPage(browser, '<main id="root">' + html + '</main>', rows, async (page) => {
    await rememberBoard(page)
    await page.addScriptTag({ content: client.text })
    await page.waitForFunction(() => window.ready === true)
    assert.ok(await page.evaluate(() => document.activeElement === window.boards.root.boxes[0]))
    const counts = await page.evaluate(() => window.work)
    await page.evaluate(exercise, { label: 'root', n: rows.length, start: 0, edits: 4 })
    const total = await page.evaluate(() => window.work.updates)
    result = { ...counts, editUpdates: total - counts.updates }
    assert.equal(result.editUpdates, 4, 'Profiler missed an edit')
  })
  return result
}

// Investigate a noisy startup result without overwriting the five-trial
// comparison. Every pair reverses the previous pair's start order. Use the
// same cold() path and the same post-hydration identity and behavior checks.
async function checkHydration(browser, n = 500) {
  assert.ok(previous, 'Set FRAME_BASELINE and unset FRAME_ADVANCED_REFERENCE')
  const rows = issues(n)
  const html = { Frame: render('Frame', rows), Previous: render('Previous', rows) }
  assert.equal(html.Frame, html.Previous, 'Hydration comparison needs identical server HTML')
  const sample = {
    frame: report.frame,
    baseline: report.baseline,
    engine,
    version: report.version,
    react: report.react,
    node: report.node,
    rows: rows.length,
    metric: 'hydrateMs',
    identicalMarkup: true,
    focusBeforeHydration: true,
    threadClock: threadClock ? 'blink.user_timing.tts' : null,
    pairs: []
  }
  async function compare(i, measure) {
    const order = i % 2 ? ['Previous', 'Frame'] : ['Frame', 'Previous']
    const pair = { order, timings: {}, ...(threadClock && { traceWallMs: {}, threadCpuMs: {} }) }
    for (const label of order) {
      const output = { hydrateMs: [] }
      await measure(label, output)
      pair.timings[label] = output.hydrateMs[0]
      assert.ok(pair.timings[label] > 0, 'Inconclusive hydration timing')
      if (threadClock) {
        pair.traceWallMs[label] = output.traceWallMs
        pair.threadCpuMs[label] = output.threadCpuMs
      }
    }
    return pair
  }
  if (series) {
    // Keep the renderer and React instance warm. Each repetition gets a
    // fresh container, freshly parsed server DOM and a new React root.
    sample.pages = smoke ? 1 : 6
    sample.warmupPairsPerPage = smoke ? 0 : 2
    sample.measuredPairsPerPage = smoke ? 2 : 4
    sample.warmup = []
    const script = (
      await bundle(
        code,
        `
      import { useLayoutEffect, useEffect } from 'react'
      import { hydrateRoot } from 'react-dom/client'
      ${imports('Frame', 'Frame')}
      ${imports('Previous', 'Previous')}
      window.prepare = (label, html) => {
        const App = label === 'Frame' ? Frame : Previous
        const el = document.createElement('main')
        el.id = 'root'
        el.innerHTML = html
        document.body.append(el)
        window.start = () => new Promise(resolve => {
          let ms
          function Probe() {
            useLayoutEffect(() => {
              ms = performance.now() - start
              ${threadClock ? 'performance.mark("' + endMark + '")' : ''}
            }, [])
            useEffect(() => resolve(ms), [])
            return <App initial={window.rows}/>
          }
          const options = { onRecoverableError: error => console.error(error.message) }
          ${threadClock ? 'performance.mark("' + beginMark + '")' : ''}
          const start = performance.now()
          const root = hydrateRoot(el, <Probe/>, options)
          window.dispose = () => {
            root.unmount()
            el.remove()
            delete window.boards.root
            delete window.start
            delete window.dispose
          }
        })
      }
    `
      )
    ).text
    for (let index = 0; index < sample.pages; index++) {
      await withPage(browser, '<body></body>', rows, async (page) => {
        await page.addScriptTag({ content: script })
        for (let i = 0; i < sample.warmupPairsPerPage + sample.measuredPairsPerPage; i++) {
          const pair = await compare(index + i, async (label, output) => {
            await page.evaluate(([label, html]) => window.prepare(label, html), [label, html[label]])
            await rememberBoard(page)
            output.hydrateMs.push(await measureCommit(page, true, output))
            await page.evaluate(exercise, { label: 'root', n: rows.length, start: 0, edits: 4 })
            await page.evaluate(() => window.dispose())
          })
          const records = i < sample.warmupPairsPerPage ? sample.warmup : sample.pairs
          records.push({ page: index + 1, ...pair })
        }
      })
    }
  } else {
    for (let i = 0; i < (smoke ? 2 : replicate ? 48 : 12); i++)
      sample.pairs.push(
        await compare(i, (label, output) => cold(browser, label, rows, html[label], output))
      )
  }
  if (series) {
    sample.initialWork = {}
    for (const id of ['Frame', 'Previous'])
      sample.initialWork[id] = await hydrationWork(browser, id, rows, html[id])
    console.log(engine, 'untimed hydration work', sample.initialWork)
    assert.deepEqual(sample.initialWork.Frame, { titleReads: rows.length, updates: 0, editUpdates: 4 })
  }
  sample.summary = { hydrateMs: pairedStats(sample.pairs, 'timings') }
  if (threadClock) sample.summary.threadCpuMs = pairedStats(sample.pairs, 'threadCpuMs')
  if (smoke) {
    console.log(
      engine,
      n + '-row hydration checks passed in both orders',
      threadClock ? 'with CPU timestamps' : 'with wall clock only'
    )
    return
  }
  console.log(engine, n + ' rows, hydration', sample.pairs.length, 'pairs', sample.summary)
  const kind = replicate ? 'cold-' + n : series ? 'series' : n === 500 ? 'check' : 'check-' + n
  writeFileSync(
    'results-hydration-' + kind + '-' + engine + '.json',
    JSON.stringify(sample, null, 2) + '\n'
  )
}
const browser = await launch()
report.version = browser.version()
try {
  if (replicate) {
    for (const n of sizes) await checkHydration(browser, n)
  } else if (extraSizes) {
    for (const n of [100, 1000]) await checkHydration(browser, n)
  } else if (focused) await checkHydration(browser)
  else
    for (const n of sizes) {
      const rows = issues(n)
      const key = 'Issues' + n
      const times = (report.timings[key] = {})
      const initial = (report.startup[key] = {})
      const html = {}
      for (const label of labels) {
        html[label] = render(label, rows)
        assert.equal(html[label].match(/<input\b/g)?.length, n)
        times[label] = Array.from({ length: rounds }, () => [])
        initial[label] = { mountMs: [], hydrateMs: [], heapBytes: [], beforeBytes: [], afterBytes: [] }
      }
      for (let trial = 0; trial < rounds; trial++) {
        await warm(browser, rows, trial, times)
        // Exercise all three board sizes in smoke mode. Run the heavier
        // per-variant mount, heap and hydration checks on the largest board.
        if (!smoke || n === sizes.at(-1)) {
          for (const label of order(trial)) {
            for (const markup of trial % 2 ? [html[label], ''] : ['', html[label]]) {
              await cold(browser, label, rows, markup, initial[label])
            }
          }
        }
        console.log(engine, key, 'passed, trial', trial + 1)
      }
      if (!smoke) {
        const show = (xs) => (xs.length ? +median(xs).toFixed(2) : null)
        console.table(
          Object.fromEntries(
            labels.map((label) => [
              label,
              {
                editUs: show(times[label].map(median)),
                mountMs: show(initial[label].mountMs),
                hydrateMs: show(initial[label].hydrateMs),
                heapBytes: show(initial[label].heapBytes),
                gzipBytes: report.sizes[label]
              }
            ])
          )
        )
      }
    }
} finally {
  await browser.close()
}
if (!smoke && !focused)
  writeFileSync(
    'results-advanced-' + (direct ? 'direct-' : '') + engine + '.json',
    JSON.stringify(report, null, 2) + '\n'
  )
