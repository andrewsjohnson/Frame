import { launch } from './browser.mjs'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'
const browser = await launch()
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.route(/^https?:/, (route) => {
    errors.push('Unexpected network request')
    return route.abort()
  })
  await page.goto(pathToFileURL(process.argv[2] || 'Frame-Direct-Benchmark.html').href)
  await page.locator('#Direct button').waitFor()
  assert.deepEqual(errors, [])
  assert.equal(await page.evaluate(() => document.body.scrollWidth), 390)
  for (const id of ['Direct', 'Current', 'Memo']) {
    const r = page.locator('#' + id)
    await r.locator('input').press('ArrowRight')
    await r.locator('button').click()
    assert.equal(await r.locator('h2').textContent(), 'Count is 2')
  }
  await page.locator('#run').click()
  await page.waitForFunction(() => !document.getElementById('run').disabled, null, { timeout: 240000 })
  console.log(await page.locator('#status').innerText(), await page.locator('table').innerText())
  assert.match(await page.locator('#status').innerText(), /passed/)
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
