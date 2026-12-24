// Open the delivered file directly. Browser automation can block file:
// navigation in offline mode, so reject network traffic explicitly.
import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { engine, launch } from './browser.mjs'

const file = process.argv[2]
if (!file) throw Error('Pass the HTML file produced by --pack-rows')
const browser = await launch()
try {
  const page = await browser.newPage({ viewport: { width: 375, height: 820 } })
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.route(/^https?:/, (route) => {
    errors.push('Unexpected network request')
    return route.abort()
  })
  await page.goto(pathToFileURL(file).href)
  await page.selectOption('#engine', engine)
  await page.locator('[data-size="100"]').click()
  assert.equal(await page.locator('#series tr').count(), 3)
  assert.equal(await page.locator('#trials tr').count(), 5)
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  const run = page.locator('#run')
  await run.click()
  await page.waitForFunction(() => document.getElementById('progress').textContent.includes('Trial'))
  await page.keyboard.press('Escape')
  await page.waitForFunction(() => document.getElementById('progress').textContent.includes('stopped'))
  assert.equal(await page.locator('iframe').count(), 0)
  assert.equal(await page.locator('#engine').inputValue(), engine)
  await run.click()
  await page.waitForFunction(
    () => document.querySelector('#run span').textContent !== 'Stop test',
    undefined,
    { timeout: 120000 }
  )
  assert.equal(await page.locator('#engine').inputValue(), 'device', await page.locator('.status').innerText())
  assert.equal(await page.locator('#trials tr').count(), 5)
  assert.equal(await page.locator('iframe').count(), 0)
  assert.deepEqual(errors, [])
  console.log(engine, 'offline archive, cancellation and rerun passed')
} finally {
  await browser.close()
}
