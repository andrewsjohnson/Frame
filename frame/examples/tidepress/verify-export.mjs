// Run after npm run offline. Hold each real worker's first message to test
// overlapping clicks and edits without a race against a fast renderer.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { chromium } from 'playwright-core'

const app = new URL('../../demo/Tidepress.html', import.meta.url)
const browser = await chromium.launch({
  executablePath: process.env.TIDEPRESS_CHROME || undefined,
  channel: process.env.TIDEPRESS_CHROME ? undefined : 'chrome',
  args: ['--disable-gpu', '--disable-accelerated-2d-canvas']
})
try {
  const page = await browser.newPage({ acceptDownloads: true })
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto(app.href)
  const button = page.locator('header > button.export')
  await button.waitFor()
  await page.evaluate(() => {
    const post = Worker.prototype.postMessage
    const stop = Worker.prototype.terminate
    const make = URL.createObjectURL
    const drop = URL.revokeObjectURL
    const state = (window.exportTest = { started: 0, stopped: 0, scripts: new Set(), images: [] })
    Worker.prototype.postMessage = function (...args) {
      state.started++
      state.run = () => post.apply(this, args)
    }
    Worker.prototype.terminate = function () {
      state.stopped++
      stop.call(this)
    }
    URL.createObjectURL = (blob) => {
      const url = make.call(URL, blob)
      if (blob.type === 'text/javascript') state.scripts.add(url)
      if (blob.type === 'image/png') state.images.push(blob)
      return url
    }
    URL.revokeObjectURL = (url) => {
      state.scripts.delete(url)
      drop.call(URL, url)
    }
    state.summary = () => [state.started, state.stopped, state.scripts.size]
  })
  const jobs = () => page.evaluate(() => window.exportTest.summary())
  await button.click()
  assert.equal(await button.getAttribute('aria-busy'), 'true')
  assert.ok(await button.isDisabled())
  await page.getByRole('status').filter({ hasText: 'Exporting PNG…' }).waitFor({ state: 'attached' })
  await button.evaluate((el) => el.click())
  assert.deepEqual(await jobs(), [1, 0, 1])

  // Editing while the worker is busy must not change the exported draft.
  const title = page.getByRole('textbox', { name: 'Title', exact: true })
  await title.fill('Later edit')
  await page.getByRole('button', { name: 'Grove', exact: true }).click()
  const complete = page.waitForEvent('download')
  await page.evaluate(() => window.exportTest.run())
  const original = await complete
  assert.equal(original.suggestedFilename(), 'High-tide.png')
  const png = readFileSync(await original.path())
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [4000, 2160])
  assert.equal(await title.inputValue(), 'Later edit')
  assert.deepEqual(await jobs(), [1, 1, 0])

  // Simulate a host that refuses to start a worker. An encoder failure
  // must release the guard and make retry available.
  await page.getByRole('button', { name: 'Pacific', exact: true }).click()
  await page.evaluate(() => {
    window.Worker = class {
      constructor() {
        throw Error('Worker unavailable')
      }
    }
    // A timer scheduled while tracing the first ridge must run before
    // encoding, even on a machine that can finish a layer in one frame.
    const stroke = CanvasRenderingContext2D.prototype.stroke
    CanvasRenderingContext2D.prototype.stroke = function (...args) {
      if (this.canvas.width === 4000) {
        CanvasRenderingContext2D.prototype.stroke = stroke
        setTimeout(() => {
          window.exportTest.resumed = true
        }, 0)
      }
      return stroke.apply(this, args)
    }
    const encode = HTMLCanvasElement.prototype.toBlob
    HTMLCanvasElement.prototype.toBlob = function (done) {
      window.exportTest.yielded = window.exportTest.resumed === true
      HTMLCanvasElement.prototype.toBlob = encode
      done(null)
    }
  })
  await button.click()
  await page.getByRole('button', { name: 'Retry PNG' }).waitFor()
  assert.equal(await page.evaluate(() => window.exportTest.yielded), true)
  const retried = page.waitForEvent('download')
  await button.click()
  const file = await retried
  assert.equal(file.suggestedFilename(), 'Later-edit.png')
  await file.path()
  // Chromium may use different compression settings on the two paths.
  // Compare decoded pixels, including the deterministic paper grain.
  const difference = await page.evaluate(async () => {
    const ctx = new OffscreenCanvas(4000, 2160).getContext('2d', { willReadFrequently: true })
    const decode = async (image) => {
      const bitmap = await createImageBitmap(image)
      ctx.drawImage(bitmap, 0, 0)
      bitmap.close()
      return ctx.getImageData(0, 0, 4000, 2160).data
    }
    const [original, retry] = window.exportTest.images
    const a = await decode(original)
    const b = await decode(retry)
    let total = 0,
      edges = 0
    for (let i = 0; i < a.length; i++) {
      if (i % 4 === 3) continue
      const delta = Math.abs(a[i] - b[i])
      total += delta
      if (delta >= 8) edges++
    }
    const channels = 4000 * 2160 * 3
    return { mean: total / channels, fractionAboveSeven: edges / channels }
  })
  // Skia rasterizes a few edge samples differently off the main thread.
  // Allow at most 0.05 levels out of 255 on average and a difference of
  // eight levels or more on fewer than one in a thousand color channels.
  assert.ok(difference.mean < 0.05 && difference.fractionAboveSeven < 0.001, JSON.stringify(difference))
  assert.deepEqual(await jobs(), [1, 1, 0])
  assert.ok(await button.isEnabled())
  assert.deepEqual(errors, [])
  console.log(
    'Export passed. One worker, draft snapshot, fallback, retry and pixel comparison.',
    difference
  )
} finally {
  await browser.close()
}
