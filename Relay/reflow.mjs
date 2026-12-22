// Reflow at a 1280 × 800 desktop's CSS viewport after 200% and 400% zoom.
// Exercise the keyboard path without relying on screenshots or font metrics.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { chromium, firefox, webkit } from 'playwright-core'

const engine = { chromium, firefox, webkit }[process.env.RELAY_ENGINE || 'chromium']
const browser = await engine.launch(
  engine === chromium
    ? {
        executablePath: process.env.RELAY_CHROME,
        channel: process.env.RELAY_CHROME ? undefined : 'chrome'
      }
    : {}
)
const errors = []
try {
  for (const width of [640, 320]) {
    const page = await browser.newPage({
      viewport: { width, height: (width * 5) / 8 },
      reducedMotion: 'reduce'
    })
    page.on('pageerror', (e) => errors.push(e.message))
    page.setDefaultTimeout(30000)
    await page.goto(new URL('./Relay.html', import.meta.url).href)
    await page.locator('.issue-link').first().waitFor()
    await page.evaluate(() => document.fonts.ready.then(() => true))
    const key = (k) => page.keyboard.press(k)
    const visible = async (selector) => {
      await page.waitForFunction((selector) => {
        const a = document.activeElement
        if (!a?.matches(selector)) return false
        const r = a.getBoundingClientRect()
        return a.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2))
      }, selector)
      const overflow = await page.evaluate(() =>
        [...document.querySelectorAll('html, .bulk, [data-frame-part=editor], fieldset, dialog[open]')]
          .filter((el) => el.scrollWidth > el.clientWidth + 1)
          .map((el) => el.className || el.tagName)
      )
      assert.deepEqual(overflow, [], 'horizontal overflow at ' + width + ' px')
    }
    await page.getByRole('button', { name: 'Open navigation' }).click()
    await visible('nav button')
    await key('Escape')
    await visible('[aria-label="Open navigation"]')
    await key('j')
    await visible('.issue-link')
    await key('x')
    await page.locator('.bulk').waitFor()
    await visible('.issue-link')
    for (const k of ['j', 'j', 'k']) {
      await key(k)
      await visible('.issue-link')
    }
    const selected = await page.locator(':focus').getAttribute('href')
    await key('Enter')
    await visible('[data-frame-part=title]')
    if (engine === chromium) {
      for (const field of [
        'textarea',
        'select',
        'select',
        'select',
        'select',
        '#dismiss',
        '[data-frame-part=title]'
      ]) {
        await key('Tab')
        await visible(field)
      }
      await key('Shift+Tab')
      await visible('#dismiss')
      await key('Shift+Tab')
      await visible('select')
    }
    if (width === 320) {
      await page.addScriptTag({ path: createRequire(import.meta.url).resolve('axe-core/axe.min.js') })
      const violations = await page.evaluate(async () =>
        (
          await window.axe.run(document, {
            runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] }
          })
        ).violations.map((v) => v.id)
      )
      assert.deepEqual(violations, [])
    }
    await key('Escape')
    await visible('.issue-link')
    assert.equal(await page.locator(':focus').getAttribute('href'), selected)
    await key('?')
    await page.locator('dialog[open]').waitFor()
    await key('Escape')
    await visible('.issue-link')
    assert.deepEqual(errors, [])
    console.log(engine.name(), width, 'reflow and keyboard checks passed')
    await page.close()
  }
} finally {
  await browser.close()
}
