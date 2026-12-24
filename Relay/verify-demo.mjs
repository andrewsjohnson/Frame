import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { chromium, firefox, webkit } from 'playwright-core'

const engine = { chromium, firefox, webkit }[process.env.RELAY_ENGINE ?? 'chromium']
const file = process.argv[2]
  ? pathToFileURL(resolve(process.argv[2]))
  : new URL('./Relay-Demo.html', import.meta.url)
const browser = await engine.launch({
  executablePath: engine === chromium ? process.env.RELAY_CHROME : undefined
})
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
  const failures = []
  page.on('pageerror', (e) => failures.push(e.message))
  const url = 'http://localhost/search-demo'
  const body = readFileSync(file)
  await page.route(/^https?:/, (route) => {
    if (route.request().url() === url)
      return route.fulfill({ body, contentType: 'text/html;charset=utf-8' })
    failures.push('Unexpected request ' + route.request().url())
    return route.abort()
  })
  const search = page.getByLabel('Search issues')
  const verify = async (count) => {
    await page.waitForFunction(
      (n) => document.querySelector('h1 small')?.textContent === String(n),
      count
    )
    assert.equal(await page.locator('li:not([hidden]) > .issue-link').count(), count)
    assert.equal(await page.locator('.issue-link').count(), 1000)
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      true
    )
    assert.deepEqual(failures, [])
  }
  await page.goto(file.href)
  await verify(1000)
  if (process.env.RELAY_SCREENSHOT) await page.screenshot({ path: process.env.RELAY_SCREENSHOT })
  await page.evaluate(() => {
    window.initialRows = Array.from(document.querySelectorAll('.table li'))
  })
  for (const [text, count] of [
    ['FR-11', 11],
    ['fr-10', 109],
    ['', 1000]
  ]) {
    await search.fill(text)
    await verify(count)
    assert.ok(
      await page.evaluate(() =>
        Array.from(document.querySelectorAll('.table li')).every((el, i) => el === window.initialRows[i])
      )
    )
  }
  // Offscreen desktop rows must preserve the scroll range and be focusable
  // without first visiting all intervening rows. Force focus via Relay's
  // own shortcut, then navigate around the end of the list.
  const last = page.locator('li:not([hidden]) > .issue-link').last()
  const first = page.locator('li:not([hidden]) > .issue-link').first()
  const height = await page.evaluate(() => document.documentElement.scrollHeight)
  await search.evaluate((el) => el.blur())
  for (const [key, item] of [
    ['k', last],
    ['j', first]
  ]) {
    await page.keyboard.press(key)
    await page.waitForFunction(() => {
      const active = document.activeElement
      const rect = active.getBoundingClientRect()
      return (
        active.matches('.issue-link') && rect.height > 0 && rect.top >= 0 && rect.bottom <= innerHeight
      )
    })
    assert.ok(await item.evaluate((el) => el === document.activeElement))
    assert.equal(await page.evaluate(() => document.documentElement.scrollHeight), height)
  }
  await page.evaluate(() => window.scrollTo(0, 0))
  await page.setViewportSize({ width: 360, height: 780 })
  await search.fill('FR-11')
  await verify(11)
  if (process.env.RELAY_MOBILE) await page.screenshot({ path: process.env.RELAY_MOBILE })

  // Narrow layouts estimate the height of unseen, wrapping rows. Verify
  // that a keyboard jump across the board reveals the actual focused link.
  for (const width of [320, 390, 768]) {
    await page.setViewportSize({ width, height: 740 })
    await search.fill('')
    await verify(1000)
    await search.evaluate((el) => el.blur())
    for (const [key, item] of [
      ['k', last],
      ['j', first]
    ]) {
      await page.keyboard.press(key)
      await page.waitForFunction(() => {
        const el = document.activeElement
        const r = el.getBoundingClientRect()
        const title = el.querySelector('.subject')
        return (
          title &&
          r.height > 0 &&
          r.top >= 0 &&
          r.bottom <= innerHeight &&
          title.clientHeight >= title.scrollHeight &&
          title.innerText.length > 0
        )
      })
      assert.ok(await item.evaluate((el) => el === document.activeElement))
    }
    await search.fill('FR-11')
    await verify(11)
  }

  // Serve the same bytes in an origin with an existing unrelated board.
  // A read would display no issues. A write would replace the sentinel.
  await page.addInitScript(() => {
    if (location.protocol === 'http:' && !localStorage.getItem('frame-relay:v1'))
      localStorage.setItem('frame-relay:v1', '{"revision":5,"issues":[]}')
  })
  await page.goto(url)
  await verify(1000)
  await search.fill('FR-11')
  await verify(11)
  const link = page.locator('li:not([hidden]) > .issue-link').first()
  const subject = link.locator('.subject')
  const before = await subject.innerText()
  await link.click()
  const input = page.locator('[data-frame-part=title]')
  await input.fill('Check offline search')
  await input.press('Control+Enter')
  await page.locator('[data-frame-part=editor]').waitFor({ state: 'hidden' })
  assert.equal(await subject.innerText(), 'Check offline search')
  assert.equal(
    await page.evaluate(() => localStorage.getItem('frame-relay:v1')),
    '{"revision":5,"issues":[]}'
  )
  await page.reload()
  await verify(1000)
  await search.fill('FR-11')
  await verify(11)
  assert.equal(await subject.innerText(), before)
  console.log(engine.name(), 'offline demo, 1,000 row identities, edits and isolated storage passed')
} finally {
  await browser.close()
}
