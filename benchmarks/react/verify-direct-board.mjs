import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { launch } from './browser.mjs'
const browser = await launch()
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 900 }, offline: true })
  page.setDefaultTimeout(5500)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('request', (req) => {
    if (!req.url().startsWith('file:')) errors.push(req.url())
  })
  await page.goto(pathToFileURL(process.argv[2] ?? 'Frame-Direct-Board.html').href)
  await page.waitForSelector('#board input')
  assert.match(await page.locator('#chart').textContent(), /30\.47 µs/)
  if (process.env.BOARD_CAPTURE)
    await page.screenshot({ path: process.env.BOARD_CAPTURE + '-desktop.png', fullPage: true })
  for (const [width, n] of [
    [1200, 1000],
    [390, 500],
    [320, 100]
  ]) {
    await page.setViewportSize({ width, height: 800 })
    await page.selectOption('#size', String(n))
    for (const kind of ['Direct', 'Frame', 'Memo', 'Subscribed']) {
      await page.selectOption('#kind', kind)
      await page.waitForFunction(
        (n) =>
          document.querySelectorAll('#board input').length === n &&
          !document.querySelector('#run').disabled,
        n
      )
      await page.locator('#board input').first().click()
      await page.waitForFunction(
        (n) => document.querySelector('#board h2').textContent === n * 0.75 + 1 + ' open',
        n
      )
      await page.locator('#run').click()
      await page.waitForFunction(() =>
        document.querySelector('#result').textContent.startsWith('64 edits verified')
      )
      await page.locator('#reset').click()
      await page.waitForFunction(
        (n) => document.querySelector('#board h2').textContent === n * 0.75 + ' open',
        n
      )
      assert.ok(
        await page.evaluate(
          () =>
            document.documentElement.scrollWidth <= innerWidth &&
            document.querySelector('#board').scrollWidth <= document.querySelector('#board').clientWidth
        )
      )
    }
    for (const id of ['1', '2', '3', '0']) {
      await page.selectOption('#stat', id)
      assert.equal(await page.locator('.bar').count(), 4)
    }
    if (width === 390 && process.env.BOARD_CAPTURE)
      await page.screenshot({ path: process.env.BOARD_CAPTURE + '-mobile.png', fullPage: true })
  }
  assert.deepEqual(errors, [])
  console.log(
    'Offline checklist passed all four implementations at three sizes, including 64 edits, reset and input identity.'
  )
} finally {
  await browser.close()
}
