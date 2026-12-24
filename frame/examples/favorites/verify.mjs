import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { buildFavorites } from './build.mjs'

const require = createRequire(new URL('../../../benchmarks/react/package.json', import.meta.url))
const { chromium } = require('playwright-core')
const browser = await chromium.launch({ executablePath: process.env.CHROME })
try {
  const page = await browser.newPage({ viewport: { width: 1000, height: 820 }, offline: true })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('request', (r) => errors.push(r.url()))
  await page.setContent(buildFavorites())
  const button = (name) => page.getByRole('button', { name, exact: true })
  const shelf = page.locator('[data-frame-part="shelf"]')
  const counts = async () =>
    (await page.locator('[data-frame-part="reads"]').allTextContents()).map((s) =>
      Number(s.split(' · ')[1])
    )
  await page.getByText('List reads · 1').waitFor()
  await page.locator('[data-frame-part="card"] [data-frame-part="reads"]').nth(2).waitFor()
  assert.deepEqual(await counts(), [1, 1, 1, 1])

  await button('Star Pikachu').click()
  assert.ok(await button('Remove Pikachu').isDisabled())
  assert.deepEqual(await counts(), [1, 1, 1, 1])
  await shelf.getByText('Pikachu', { exact: true }).waitFor()
  await page.getByText('Detail reads · 2').waitFor()
  assert.deepEqual(await counts(), [1, 2, 1, 2])

  await page.setViewportSize({ width: 360, height: 800 })
  await page.getByRole('checkbox').check()
  await button('Remove Pikachu').click()
  assert.ok(await button('Star Pikachu').isDisabled())
  await page.getByText('Save refused.', { exact: false }).waitFor()
  assert.ok(await button('Remove Pikachu').isEnabled())
  assert.deepEqual(await counts(), [1, 2, 1, 2])
  assert.ok(await shelf.getByText('Pikachu', { exact: true }).isVisible())
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))

  await page.getByRole('checkbox').uncheck()
  await button('Remove Pikachu').click()
  await shelf.getByText('No favorites yet.').waitFor()
  await page.getByText('Detail reads · 3').waitFor()
  assert.deepEqual(await counts(), [1, 3, 1, 3])
  assert.deepEqual(errors, [])
  console.log('Favorites passed offline, including rollback and selective refresh.')
} finally {
  await browser.close()
}
