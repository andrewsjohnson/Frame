// Exercise the browser editing pipeline and platform accessibility tree.
// OS candidate windows and actual screen-reader speech still need a device.
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
const browser = await chromium.launch({
  executablePath: process.env.TIDEPRESS_CHROME || undefined,
  channel: process.env.TIDEPRESS_CHROME ? undefined : 'chrome',
  args: ['--disable-gpu']
})
try {
  const p = await browser.newPage({
    viewport: { width: 320, height: 200 },
    deviceScaleFactor: 4,
    reducedMotion: 'reduce'
  })
  p.setDefaultTimeout(15000)
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  await p.goto(new URL('../../demo/Tidepress.html', import.meta.url).href)
  const title = p.getByRole('textbox', { name: 'Title', exact: true })
  await title.waitFor()
  const session = await p.context().newCDPSession(p)
  const focused = () => p.evaluate(() => document.activeElement.getAttribute('aria-label'))
  const keyboard = async (key) => {
    await p.keyboard.press(key)
    await p.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
    )
  }
  await keyboard('Tab')
  assert.equal(await focused(), 'About this studio')
  await keyboard('Enter')
  await p.getByRole('dialog', { name: 'About Tidepress' }).waitFor()
  assert.equal(
    await p.evaluate(() => document.querySelector('dialog').contains(document.activeElement)),
    true
  )
  await keyboard('Escape')
  assert.equal(await focused(), 'About this studio')
  const order = []
  for (let i = 0; i < 40; i++) {
    await keyboard('Tab')
    const info = await p.evaluate(() => {
      const el = document.activeElement
      if (el === document.body) return null
      const box = el.getBoundingClientRect()
      const x = (Math.max(0, box.left) + Math.min(innerWidth, box.right)) / 2
      const y = (Math.max(0, box.top) + Math.min(innerHeight, box.bottom)) / 2
      return {
        label: el.getAttribute('aria-label') || el.textContent.trim(),
        visible: el.contains(document.elementFromPoint(x, y)),
        overflow: document.documentElement.scrollWidth > innerWidth
      }
    })
    if (!info || info.label === 'About this studio') break
    assert.ok(info.visible && !info.overflow, JSON.stringify(info))
    order.push(info.label)
  }
  for (const key of ['Title', 'Line density', 'Search prints', 'Open High tide'])
    assert.ok(order.includes(key), key)
  await title.focus()
  await title.press('ControlOrMeta+a')
  await title.evaluate((el) => {
    window.compositionLog = []
    for (const type of ['compositionstart', 'compositionupdate', 'compositionend']) {
      el.addEventListener(type, (e) => window.compositionLog.push([type, e.isTrusted, e.data]))
    }
  })
  // Cancel a real browser composition, then start a new one. A successful
  // conversion after cancellation must still require an explicit save.
  const compose = (text) =>
    session.send('Input.imeSetComposition', {
      text,
      selectionStart: text.length,
      selectionEnd: text.length
    })
  await compose('あお')
  await compose('')
  const cancelled = await p.evaluate(() => window.compositionLog.splice(0))
  // Chromium can mark the protocol's empty compositionend untrusted.
  // Require an actual browser start and update, then an empty end and no save.
  assert.equal(cancelled.at(-1)[0], 'compositionend')
  assert.equal(cancelled.at(-1)[2], '')
  assert.ok(
    cancelled.some(([type, trusted, data]) => type === 'compositionupdate' && trusted && data === 'あお')
  )
  assert.ok(cancelled.some(([type, trusted]) => type === 'compositionstart' && trusted))
  assert.equal(await focused(), 'Title')
  assert.equal(await p.evaluate(() => localStorage.getItem('tidepress:v1')), null)
  assert.equal(await p.getByRole('alert').count(), 0)
  await title.press('ControlOrMeta+a')
  for (const text of ['あお', '青い海']) {
    await compose(text)
    assert.equal(await title.inputValue(), text)
  }
  await session.send('Input.insertText', { text: '青い海' })
  assert.equal(await title.inputValue(), '青い海')
  const events = await p.evaluate(() => window.compositionLog)
  assert.ok(events.some((e) => e[0] === 'compositionupdate' && e[1] && e[2] === '青い海'))
  assert.equal(events[0][0], 'compositionstart')
  assert.equal(events.at(-1)[0], 'compositionend')
  assert.equal(await p.evaluate(() => localStorage.getItem('tidepress:v1')), null)
  await p.evaluate(() => {
    const set = Storage.prototype.setItem
    Storage.prototype.setItem = function (...args) {
      if (args[0] === 'tidepress:v1') {
        Storage.prototype.setItem = set
        throw new DOMException('Write denied', 'QuotaExceededError')
      }
      return set.apply(this, args)
    }
  })
  await keyboard('Enter')
  await p.getByRole('alert').filter({ hasText: 'Could not save' }).waitFor()
  assert.equal(await focused(), 'Title')
  assert.equal(await title.inputValue(), '青い海')
  const { nodes } = await session.send('Accessibility.getFullAXTree')
  const alert = nodes.find((n) => n.role?.value === 'alert' && !n.ignored)
  assert.ok(alert?.properties.some((prop) => prop.name === 'live' && prop.value.value === 'assertive'))
  assert.ok(nodes.some((n) => n.name?.value?.includes('Could not save') && !n.ignored))
  assert.ok(
    nodes.some(
      (n) => n.role?.value === 'textbox' && n.name?.value === 'Title' && n.value?.value === '青い海'
    )
  )
  await keyboard('Enter')
  await p.waitForFunction(() => localStorage.getItem('tidepress:v1')?.includes('青い海'))
  await p.reload()
  await p.getByRole('button', { name: 'Open 青い海' }).waitFor()
  assert.deepEqual(errors, [])
  console.log(
    JSON.stringify({
      controls: order.length,
      cancellation: cancelled,
      composition: events,
      alert: 'assertive',
      retry: 'persisted'
    })
  )
} finally {
  await browser.close()
}
