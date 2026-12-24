import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { engine, launch } from '../benchmarks/react/browser.mjs'

const file = process.argv[2] ?? 'Frame-Device-Check.html'
const browser = await launch()
try {
  const page = await browser.newPage({
    viewport: { width: 1280, height: 850 },
    reducedMotion: 'reduce',
    acceptDownloads: true
  })
  page.setDefaultTimeout(15000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('request', (r) => {
    if (/^https?:/.test(r.url())) errors.push('Network request ' + r.url())
  })
  await page.goto(pathToFileURL(file).href)
  const open = (i) => page.locator('article button').nth(i).click()
  const back = () => page.locator('#back').click()
  const demo = page.frameLocator('iframe')
  const button = (name) => demo.getByRole('button', { name, exact: true })
  const title = demo.getByRole('textbox', { name: 'Title', exact: true })
  const result = page.locator('select')
  const normalKeys = ['frame-relay:v1', 'tidepress:v1']
  const stores = () => page.evaluate((keys) => keys.map((k) => localStorage.getItem(k)), normalKeys)
  const id = 'Fictional test entry'
  await page.evaluate((keys) => keys.forEach((k) => localStorage.setItem(k, 'untouched')), normalKeys)
  assert.equal(await result.count(), 6)
  await open(0)
  await demo.locator('nav a[href="#arguments"]').click()
  const score = demo.locator('#score')
  await score.getByRole('button', { name: /Add one/ }).click()
  await button('Again').click()
  await score.getByText('2 pts', { exact: true }).waitFor()
  await back()
  await page.setViewportSize({ width: 320, height: 660 })
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await open(1)
  await button('Open navigation').click()
  await page.keyboard.press('Escape')
  await demo.locator('[aria-label="Open navigation"]:focus').waitFor()
  await back()
  await open(2)
  await button('About this studio').press('Enter')
  await demo.getByRole('dialog').waitFor()
  await page.keyboard.press('Escape')
  await demo.locator('[aria-label="About this studio"]:focus').waitFor()
  await back()
  await page.setViewportSize({ width: 1280, height: 850 })
  await open(3)
  await title.waitFor()
  if (engine === 'chromium') {
    const cdp = await page.context().newCDPSession(page)
    await title.focus()
    await title.press('ControlOrMeta+a')
    const compose = (text) =>
      cdp.send('Input.imeSetComposition', {
        text,
        selectionStart: text.length,
        selectionEnd: text.length
      })
    await compose('あお')
    await compose('')
    await compose('あおいうみ')
    await cdp.send('Input.insertText', { text: '青い海' })
    await page.getByText('2 started · 2 ended · 0 save attempts', { exact: true }).waitFor()
    await cdp.detach()
  }
  // Deliberately save while on the no-save task to ensure it cannot pass.
  await title.fill(id)
  await title.press('Enter')
  await button('Open ' + id).waitFor()
  await back()
  assert.equal(await result.nth(3).locator('option').nth(1).isDisabled(), true)
  await result.nth(3).selectOption({ label: 'Fail' })
  await open(4)
  await title.waitFor()
  assert.notEqual(await title.inputValue(), id)
  await title.fill(id)
  await title.press('Enter')
  await button('Open ' + id).waitFor()
  await page.locator('#again').click()
  await button('Open ' + id).waitFor()
  await back()
  await open(5)
  await button('Open Red canyon').click()
  await button('Export PNG').waitFor()
  await back()
  assert.deepEqual(await stores(), ['untouched', 'untouched'])
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.locator('#download').click()
  ])
  const text = readFileSync(await download.path(), 'utf8')
  assert.ok(!text.includes(id), 'Typed title in report')
  const report = JSON.parse(text)
  assert.deepEqual(
    report.checks.map((r) => r.result),
    ['Pending', 'Pending', 'Pending', 'Fail', 'Pending', 'Pending']
  )
  assert.equal(report.checks[3].events.writes, 1)
  assert.deepEqual(errors, [])
  console.log(
    engine,
    browser.version(),
    'Six examples, isolation, manual states and private export passed'
  )
} finally {
  await browser.close()
}
