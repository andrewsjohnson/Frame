// Production workflows kept separate from the short scalar update benchmarks.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { fileURLToPath } from 'node:url'
import { compile } from '../../frame/src/check.mjs'
import { emitReact } from '../../frame/src/web.mjs'
import { checkoutBatch } from './checkout.mjs'
import { engine, launch } from './browser.mjs'
import { bundle, median, previousCompiler } from './harness.mjs'

process.chdir(fileURLToPath(new URL('.', import.meta.url)))
const read = (file) => readFileSync(file, 'utf8')
const smoke = process.argv.includes('--smoke')
const series = process.argv.includes('--series')
const rounds = smoke ? 1 : 5
const batches = smoke ? 1 : 8
const edits = smoke ? 4 : series ? 64 : 8
const warmup = smoke ? 0 : 3
const form = process.argv.includes('--form')
const rowsOnly = process.argv.includes('--rows')
const saves = process.argv.includes('--saves')
const gate = process.argv.includes('--require-memo-win')
const pack = process.argv.indexOf('--pack-rows')
if ([form, rowsOnly, saves].filter(Boolean).length > 1) throw Error('Choose a single suite')
if (series && (!rowsOnly || pack !== -1)) throw Error('Use --rows --series for a batch timing check')
if (gate && (!rowsOnly || smoke || pack !== -1)) throw Error('Use --rows for a full memoized comparison')
const workloads = form
  ? ['Checkout']
  : rowsOnly
    ? ['Issues100', 'Issues500']
    : saves
      ? ['Save']
      : ['Issues100', 'Issues500', 'Save']
const baseline = await previousCompiler()
const report = {
  frame: JSON.parse(read('../../frame/package.json')).version,
  ...(baseline && { baseline: baseline.version }),
  node: process.version,
  react: JSON.parse(read('node_modules/react/package.json')).version,
  engine,
  ...(series && { timing: 'continuous batch including heading and edited checkbox reads' }),
  rounds,
  batches,
  edits,
  warmup,
  timings: {}
}
const sources = form
  ? { Checkout: '../../frame/examples/Checkout.frame' }
  : { Issues: 'Issues.frame', Save: '../../frame/docs/Save.frame' }
const builds = {}
report.sizes = {}
for (const [name, path] of Object.entries(sources)) {
  const source = read(path)
  builds['Frame' + name] = emitReact(compile(source))
  builds['React' + name] = read(name + '.tsx')
  if (baseline) builds['Previous' + name] = baseline.build(source)
}
for (const [id, code] of Object.entries(builds)) {
  const component =
    id.endsWith('Save') && !id.startsWith('React')
      ? "import {configure} from 'bench:entry';const App=configure({actions:{'titles.save':window.submit}})"
      : "import App from 'bench:entry'"
  const props = id.endsWith('Issues')
    ? 'initial={window.rows}'
    : id === 'ReactSave'
      ? 'submit={window.submit}'
      : ''
  const chunk = await bundle(
    { entry: code },
    `
    import { createRoot } from 'react-dom/client'
    ${component}
    createRoot(document.getElementById('root')).render(<App ${props}/>)
  `
  )
  report.sizes[id] = gzipSync(chunk.contents, { level: 9 }).length
}
const variants = baseline ? ['Frame', 'React', 'Previous'] : ['Frame', 'React']
const script = (
  await bundle(
    builds,
    `
  import { createRoot } from 'react-dom/client'
  ${Object.keys(builds)
    .map((id) =>
      id.endsWith('Save') && id !== 'ReactSave'
        ? 'import { configure as ' + id + " } from 'bench:" + id + "'"
        : 'import ' + id + " from 'bench:" + id + "'"
    )
    .join('\n')}
  ${form ? '' : "import { MemoIssues } from 'bench:ReactIssues'"}
  const mount = (id, tree) => createRoot(document.getElementById(id)).render(tree)
  window.writes = {}
  const submit = id => ({value}) => {
    if (window.writes[id]) throw Error('Concurrent write ' + id)
    return new Promise(resolve => {
      window.writes[id] = {value, reply(result) { delete window.writes[id]; resolve(result) }}
    })
  }
  ${
    form
      ? variants.map((id) => `mount('${id}', <${id}Checkout/>)`).join('\n')
      : `if (window.rows) {
        ${[...variants, 'Memo'].map((id) => `mount('${id}', <${id}Issues initial={window.rows}/>)`).join('\n')}
      } else {
        mount('React', <ReactSave submit={submit('React')}/>)
        ${variants
          .filter((id) => id !== 'React')
          .map(
            (id) => `{
          const View = ${id}Save({ actions: {'titles.save': submit('${id}')} })
          mount('${id}', <View/>)
        }`
          )
          .join('\n')}
      }`
  }
`
  )
).text

function createBoard(n) {
  window.rows = Object.freeze(
    Array.from({ length: n }, (_, i) =>
      Object.freeze({
        id: 101 + i * 7,
        title: ['Improve keyboard shortcuts', 'Review offline mode', 'Polish editor'][i % 3],
        closed: i % 4 === 0
      })
    )
  )
}

// This function runs in the page. Time the click through React's discrete
// update, then inspect every row outside the timer. Native checkbox clicks
// alone can change checked, so we also assert the derived count.
async function boardBatch({ label, edits, start, series }) {
  const root = document.getElementById(label)
  const heading = root.querySelector('h2')
  const boxes = [...root.querySelectorAll('input')]
  const expected = ((window.expected ??= {})[label] ??= window.rows.map((r) => r.closed))
  if (boxes.length !== expected.length) throw Error('Wrong row count ' + label)
  const verify = () => {
    const current = root.querySelectorAll('input')
    if (current.length !== boxes.length || document.activeElement !== boxes[0])
      throw Error('Lost focus or row ' + label)
    if (!heading.isConnected || heading.textContent !== expected.filter((v) => !v).length + ' open')
      throw Error('Wrong open count ' + label)
    for (let i = 0; i < boxes.length; i++) {
      const r = window.rows[i]
      const caption = boxes[i].parentElement.parentElement.querySelector('span')
      if (
        boxes[i] !== current[i] ||
        caption.textContent !== '#' + r.id + ' ' + r.title ||
        boxes[i].checked !== expected[i]
      )
        throw Error('Wrong row or remount ' + label + ' at ' + r.id)
    }
  }
  boxes[0].focus({ preventScroll: true })
  verify()
  // Some engines round short intervals to whole milliseconds. Cross-check
  // with just two clock reads across a longer series, retaining one check
  // per edit and the full independent verification at both boundaries.
  if (series) {
    let open = expected.filter((v) => !v).length
    const before = performance.now()
    for (let i = 0; i < edits; i++) {
      const k = 1 + (((start + i) * 37 + 7) % (boxes.length - 1))
      boxes[k].click()
      await Promise.resolve()
      open += expected[k] ? 1 : -1
      expected[k] = !expected[k]
      if (boxes[k].checked !== expected[k] || heading.textContent !== open + ' open')
        throw Error('Stale issue or count ' + label)
    }
    const elapsed = performance.now() - before
    verify()
    return { ['Issues' + boxes.length]: (elapsed * 1000) / edits }
  }
  let elapsed = 0
  for (let i = 0; i < edits; i++) {
    // Non-contiguous IDs and a nonsequential schedule catch index-based edits.
    const k = 1 + (((start + i) * 37 + 7) % (boxes.length - 1))
    const before = performance.now()
    boxes[k].click()
    await Promise.resolve()
    elapsed += performance.now() - before
    expected[k] = !expected[k]
    verify()
  }
  return { ['Issues' + boxes.length]: (elapsed * 1000) / edits }
}

// Observe completion with the same DOM predicate for both implementations.
// The host holds each response until after a second edit, without a network.
async function saveBatch({ label, edits, start }) {
  const root = document.getElementById(label)
  const field = root.querySelector('input')
  const button = root.querySelector('button')
  const title = root.querySelector('h2')
  const saving = () => button.nextElementSibling?.textContent === 'Waiting for a reply…'
  const error = () => root.querySelector('[role=alert]')?.textContent
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
  async function type(value) {
    setter.call(field, value)
    field.dispatchEvent(new Event('input', { bubbles: true }))
    await Promise.resolve()
    if (field.value !== value) throw Error('Draft edit failed ' + label)
  }
  function time(action, ready) {
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        observer.disconnect()
        reject(Error('No state change ' + label))
      }, 3000)
      const observer = new MutationObserver(() => {
        if (ready()) {
          const elapsed = performance.now() - before
          observer.disconnect()
          clearTimeout(timeout)
          resolve(elapsed)
        }
      })
      observer.observe(root, { subtree: true, childList: true, characterData: true, attributes: true })
      const before = performance.now()
      action()
    })
  }
  const sums = { Optimistic: 0, Confirm: 0, Rollback: 0 }
  for (let i = 0; i < edits; i++) {
    const old = title.textContent
    const value = 'Revision ' + (start + i)
    const draft = value + ' draft'
    await type(' ' + value + ' ')
    if (button.disabled) throw Error('Save disabled ' + label)
    sums.Optimistic += await time(
      () => button.click(),
      () => button.disabled && saving()
    )
    const write = window.writes[label]
    if (error() || write?.value !== value || title.textContent !== value)
      throw Error('Incorrect optimistic state ' + label)
    await type(draft)
    if (!button.disabled || title.textContent !== value) throw Error('Lost pending state ' + label)
    const ok = i % 2 === 0
    const reply = ok
      ? { ok, value: value + ' accepted' }
      : { ok, failure: { tag: 'Conflict', values: [] } }
    sums[ok ? 'Confirm' : 'Rollback'] += await time(
      () => write.reply(reply),
      () => !button.disabled && !saving()
    )
    if (
      title.textContent !== (ok ? reply.value : old) ||
      field.value !== draft ||
      field !== root.querySelector('input') ||
      window.writes[label] ||
      error() !== (ok ? undefined : 'The title changed elsewhere. Your draft is still here.')
    )
      throw Error('Incorrect settlement ' + label)
  }
  return {
    Optimistic: (sums.Optimistic * 1000) / edits,
    Confirm: (sums.Confirm * 2000) / edits,
    Rollback: (sums.Rollback * 2000) / edits
  }
}

if (pack !== -1) {
  if (!rowsOnly || smoke || !process.argv[pack + 1]) throw Error('Use --rows --pack-rows <output.html>')
  const { packRows } = await import('./pack-rows.mjs')
  packRows(process.argv[pack + 1], {
    script,
    labels: [...variants, 'Memo'],
    createBoard,
    boardBatch,
    report
  })
  process.exit(0)
}
const browser = await launch()
report.version = browser.version()
try {
  for (let trial = 0; trial < rounds; trial++) {
    for (const name of workloads) {
      const board = name.startsWith('Issues')
      const measure = board ? boardBatch : form ? checkoutBatch : saveBatch
      const labels = board ? [...variants, 'Memo'] : variants
      const page = await browser.newPage()
      const errors = []
      page.on('pageerror', (e) => errors.push(e.message))
      await page.setContent(
        '<!doctype html>' + labels.map((id) => '<section id="' + id + '"></section>').join('')
      )
      if (board) {
        await page.evaluate(createBoard, Number(name.slice(6)))
      }
      await page.addScriptTag({ content: script })
      await page.waitForFunction(
        (ids) => ids.every((id) => document.querySelector('#' + id + ' input')),
        labels
      )
      for (let batch = 0; batch < warmup + batches; batch++) {
        for (let k = 0; k < labels.length; k++) {
          const index = (batch + k + trial) % labels.length
          const label = labels[trial % 2 ? labels.length - 1 - index : index]
          const stats = await page.evaluate(measure, { label, edits, start: batch * edits, series })
          if (batch < warmup) continue
          for (const [action, value] of Object.entries(stats)) {
            const record = (report.timings[action] ??= {})
            const samples = (record[label] ??= Array.from({ length: rounds }, () => []))
            samples[trial].push(value)
          }
        }
      }
      await page.close()
      assert.deepEqual(errors, [])
      console.log(name, 'passed, trial', trial + 1)
    }
  }
} finally {
  await browser.close()
}
if (!smoke) {
  for (const [name, measurements] of Object.entries(report.timings)) {
    const times = Object.fromEntries(
      Object.entries(measurements).map(([label, t]) => [label, +median(t.map(median)).toFixed(2)])
    )
    console.log(name, 'median µs per update', times)
  }
  const suite = saves ? 'saves' : form ? 'form' : series ? 'rows-series' : rowsOnly ? 'rows' : 'apps'
  writeFileSync('results-' + suite + '-' + engine + '.json', JSON.stringify(report, null, 2) + '\n')
}

if (gate) {
  let passed = true
  for (const name of workloads) {
    const { Frame, Memo } = report.timings[name]
    const current = Frame.map(median)
    const memo = Memo.map(median)
    if (!(median(current) > 0 && median(memo) > 0)) {
      console.log(name, 'inconclusive at this timer resolution')
      passed = false
      continue
    }
    const wins = current.filter((x, i) => x < memo[i]).length
    const ratio = median(memo) / median(current)
    console.log(name, ratio.toFixed(2) + 'x vs memoized React, faster in', wins, 'of', rounds)
    if (ratio <= 1 || wins < Math.ceil(rounds * 0.6)) passed = false
  }
  assert.ok(passed, 'Did not beat memoized React consistently on both list sizes')
}
