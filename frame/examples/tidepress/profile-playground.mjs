// Use a disposable profile. Drive the actual editor and React portal in the
// packaged workshop. No application hooks or test globals are required.
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { pathToFileURL } from 'node:url'

const n = Number(process.argv[2] ?? 100)
assert.ok(Number.isInteger(n) && n >= 5 && n % 5 === 0, 'Pass a positive multiple of five')
const entry = process.argv[3]
  ? pathToFileURL(process.argv[3])
  : new URL('../../demo/Tidepress-Playground.html', import.meta.url)
const browser = await chromium.launch({
  executablePath: process.env.TIDEPRESS_CHROME || undefined,
  channel: process.env.TIDEPRESS_CHROME ? undefined : 'chrome',
  args: ['--disable-gpu', '--disable-accelerated-2d-canvas']
})
try {
  const page = await browser.newPage({ viewport: { width: 1512, height: 910 } })
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  const cdp = await page.context().newCDPSession(page)
  const samples = []
  async function sample(edits) {
    await cdp.send('HeapProfiler.collectGarbage')
    const heap = await cdp.send('Runtime.getHeapUsage')
    const dom = await cdp.send('Memory.getDOMCounters')
    samples.push({ edits, heapBytes: heap.usedSize, ...dom })
  }
  await page.goto(entry.href)
  const editor = page.getByLabel('Studio.frame source')
  const pane = page.frameLocator('iframe[title="Tidepress live preview"]')
  const source = await editor.inputValue()
  assert.ok(source.includes('Title("Print settings")') && source.includes('+ 71)'))
  const title = pane.getByRole('textbox', { name: 'Title', exact: true })
  await title.fill('Unfinished print')
  // Every iteration changes executable code, forcing a new preview instance.
  for (let i = 0; i <= n; i++) {
    const heading = 'Study ' + i
    const edit = source.replace('Print settings', heading).replace('+ 71)', '+ ' + (72 + i) + ')')
    await editor.fill(edit)
    await editor.press('Control+Enter')
    await pane.getByText(heading, { exact: true }).waitFor({ timeout: 15000 })
    assert.equal(await title.inputValue(), 'Unfinished print')
    if (i % (n / 5) === 0) await sample(i)
  }
  await editor.fill(source + '\n??')
  await editor.press('Control+Enter')
  await page.getByText('Last good preview', { exact: true }).waitFor()
  assert.equal(await title.inputValue(), 'Unfinished print')
  await editor.fill(source)
  await editor.press('Control+Enter')
  await pane.getByText('Print settings', { exact: true }).waitFor()
  assert.equal(await title.inputValue(), 'Unfinished print')
  await page.getByRole('button', { name: 'Run Tidepress tests' }).click()
  await page.getByText(/3 of 3 passed/).waitFor()
  assert.deepEqual(errors, [])
  // Chromium's DOM counter includes native textarea editing history.
  // Measure an isolated, empty page with the same full-buffer replacements.
  const control = await browser.newPage()
  const plain = await control.context().newCDPSession(control)
  await control.setContent('<textarea></textarea>')
  const field = control.locator('textarea')
  await field.fill(source)
  const baseline = []
  const end = Math.min(n, 20)
  for (let i = 0; i <= end; i++) {
    await field.fill(
      source.replace('Print settings', 'Study ' + i).replace('+ 71)', '+ ' + (72 + i) + ')')
    )
    if (i === 0 || i === end) {
      await plain.send('HeapProfiler.collectGarbage')
      baseline.push({ edits: i, ...(await plain.send('Memory.getDOMCounters')) })
    }
  }
  console.log(
    JSON.stringify(
      { browser: browser.version(), samples, plainTextarea: baseline, recovery: true, errors },
      null,
      2
    )
  )
} finally {
  await browser.close()
}
