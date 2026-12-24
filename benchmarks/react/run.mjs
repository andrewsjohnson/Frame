import { bundle, median, previousCompiler } from './harness.mjs'
import { launch, engine } from './browser.mjs'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { fileURLToPath } from 'node:url'
import { compile } from '../../frame/src/check.mjs'
import { emitReact } from '../../frame/src/web.mjs'

process.chdir(fileURLToPath(new URL('.', import.meta.url)))
const read = (file) => readFileSync(file, 'utf8')
const builds = {}
const smoke = process.argv.includes('--smoke')
if (smoke && process.argv.includes('--require-win')) throw Error('A smoke run cannot pass the timing gate')
const rounds = smoke ? 1 : 5
const batches = smoke ? 1 : 24
const clicks = smoke ? 4 : 400
const baseline = await previousCompiler()
const report = {
  frame: JSON.parse(read('../../frame/package.json')).version,
  ...(baseline && { baseline: baseline.version }),
  node: process.version,
  react: JSON.parse(read('node_modules/react/package.json')).version,
  rounds,
  batches,
  clicks,
  sizes: {},
  timings: {}
}
const cases = {
  Counter: ['Frame', 'React', 'Memo', 'General'],
  ChildCounter: ['Frame', 'React'],
  ConditionalCounter: ['Frame', 'React'],
  Quote: ['Frame', 'React', 'General']
}
for (const [name, labels] of Object.entries(cases)) {
  const ir = compile(read(name + '.frame'))
  if (baseline) labels.push('Previous')
  for (const label of labels) {
    if (label === 'Previous') {
      builds[label + name] = baseline.build(read(name + '.frame'))
      continue
    }
    const frame = label === 'Frame' || label === 'General'
    const source = frame
      ? emitReact(ir, label === 'General' ? { local: false } : undefined)
      : read((label === 'Memo' ? 'Memo' : '') + name + '.tsx')
    if (frame && cases[name].includes('General'))
      assert.equal(source.includes('return createLocalComponent('), label === 'Frame')
    builds[label + name] = source
  }
}
// Use one React instance in one tab. Bundle each variant separately for transfer sizes.
function mount(ids) {
  const contents =
    ids.map((id) => 'import ' + id + " from 'bench:" + id + "'").join('\n') +
    "\nimport { createRoot } from 'react-dom/client'\n" +
    ids
      .map((id) => "createRoot(document.getElementById('" + id + "')).render(<" + id + '/>);')
      .join('\n')
  return bundle(builds, contents)
}
const ids = Object.keys(builds)
for (const id of ids) report.sizes[id] = gzipSync((await mount([id])).contents, { level: 9 }).length
const script = (await mount(ids)).text
const browser = await launch()
report.engine = engine
report.version = browser.version()
const errors = []
try {
  for (let trial = 0; trial < rounds; trial++) {
    const page = await browser.newPage()
    page.on('pageerror', (e) => errors.push(e.message))
    await page.setContent(
      '<!doctype html><body>' + ids.map((id) => '<section id="' + id + '"></section>').join('')
    )
    await page.addScriptTag({ content: script })
    await page.waitForFunction(
      (ids) => ids.every((id) => document.querySelector('#' + id + ' button')),
      ids
    )
    // Exercise the controlled inputs and a disabled button before timing.
    for (const id of ids) {
      const root = page.locator('#' + id)
      const slider = root.locator('input').first()
      await slider.press('ArrowRight')
      if (id.endsWith('Counter')) {
        await slider.press('ArrowRight')
        assert.equal(await root.locator('button').textContent(), 'Add 3')
        assert.equal(await root.locator('output').textContent(), '3')
      } else {
        assert.equal(await root.locator('output').first().textContent(), '26')
        const box = root.locator('input[type=checkbox]')
        await box.press('Space')
        assert.match(await root.innerText(), /Use annual billing: true/)
        const remove = root.locator('button').last()
        assert.equal(await remove.isDisabled(), true)
        await root.locator('button').first().press('Enter')
        assert.equal(await remove.isDisabled(), false)
        await remove.press('Enter')
        assert.equal(await remove.isDisabled(), true)
      }
    }
    for (const name of ['Counter', 'ChildCounter', 'ConditionalCounter', 'ToggleSeat', 'Quote']) {
      const which = name === 'ToggleSeat' ? 'Quote' : name
      const samples = await page.evaluate(
        async ({ ids, name, clicks, batches, trial }) => {
          const counter = name.endsWith('Counter')
          const roots = ids.map((id) => {
            const root = document.getElementById(id)
            const buttons = root.querySelectorAll('button')
            const title = root.querySelector('h1,h2')
            const spans = root.querySelectorAll('span')
            const slider = root.querySelector('input').closest('label')
            const children = title.parentElement.childElementCount
            if (name === 'ConditionalCounter' && title.nextElementSibling !== slider)
              throw Error('Unexpected initial label ' + id)
            return { id, title, buttons, spans, slider, children, count: counter ? 0 : 1, us: [] }
          })
          for (let batch = -6; batch < batches; batch++) {
            // Rotate order and reverse on alternate trials.
            for (let k = 0; k < roots.length; k++) {
              const index = (batch + 6 + k + trial) % roots.length
              const r = roots[trial % 2 ? roots.length - index - 1 : index]
              const { buttons, title, spans } = r
              let count = r.count
              const start = performance.now()
              for (let j = 0; j < clicks; j++) {
                const remove = name === 'ToggleSeat' && j % 2 === 1
                buttons[remove ? 1 : 0].click()
                await Promise.resolve()
                count += counter ? 3 : remove ? -1 : 1
                if (counter) {
                  if (!title.isConnected || title.textContent !== 'Count is ' + count)
                    throw Error('Stale count ' + r.id)
                  if (name === 'ConditionalCounter') {
                    // Only inspect the branch. Reading the entire root would also
                    // scan Frame's embedded stylesheet on every click.
                    const next = title.nextElementSibling
                    const odd = count % 2 === 1
                    if (
                      title.parentElement.childElementCount !== r.children + Number(odd) ||
                      (odd && (next?.tagName !== 'SPAN' || next.textContent !== 'Active')) ||
                      (odd ? next.nextElementSibling : next) !== r.slider
                    ) throw Error('Stale or duplicate conditional label ' + r.id)
                  }
                } else {
                  const subtotal = count * 26,
                    tax = Math.floor((subtotal * 8) / 100)
                  if (
                    title.textContent !== 'Monthly total: ' + (subtotal + tax) ||
                    spans[0].textContent !== count + ' seats' ||
                    spans[1].textContent !== 'Subtotal: ' + subtotal ||
                    spans[2].textContent !== 'Tax: ' + tax ||
                    buttons[1].disabled !== (count === 1)
                  )
                    throw Error('Stale quote ' + r.id + ' ' + count + ' ' + title.textContent)
                }
              }
              const us = ((performance.now() - start) * 1000) / clicks
              if (batch >= 0) r.us.push(us)
              r.count = count
            }
          }
          return roots.map((r) => r.us)
        },
        { ids: cases[which].map((label) => label + which), name, clicks, batches, trial }
      )
      const data = (report.timings[name] ??= {})
      cases[which].forEach((label, i) => (data[label] ??= []).push(samples[i]))
    }
    await page.close()
    assert.deepEqual(errors, [])
    console.log('Completed trial', trial + 1)
  }
} finally {
  await browser.close()
}
if (smoke) {
  console.log('All five microbenchmarks passed behavior checks. No timings recorded.')
  process.exit(0)
}
let passed = true
for (const [name, variants] of Object.entries(report.timings)) {
  const scores = Object.fromEntries(
    Object.entries(variants).map(([label, times]) => [label, times.map(median)])
  )
  console.log(
    name,
    'median µs per update',
    Object.fromEntries(Object.entries(scores).map(([label, t]) => [label, t.map((x) => +x.toFixed(2))]))
  )
  const speedup = median(scores.React) / median(scores.Frame)
  const wins = scores.Frame.filter((x, i) => x < scores.React[i]).length
  console.log(name, speedup.toFixed(2) + 'x vs React, faster in', wins, 'of', rounds)
  if (speedup <= 1 || wins < Math.ceil(rounds * 0.6)) passed = false
}
console.log('Standalone JS, gzip bytes', report.sizes)
writeFileSync('results-' + engine + '.json', JSON.stringify(report, null, 2) + '\n')
if (process.argv.includes('--require-win')) assert.ok(passed, 'Did not beat React consistently')
