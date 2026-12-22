import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
const b = await chromium.launch({
  executablePath: process.env.FRAME_CHROME || undefined,
  channel: process.env.FRAME_CHROME ? undefined : 'chrome'
})
try {
  const page = await b.newPage({ viewport: { width: 1440, height: 960 } })
  page.setDefaultTimeout(30000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(new URL('../demo/Playground.html#Content', import.meta.url).href)
  await page.getByRole('button', { name: /Add one/ }).click()
  await page.getByText('1 pts', { exact: true }).waitFor()
  const field = page.locator('textarea[aria-autocomplete="list"]').first()
  await field.focus()
  await field.evaluate((el) => {
    const at = el.value.indexOf('header {')
    el.setSelectionRange(at, at + 6)
  })
  await page.keyboard.type('hea', { delay: 90 })
  await page.getByRole('option', { name: 'header', exact: true }).click()
  assert.match(await field.inputValue(), /header \{/)
  await page.waitForFunction(
    () =>
      document.querySelector('textarea[aria-autocomplete=list]').getAttribute('aria-invalid') === 'false'
  )
  await page.getByText('1 pts', { exact: true }).waitFor()
  await page.getByRole('button', { name: 'Again', exact: true }).click()
  await page.getByText('2 pts', { exact: true }).waitFor()
  assert.deepEqual(errors, [])
  console.log('completion and live update passed')
} finally {
  await b.close()
}
