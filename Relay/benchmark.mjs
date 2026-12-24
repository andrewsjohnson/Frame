import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { createHash } from 'node:crypto'
import { chromium, firefox, webkit } from 'playwright-core'
import { sampleBoard } from './benchmark/fixture.mjs'
import { searchMemory } from './benchmark/memory.mjs'
import { workflow } from './benchmark/workflow.mjs'

process.chdir(fileURLToPath(new URL('.', import.meta.url)))
const trace = process.argv.includes('--trace')
const smoke = trace || process.argv.includes('--smoke')
const engine = process.env.RELAY_ENGINE || 'chromium'
const memory = process.argv.includes('--memory')
const reverse = process.argv.includes('--reverse-pages')
const crossover = process.argv.includes('--control-pairs')
if (crossover && (reverse || smoke || memory)) throw Error('Run --control-pairs separately')
if (reverse && (smoke || memory)) throw Error('Use --reverse-pages with a full timing run')
if (memory && (engine !== 'chromium' || smoke)) throw Error('Run --memory separately in Chromium')
const engines = { chromium, firefox, webkit }
assert.ok(Object.hasOwn(engines, engine), 'Unknown RELAY_ENGINE')
const sdk = resolve(process.env.FRAME_SDK || '../frame')
const baseline = process.env.FRAME_BASELINE && resolve(process.env.FRAME_BASELINE)
const read = (path) => readFileSync(path, 'utf8')
const previousHost = process.env.RELAY_PREVIOUS_HOST && read(resolve(process.env.RELAY_PREVIOUS_HOST))
const previousCSS = process.env.RELAY_PREVIOUS_CSS && read(resolve(process.env.RELAY_PREVIOUS_CSS))
if (previousCSS && !previousHost) throw Error('Set RELAY_PREVIOUS_HOST when comparing old CSS')
if (previousHost && !baseline) throw Error('Set FRAME_BASELINE for the previous app')
const version = (path) => JSON.parse(read(resolve(path, 'package.json'))).version
const report = {
  frame: version(sdk),
  ...(baseline && { baseline: version(baseline) }),
  ...(previousHost && { previousHostSha256: createHash('sha256').update(previousHost).digest('hex') }),
  ...(previousCSS && { previousCssSha256: createHash('sha256').update(previousCSS).digest('hex') }),
  react: version('node_modules/react'),
  node: process.version,
  engine,
  rows: 1000,
  rounds: memory ? 3 : smoke ? 1 : crossover ? 10 : 5,
  warmup: smoke ? 0 : 1,
  batches: trace ? 2 : smoke ? 1 : 3,
  units: 'microseconds',
  layout: {},
  frames: {},
  timings: {}
}

mkdirSync('generated', { recursive: true })
function compile(dir, name, target = 'react') {
  const out = './generated/' + name + (target === 'types' ? '.d.mts' : '.mjs')
  execFileSync(
    process.execPath,
    [resolve(dir, 'bin/frame.mjs'), 'build', 'Relay.frame', '--target', target, '-o', out, '--force'],
    { stdio: 'inherit' }
  )
  return out
}
const modules = {
  Frame: compile(sdk, 'Relay'),
  React: './benchmark/ReactRelay.tsx',
  ...(baseline && { Previous: compile(baseline, 'Previous') })
}
compile(sdk, 'Relay', 'types')
if (smoke)
  execFileSync(process.execPath, ['node_modules/typescript/bin/tsc', '--noEmit'], { stdio: 'inherit' })
if (crossover) {
  assert.ok(baseline && !previousHost, 'Set only FRAME_BASELINE for the identical-page control')
  delete modules.React
  report.pageOrder = []
}
const { cssText } = await import(modules.Frame)
const style = (source) =>
  source.replace(
    './assets/dm-sans.woff2',
    'data:font/woff2;base64,' + readFileSync('assets/dm-sans.woff2').toString('base64')
  )
// The optional fourth entry uses the original host next to the previous
// SDK. It can also use the original host stylesheet for an exact comparison.
if (previousHost) modules.Release = modules.Previous
async function bundle(controller, oldHost) {
  const css = style(oldHost && previousCSS ? previousCSS : read('relay.css'))
  const {
    outputFiles: [js]
  } = await build({
    stdin: {
      resolveDir: process.cwd(),
      contents: `import { configure } from '${controller}'
                 import { start } from './benchmark/host'
                 start(configure)`
    },
    plugins: oldHost
      ? [
          {
            name: 'previous-host',
            setup(b) {
              b.onLoad({ filter: /[\\/]main\.tsx$/ }, () => ({
                contents: previousHost,
                loader: 'tsx',
                resolveDir: process.cwd()
              }))
            }
          }
        ]
      : [],
    bundle: true,
    minify: true,
    write: false,
    target: 'es2022',
    format: 'iife',
    define: { 'process.env.NODE_ENV': '"production"', __RELAY_CSS__: JSON.stringify(cssText) }
  })
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><link rel="icon" href="data:,">
    <style>${css}</style></head><body><div id="app"></div>
    <script>${js.text.replace(/<\/script/gi, '<\\/script')}</script></body></html>`
}
const documents = {}
for (const [name, controller] of Object.entries(modules))
  documents[name] = await bundle(controller, name === 'Release')
// Identical packaged documents form a within-run noise control. Record
// the bytes, including styles and the host, before collecting any results.
report.documentSha256 = Object.fromEntries(
  Object.entries(documents).map(([id, html]) => [id, createHash('sha256').update(html).digest('hex')])
)
if (crossover)
  assert.equal(
    report.documentSha256.Frame,
    report.documentSha256.Previous,
    'Controls must match byte for byte'
  )
const initial = sampleBoard(report.rows)
const median = (samples) => {
  const sorted = samples.slice().sort((a, b) => a - b)
  const i = sorted.length >> 1
  return sorted.length % 2 ? sorted[i] : (sorted[i - 1] + sorted[i]) / 2
}
const browser = await engines[engine].launch({
  executablePath: engine === 'chromium' ? process.env.RELAY_CHROME || undefined : undefined
})
report.version = browser.version()
// Reverse creation and workflow order together, keeping every workload and
// trial intact. Never overwrite the primary report with this second pass.
const names = Object.keys(modules)
if (reverse) {
  names.reverse()
  report.reversePages = true
}
const dom = {}
const retention = {}
try {
  for (let trial = 0; trial < report.rounds; trial++) {
    const pages = {},
      errors = []
    // In each independent pair, swap physical page positions and replay
    // the same workflow rotation. Alternate which order comes first.
    const rotation = crossover ? Math.floor(trial / 2) : trial
    const pageOrder = crossover && (rotation + trial) % 2 ? names.slice().reverse() : names
    if (crossover) report.pageOrder.push(pageOrder)
    for (const name of pageOrder) {
      const body = documents[name]
      const page = (pages[name] = await browser.newPage({ viewport: { width: 1370, height: 825 } }))
      page.on('pageerror', (e) => errors.push(name + ' ' + e.message))
      await page.addInitScript(
        (board) => localStorage.setItem('frame-relay:v1', JSON.stringify(board)),
        initial
      )
      await page.route('**/*', (route) =>
        route.request().url() === 'http://localhost/relay'
          ? route.fulfill({ body, contentType: 'text/html;charset=utf-8' })
          : route.abort()
      )
      await page.goto('http://localhost/relay')
      await page.waitForFunction(
        (n) => document.querySelectorAll('.issue-link').length === n,
        report.rows
      )
      assert.deepEqual(errors, [])
    }
    if (memory) {
      for (const name of trial % 2 ? names.slice().reverse() : names) {
        const sample = await searchMemory(pages[name], report.rows)
        if (name !== 'Release') assert.equal(sample.filtered.mounted, report.rows)
        const samples = (retention[name] ??= [])
        samples.push(sample)
      }
      assert.deepEqual(errors, [])
    }
    for (let step = 0; !memory && step < report.warmup + report.batches; step++) {
      const order = rotation % 2 ? pageOrder.slice().reverse() : pageOrder
      for (let j = 0; j < names.length; j++) {
        const name = order[(step + rotation + j) % names.length]
        const page = pages[name]
        await page.bringToFront()
        let measures
        try {
          measures = await page.evaluate(workflow, { step, initial, trace })
        } catch (cause) {
          throw Error(name + ' trial ' + (trial + 1) + ' cycle ' + step + ' ' + errors.join(', '), {
            cause
          })
        }
        assert.deepEqual(errors, [])
        if (trace) {
          const { Search, Restore, Sort, BulkConfirm } = measures
          assert.equal(Search.before, report.rows)
          assert.equal(Restore.added, Search.removed)
          assert.equal(Restore.after, report.rows)
          assert.equal(Search.visibleAfter, step % 2 ? 109 : 11)
          assert.equal(Restore.visibleBefore, Search.visibleAfter)
          assert.equal(Restore.visibleAfter, report.rows)
          if (name !== 'Release') {
            assert.equal(Search.removed, 0, 'A search discarded rows')
            assert.equal(Restore.retained, report.rows)
            assert.equal(Restore.insertedElements, 0)
          }
          assert.equal(Sort.retained, report.rows)
          assert.equal(BulkConfirm.retained, report.rows)
          assert.equal(BulkConfirm.moved, 0)
          ;(dom[name] ??= []).push({ query: step % 2 ? 'fr-10' : 'FR-11', changes: measures })
          console.log(
            name,
            'clear',
            Restore.added,
            'rows added,',
            Restore.insertedElements,
            'elements. Bulk confirmation',
            BulkConfirm.retained,
            'rows retained.'
          )
        }
        if (smoke || step < report.warmup) continue
        for (const [key, value] of Object.entries(measures)) {
          assert.ok(Number.isFinite(value) && value >= 0)
          const layout = key.startsWith('Layout')
          const frames = key.startsWith('Frames')
          const action = layout || frames ? key.slice(6) : key
          if (layout) assert.ok(value >= measures[action], 'Layout precedes DOM commit')
          if (frames) assert.ok(value >= measures['Layout' + action], 'Frame callbacks precede layout')
          const group = layout ? report.layout : frames ? report.frames : report.timings
          const record = (group[action] ??= {})
          const samples = (record[name] ??= Array.from({ length: report.rounds }, () => []))
          samples[trial].push(value)
        }
      }
    }
    for (const page of Object.values(pages)) await page.close()
    console.log('Relay, 1,000 issues · trial', trial + 1, 'passed', pageOrder.join(', '))
  }
} finally {
  await browser.close()
}
if (trace || memory) {
  const { frame, baseline, previousHostSha256, previousCssSha256, react, node, engine, rows, version } =
    report
  const common = {
    documentSha256: report.documentSha256,
    frame,
    baseline,
    previousHostSha256,
    previousCssSha256,
    react,
    node,
    engine,
    rows,
    version
  }
  const name = memory ? 'memory' : 'dom'
  const data = memory ? { rounds: report.rounds, retention } : { dom }
  writeFileSync(
    'results-' + name + '-' + engine + '.json',
    JSON.stringify({ ...common, ...data }, null, 2) + '\n'
  )
}
if (!smoke && !memory) {
  for (const [key, record] of Object.entries({
    ...report.timings,
    LayoutSearch: report.layout.Search,
    LayoutRestore: report.layout.Restore,
    FramesSearch: report.frames.Search,
    FramesRestore: report.frames.Restore
  })) {
    const scores = {}
    for (const name of names) {
      assert.ok(record[name].every((samples) => samples.length === report.batches))
      scores[name] = +(median(record[name].map(median)) / 1000).toFixed(2)
    }
    console.log(key, 'median ms', scores)
  }
  writeFileSync(
    'results-relay-' + (reverse ? 'reversed-' : crossover ? 'control-pairs-' : '') + engine + '.json',
    JSON.stringify(report, null, 2) + '\n'
  )
}
