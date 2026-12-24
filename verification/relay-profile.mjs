// Repeat a bounded search in the real standalone demo. Throttling approximates
// a slower CPU. It cannot reproduce a phone GPU or a mobile memory ceiling.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
const { chromium } = createRequire(new URL('../Relay/package.json', import.meta.url))('playwright-core')
const file = process.argv[2]
  ? pathToFileURL(resolve(process.argv[2]))
  : new URL('../Relay/Relay-Demo.html', import.meta.url)
const sdk = JSON.parse(readFileSync(new URL('../frame/package.json', import.meta.url)))
const browser = await chromium.launch({ executablePath: process.env.RELAY_CHROME })
const report = {
  frame: sdk.version,
  chromium: browser.version(),
  node: process.version,
  documentSha256: createHash('sha256').update(readFileSync(file)).digest('hex'),
  cycles: 7,
  profiles: []
}
try {
  for (const [width, height, rate] of [
    [1280, 800, 1],
    [390, 844, 1],
    [390, 844, 4]
  ]) {
    const page = await browser.newPage({ viewport: { width, height }, reducedMotion: 'reduce' })
    const errors = []
    page.on('pageerror', (err) => errors.push(err.message))
    page.on('request', (req) => {
      if (/^https?:/.test(req.url())) errors.push(req.url())
    })
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Emulation.setCPUThrottlingRate', { rate })
    await page.goto(file.href)
    const field = page.getByLabel('Search issues')
    await field.waitFor()
    await page.evaluate(async () => {
      await document.fonts.ready
      window.rowsForCheck = [...document.querySelectorAll('.table li')]
      if (window.rowsForCheck.length !== 1000) throw Error('Use the 1000-issue demo')
    })
    const sample = async (text, matches) => {
      // The event runs through the normal input handler. Flush layout first.
      // Verify the DOM and collect heap after the callbacks, outside the timer.
      const clocks = await field.evaluate(async (input, text) => {
        void document.body.offsetHeight
        const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
        const start = performance.now()
        set.call(input, text)
        input.dispatchEvent(new Event('input', { bubbles: true }))
        await Promise.resolve()
        void document.body.offsetHeight
        const layoutMs = performance.now() - start
        await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
        return { layoutMs, framesMs: performance.now() - start }
      }, text)
      const observation = await page.evaluate(() => {
        const rows = [...document.querySelectorAll('.table li')]
        return {
          visible: rows.filter((x) => !x.hidden).length,
          retained: rows.filter((x, i) => x === window.rowsForCheck[i]).length,
          mounted: rows.length,
          noOverflow: document.documentElement.scrollWidth <= innerWidth
        }
      })
      assert.deepEqual(observation, {
        visible: matches,
        retained: 1000,
        mounted: 1000,
        noOverflow: true
      })
      assert.ok(clocks.framesMs >= clocks.layoutMs && clocks.layoutMs > 0)
      return { ...clocks, ...observation }
    }
    const heap = async () => {
      await cdp.send('HeapProfiler.collectGarbage')
      const { usedSize } = await cdp.send('Runtime.getHeapUsage')
      assert.ok(usedSize > 0)
      return usedSize
    }
    const profile = { width, height, rate, cycles: [] }
    await sample('FR-11', 11)
    await sample('', 1000)
    profile.initialHeap = await heap()
    for (let i = 0; i < report.cycles; i++) {
      const filter = await sample('FR-11', 11)
      const filteredHeap = await heap()
      const restore = await sample('', 1000)
      profile.cycles.push({ filter, filteredHeap, restore, restoredHeap: await heap() })
    }
    assert.deepEqual(errors, [])
    report.profiles.push(profile)
    await page.close()
  }
} finally {
  await browser.close()
}
writeFileSync(process.argv[3] ?? 'relay-profile.json', JSON.stringify(report, null, 2) + '\n')
