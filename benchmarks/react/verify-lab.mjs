import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { engine, launch } from './browser.mjs'
import { median } from './harness.mjs'

const cwd = fileURLToPath(new URL('.', import.meta.url))
const scratch = mkdtempSync(join(tmpdir(), 'frame-lab-'))
const file = process.argv[2] ? resolve(process.argv[2]) : join(scratch, 'lab.html')
const demo = process.argv.includes('--demo')
let browser
try {
  if (!process.argv[2]) execFileSync(process.execPath, ['pack-lab.mjs', file], { cwd })
  browser = await launch()
  const p = await browser.newPage({ viewport: { width: 1180, height: 905 }, acceptDownloads: true })
  const failures = []
  p.on('pageerror', (e) => failures.push(e.message))
  await p.route(/^https?:/, (route) => {
    failures.push(route.request().url())
    return route.abort()
  })
  await p.goto(pathToFileURL(file).href)
  const showText = (selector, text) =>
    p.waitForFunction(([s, t]) => document.querySelector(s)?.textContent === t, [selector, text])
  const total = (selector, value) =>
    p.waitForFunction(([s, t]) => document.querySelectorAll(s).length === t, [selector, value])
  const inBounds = async () =>
    assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  const rows = '#frame .frame-row'
  const search = p.getByRole('textbox', { name: 'Search issues' })
  await showText('#headline', '11')
  await total(rows, 12)
  assert.equal(
    await p
      .locator('#work .split span')
      .allTextContents()
      .then((a) => a.join(',')),
    '1 evaluated,1 evaluated'
  )
  await p.getByText('Changed DOM nodes', { exact: true }).click()
  await p.locator('#changes button').first().click()
  assert.equal(await p.locator('#listing .chosen').count(), 1)
  await p.getByText('Evaluated expressions', { exact: true }).click()
  await p.locator('#expressions button').first().click()
  assert.ok(await p.locator('#listing .chosen').innerText())
  await p.selectOption('#size', '1000')
  await total(rows, 1000)
  await showText('#headline', '999')
  await p.click('#simulate')
  await showText('#stamp', 'Update 2')
  await showText('#headline', '999')
  await search.fill('Tune search')
  await total(rows, 84)
  await showText('#headline', '0')
  await search.fill('')
  await total(rows, 1000)
  await showText('#headline', '1,000')
  assert.deepEqual(await p.locator('#work .split span').allTextContents(), [
    '0 evaluated',
    '0 evaluated'
  ])
  await search.fill('Tune search')
  await total(rows, 84)
  await showText('#headline', '0')
  await p
    .locator(rows + ' input[type=checkbox]')
    .first()
    .click()
  await total(rows, 83)
  await p.getByRole('checkbox', { name: 'Include done' }).check()
  await total(rows, 84)
  await search.fill('absent')
  await total(rows, 0)
  await p.waitForFunction(() => document.querySelector('#simulate').disabled)
  await p.selectOption('#size', '12')
  await showText('#headline', '11')
  await p
    .locator(rows + ' input[type=range]')
    .first()
    .press('ArrowRight')
  await showText('#kind', 'Your edit')
  await p.click('#restart')
  await showText('#kind', 'Sample edit')
  await p.setViewportSize({ width: 360, height: 840 })
  await inBounds()
  if (!demo) {
    await p.click('#numbers')
    for (const [suite, n] of [
      ['relay', 11],
      ['layout', 2],
      ['frames', 2],
      ['saves', 3],
      ['counters', 5],
      ['direct', 3]
    ])
      await total('#' + suite + ' tbody tr', n)
    await p.selectOption('#board-size', '1000')
    const version = await p.textContent('#version')
    const read = (s) => JSON.parse(readFileSync(join(cwd, 'measurements', version, s + '.json'), 'utf8'))
    const number = (x) => x.toLocaleString('en-US', { maximumFractionDigits: 2 })
    await total('#relay tbody tr:first-child td', 4)
    const restored = read('relay').timings.Restore
    const cells = await p
      .locator('#relay tr')
      .filter({ hasText: 'Clear search' })
      .locator('td')
      .allTextContents()
    assert.deepEqual(
      cells,
      ['Frame', 'Previous', 'React', 'Release'].map((id) =>
        number(median(restored[id].map(median)) / 1000)
      )
    )
    assert.equal(
      await p.locator('#direct td').first().textContent(),
      number(read('direct').summary.click.Direct.us)
    )
    assert.match(await p.locator('#churn').innerText(), /891 rows.*0 new rows and 0 elements/)
    for (const [i, key] of ['Search', 'Restore'].entries()) {
      const layout = read('relay').layout[key]
      const cells = await p.locator('#layout tbody tr').nth(i).locator('td').allTextContents()
      assert.deepEqual(
        cells,
        ['Frame', 'Previous', 'React', 'Release'].map((id) =>
          number(median(layout[id].map(median)) / 1000)
        )
      )
    }
    const ticks = read('relay').frames.Restore
    assert.deepEqual(
      await p.locator('#frames tbody tr').last().locator('td').allTextContents(),
      ['Frame', 'Previous', 'React', 'Release'].map((id) => number(median(ticks[id].map(median)) / 1000))
    )
    assert.match(await p.locator('#earlier').innerText(), /retaining rows alone/)
    const memory = read('memory').retention
    for (const id of ['Frame', 'Release']) {
      const value = number(median(memory[id].map((row) => row.filtered.heapBytes)) / 1048576)
      assert.ok((await p.locator('#memory').innerText()).includes(value + ' MiB'))
    }
    await p.click('#checks-title')
    assert.match(await p.locator('#repeat').innerText(), /12 additional pairs/)
    assert.match(await p.locator('#series').innerText(), /24 pairs across six pages/)
    assert.match(await p.locator('#series').innerText(), /1,000 to 500/)
    for (const [selector, kind] of [
      ['#repeat', 'check'],
      ['#series', 'series']
    ]) {
      const summary = read('hydration-' + kind).summary
      const text = await p.locator(selector).innerText()
      for (const stat of kind === 'check'
        ? [summary.hydrateMs, summary.threadCpuMs]
        : [summary.hydrateMs])
        assert.ok(
          text.includes(number(stat.Frame) + ' ms for RC3 and ' + number(stat.Previous) + ' ms for RC2')
        )
    }
    for (const n of [100, 1000]) {
      const t = read('hydration-check-' + n).summary.hydrateMs
      const text = await p.locator('#other-sizes').innerText()
      assert.ok(text.includes(number(t.Frame) + ' ms for RC3 and ' + number(t.Previous) + ' ms for RC2'))
    }
    const all = Object.values(read('budgets')).flat()
    const flags = all.filter((x) => x.failed)
    assert.equal(
      await p.locator('#checks-title').innerText(),
      flags.length + ' of ' + all.length + ' comparisons with RC2 flagged for review'
    )
    const checks = await p.locator('#checks').innerText()
    if (!flags.length) assert.equal(checks, 'No thresholds crossed.')
    else for (const flag of flags) assert.ok(checks.includes(number(100 * flag.delta) + '%'))
    await inBounds()
    await p.click('#checks-title')
    const samples = read('advanced').timings.Issues1000.Frame
    const expected = median(samples.map(median)).toLocaleString('en-US', { maximumFractionDigits: 2 })
    assert.equal(await p.locator('#chart strong').first().textContent(), expected + ' µs')
    for (const m of ['mountMs', 'hydrateMs', 'afterBytes', 'gzip', 'edit']) {
      await p.selectOption('#metric', m)
      await total('#chart .bar', 6)
      assert.doesNotMatch(await p.locator('#chart').innerText(), /undefined|NaN|Infinity/)
      await inBounds()
    }
    if (process.env.LAB_SCREENSHOT) {
      await p.setViewportSize({ width: 1180, height: 905 })
      await p.screenshot({ path: process.env.LAB_SCREENSHOT, fullPage: true })
    }
    if (engine === 'chromium') {
      const [download] = await Promise.all([p.waitForEvent('download'), p.click('#download')])
      const raw = JSON.parse(readFileSync(await download.path(), 'utf8'))
      for (const s of [
        'advanced',
        'relay',
        'saves',
        'counters',
        'direct',
        'dom',
        'memory',
        'memory-retained',
        'relay-retained',
        'budgets',
        'hydration-check',
        'hydration-series',
        'hydration-check-100',
        'hydration-check-1000'
      ])
        assert.deepEqual(raw[s], read(s))
    }
    await p.click('#live')
    await showText('#headline', '11')
  }
  assert.deepEqual(failures, [])
  console.log(engine, 'offline inspector passed', demo ? 'on sample data' : 'with recorded comparisons')
} finally {
  await browser?.close()
  rmSync(scratch, { recursive: true, force: true })
}
