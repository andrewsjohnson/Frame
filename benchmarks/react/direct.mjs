import { bundle, median } from './harness.mjs'
import { launch } from './browser.mjs'
import { compile } from '../../frame/src/check.mjs'
import { emitReact } from '../../frame/src/web.mjs'
import { readFileSync, writeFileSync } from 'node:fs'
import { gzipSync, brotliCompressSync } from 'node:zlib'
import assert from 'node:assert/strict'
const read = (f) => readFileSync(f, 'utf8')
const ir = compile(read('Counter.frame'))
const sources = {
  Direct: emitReact(ir, { direct: true }),
  Current: emitReact(ir),
  Memo: read('MemoCounter.tsx')
}
assert.match(sources.Direct, /function DirectFrame/)
assert.match(sources.Current, /createLocalComponent/)
const ids = Object.keys(sources)
const report = {
  frame: JSON.parse(read('../../frame/package.json')).version,
  units: 'microseconds',
  engine: process.env.ENGINE || 'chromium',
  react: JSON.parse(read('node_modules/react/package.json')).version,
  node: process.version,
  sizes: {},
  samples: { click: [], slider: [] },
  rounds: 6,
  batches: 24,
  warmup: 6,
  count: 400
}
for (const [id, source] of Object.entries(sources)) {
  const { contents } = await bundle(
    { App: source },
    `import App from 'bench:App'
 import {createRoot} from 'react-dom/client'
 createRoot(document.getElementById('app')).render(<App/>)`
  )
  report.sizes[id] = {
    min: contents.length,
    gzip: gzipSync(contents, { level: 9 }).length,
    br: brotliCompressSync(contents).length
  }
}
const script = (
  await bundle(
    sources,
    ids.map((id) => 'import ' + id + " from 'bench:" + id + "'").join('\n') +
      `
 import {createRoot} from 'react-dom/client'
 import {flushSync} from 'react-dom'
 const apps={Direct,Current,Memo}
 const roots=Object.entries(apps).map(([id,A])=>[createRoot(document.getElementById(id)),A])
 window.mount=(initial,key)=>flushSync(()=>roots.forEach(([r,A])=>r.render(<A initial={initial} key={key}/>)))
 window.mount(2147483646,1)`
  )
).text
const measure = async ({ ids, round, batches, count, warmup }) => {
  const roots = ids.map((id) => {
    const q = (s) => document.querySelector('#' + id + ' ' + s)
    return { id, b: q('button'), h: q('h2'), s: q('input'), o: q('output') }
  })
  for (const r of roots) r.b.click()
  await Promise.resolve()
  window.mount(10, 1)
  for (const r of roots) if (r.h.textContent !== 'Count is 2147483647') throw Error('parent ' + r.id)
  for (const r of roots.slice(0, 2)) r.b.click()
  await Promise.resolve()
  for (const r of roots.slice(0, 2))
    if (r.h.textContent !== 'Count is -2147483648') throw Error('overflow')
  window.mount(0, 2)
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
  const data = { click: {}, slider: {} }
  for (const r of roots) {
    const q = (s) => document.querySelector('#' + r.id + ' ' + s)
    Object.assign(r, { b: q('button'), h: q('h2'), s: q('input'), o: q('output'), value: 0, step: 1 })
    data.click[r.id] = []
    data.slider[r.id] = []
  }
  for (const mode of round % 2 ? ['slider', 'click'] : ['click', 'slider']) {
    for (let batch = -warmup; batch < batches; batch++) {
      for (let k = 0; k < 3; k++) {
        const index = (batch + warmup + round + k) % 3
        const r = roots[round % 2 ? 2 - index : index]
        const start = performance.now()
        for (let j = 0; j < count; j++) {
          if (mode === 'click') {
            r.b.click()
            await Promise.resolve()
            r.value += r.step
            if (r.h.textContent !== 'Count is ' + r.value) throw Error('stale ' + r.id)
          } else {
            r.step = r.step === 3 ? 7 : 3
            setter.call(r.s, String(r.step))
            r.s.dispatchEvent(new Event('input', { bubbles: true }))
            await Promise.resolve()
            if (
              r.s.valueAsNumber !== r.step ||
              r.o.textContent !== String(r.step) ||
              r.b.textContent !== 'Add ' + r.step
            )
              throw Error('binding ' + r.id)
          }
        }
        const us = ((performance.now() - start) * 1000) / count
        if (batch >= 0) data[mode][r.id].push(us)
      }
    }
  }
  return data
}
if (process.argv.includes('--pack')) {
  const { pack } = await import('./pack-direct.mjs')
  pack(script, measure, median)
  process.exit(0)
}
const errors = []
const browser = await launch()
report.browser = browser.version()
try {
  for (let round = 0; round < report.rounds; round++) {
    const page = await browser.newPage()
    page.on('pageerror', (e) => errors.push(e.message))
    await page.setContent(
      '<!doctype html>' + ids.map((id) => '<section id="' + id + '"></section>').join('')
    )
    await page.addScriptTag({ content: script })
    const samples = await page.evaluate(measure, { ...report, samples: null, ids, round })
    for (const mode in samples) report.samples[mode].push(samples[mode])
    await page.close()
    assert.deepEqual(errors, [])
    console.log('Round', round + 1)
  }
} finally {
  await browser.close()
}
report.summary = {}
for (const [mode, runs] of Object.entries(report.samples)) {
  const summary = (report.summary[mode] = {})
  for (const id of ids) {
    const medians = runs.map((run) => median(run[id]))
    summary[id] = { us: median(medians), medians }
  }
}
console.log(report.sizes, JSON.stringify(report.summary))
writeFileSync('direct-results.json', JSON.stringify(report, null, 2) + '\n')
