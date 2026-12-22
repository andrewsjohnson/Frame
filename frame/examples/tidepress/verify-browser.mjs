import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { chromium, firefox, webkit } from 'playwright-core'

const url = process.argv[2] ?? new URL('../../demo/Tidepress.html', import.meta.url).href
const offline = url.startsWith('file:')
const axe = createRequire(import.meta.url).resolve('axe-core/axe.min.js')
const engine = process.env.TIDEPRESS_BROWSER ?? 'chromium'
assert.ok(['chromium', 'firefox', 'webkit'].includes(engine), 'Choose chromium, firefox or webkit')
const browser =
  engine === 'chromium'
    ? await chromium.launch({
        executablePath: process.env.TIDEPRESS_CHROME || undefined,
        channel: process.env.TIDEPRESS_CHROME ? undefined : 'chrome',
        args: ['--disable-gpu', '--disable-accelerated-2d-canvas']
      })
    : await { firefox, webkit }[engine].launch()
try {
  const page = await browser.newPage({
    viewport: { width: 1366, height: 920 },
    reducedMotion: 'reduce',
    acceptDownloads: true
  })
  page.setDefaultTimeout(engine === 'webkit' ? 45000 : 15000)
  let workers = 0
  page.on('worker', () => workers++)
  const issues = [],
    requests = [],
    report = { engine, host: offline ? 'offline' : 'Next.js', browser: browser.version() }
  page.on('pageerror', (e) => issues.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error' && !m.text().includes('Failed to load resource'))
      issues.push(m.text().slice(0, 300))
  })
  page.on('request', (r) => {
    if (r.url().includes('/api/prints')) requests.push(r.method())
  })
  const button = (name) => page.getByRole('button', { name, exact: true })
  const field = (name) => page.getByRole('textbox', { name, exact: true })
  const title = field('Title'),
    search = field('Search prints')
  const write = button('Save changes')
  const onScreen = async (s) => page.getByText(s, { exact: true }).first().waitFor()
  const scan = async (label) => {
    await page.addScriptTag({ path: axe })
    const audit = await page.evaluate(async () => {
      const result = await window.axe.run(document, {
        runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] }
      })
      return result.violations.map((v) => [v.id, ...v.nodes.map((n) => n.target.join(' '))])
    })
    report[label] = audit
  }
  await page.addInitScript(() => {
    const observer = new MutationObserver(() => {
      if (document.querySelector('figure canvas')?.width === 1600) {
        window.firstPrintMs = Math.round(performance.now())
        observer.disconnect()
      }
    })
    observer.observe(document, { subtree: true, attributes: true, attributeFilter: ['width'] })
  })
  const response = await page.goto(url)
  if (!offline) {
    const initial = await response.text()
    assert.ok(initial.includes('High tide') && initial.includes('North shore'))
    assert.ok(!initial.includes('archive.first'))
  }
  await button('Open High tide').waitFor()
  await page.waitForFunction(() => document.querySelector('figure canvas')?.width === 1600)
  await page.waitForTimeout(400)
  assert.equal(requests.length, 0, 'hydration should use the snapshot')
  report.initial = await page.evaluate(() => ({
    printDrawnMs: window.firstPrintMs,
    firstContentfulPaintMs: Math.round(
      performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? 0
    ),
    scriptBytes: performance
      .getEntriesByType('resource')
      .filter((e) => e.name.includes('.js'))
      .reduce((n, e) => n + e.encodedBodySize, 0)
  }))
  assert.ok(report.initial.printDrawnMs > 0)
  const tree = await page.locator('main').ariaSnapshot()
  for (const accessibleName of [
    'heading "Tidepress"',
    'img "High tide',
    'slider "Line density"',
    'button "Open High tide"'
  ])
    assert.ok(tree.includes(accessibleName), accessibleName)
  await scan('desktop')
  await page.keyboard.press('Tab')
  assert.equal(
    await page.evaluate(() => document.activeElement.getAttribute('aria-label')),
    'About this studio'
  )
  await page.keyboard.press('Enter')
  await page.getByRole('dialog').waitFor()
  await page.keyboard.press('Escape')
  assert.ok(await button('About this studio').evaluate((e) => e === document.activeElement))
  // Test the events that reach React. A real IME and its candidate UI
  // still need a physical-device test.
  await title.fill('青い海')
  for (const init of [
    { isComposing: true, keyCode: 13 },
    { isComposing: false, keyCode: 229 }
  ]) {
    const unhandled = await title.evaluate((el, flags) => {
      const event = new KeyboardEvent('keydown', {
        key: 'Enter',
        code: 'Enter',
        bubbles: true,
        cancelable: true,
        ...flags
      })
      if (event.keyCode !== flags.keyCode)
        Object.defineProperty(event, 'keyCode', { value: flags.keyCode })
      return el.dispatchEvent(event)
    }, init)
    assert.equal(unhandled, true, 'A composition keystroke must not submit a draft')
  }
  assert.ok(await write.isEnabled())
  assert.ok(!requests.includes('POST'))
  assert.equal(await title.inputValue(), '青い海')
  report.composition = 'synthetic'
  await title.fill('X')
  await title.press('Enter')
  await onScreen('Use 2–36 characters for the title.')
  assert.equal(await title.inputValue(), 'X')
  assert.ok(await title.evaluate((e) => e === document.activeElement))
  assert.equal(await button('Open High tide').count(), 1)
  await scan('error')
  await title.fill('Bay study')
  await button('Grove').press('Space')
  await button('Undo').click()
  await onScreen('Pacific')
  await button('Redo').click()
  await onScreen('Grove')
  const slider = page.getByRole('slider', { name: 'Line density' })
  await slider.press('ArrowRight')
  assert.equal(await slider.inputValue(), '93')
  await button('Remix').click()
  await write.click()
  await button('Open Bay study').waitFor()
  await page.reload()
  await button('Open Bay study').waitFor()
  assert.equal(await title.inputValue(), 'Bay study')
  assert.equal(await slider.inputValue(), '93')
  await onScreen('Grove')
  await search.fill('no such title')
  await onScreen('No prints found. Try another title or palette.')
  await search.fill('iris')
  await button('Open Night bloom').click()
  assert.equal(await title.inputValue(), 'Night bloom')
  await button('Remix').click()
  await button('Reset').click()
  assert.ok(await write.isDisabled())
  if (!offline) {
    let count = 0
    await page.route('**/api/prints?q=mess*', (route) =>
      ++count <= 2 ? route.fulfill({ status: 503 }) : route.continue()
    )
    await search.fill('mess')
    await button('Try again').waitFor()
    assert.equal(count, 2)
    await button('Try again').click()
    await onScreen('No prints found. Try another title or palette.')
    assert.equal(count, 3)
    await search.fill('')
    await button('Open Bay study').waitFor()
    let release
    const pending = new Promise((r) => (release = r))
    await page.route('**/api/prints', async (r) => {
      await pending
      await r.continue()
    })
    await title.fill('Second edition')
    await write.click()
    await onScreen('Saving print…')
    await title.fill('Newer draft')
    release()
    await button('Open Second edition').waitFor()
    assert.equal(await title.inputValue(), 'Newer draft')
    await button('Reset').click()
    assert.equal(await title.inputValue(), 'Second edition')
  } else {
    await search.fill('')
    await button('Open Bay study').waitFor()
  }
  for (const width of [1024, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 830 })
    assert.ok(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      'overflow at ' + width
    )
  }
  await button('Open Red canyon').click()
  assert.equal(await title.inputValue(), 'Red canyon')
  assert.ok(await page.locator('figure').evaluate((el) => el === document.activeElement))
  await scan('mobile')
  const priorWorkers = workers
  await page.evaluate(() => {
    const encode = HTMLCanvasElement.prototype.toBlob
    window.mainEncodes = 0
    HTMLCanvasElement.prototype.toBlob = function (...args) {
      window.mainEncodes++
      return encode.apply(this, args)
    }
  })
  const start = performance.now()
  const [file] = await Promise.all([
    page.waitForEvent('download', { timeout: engine === 'webkit' ? 120000 : 45000 }),
    button('Export PNG').click()
  ])
  const path = await file.path()
  report.exportMs = Math.round(performance.now() - start)
  report.workers = workers - priorWorkers
  report.mainEncodes = await page.evaluate(() => window.mainEncodes)
  if (engine === 'chromium') {
    assert.equal(report.workers, 1, 'One worker should render the print')
    assert.equal(report.mainEncodes, 0, 'The bundled worker must be self-contained')
  }
  assert.equal(file.suggestedFilename(), 'Red-canyon.png')
  const png = readFileSync(path)
  assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a')
  assert.equal(png.subarray(-8, -4).toString(), 'IEND')
  await onScreen('PNG ready')
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [4000, 2160])
  report.pngBytes = png.length
  report.errors = issues
  console.log(JSON.stringify(report))
  assert.deepEqual(issues, [])
  for (const name of ['desktop', 'error', 'mobile']) assert.deepEqual(report[name], [], name)
} finally {
  await browser.close()
}
