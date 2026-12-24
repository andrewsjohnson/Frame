// Chromium-only. Keep forced collection and DOM enumeration out of timers.
import assert from 'node:assert/strict'

export async function searchMemory(page, rows) {
  const cdp = await page.context().newCDPSession(page)
  const search = page.getByLabel('Search issues')
  async function sample(value, matches) {
    if (value != null) await search.fill(value)
    await page.waitForFunction(
      (n) => document.querySelectorAll('.table li:not([hidden]) > .issue-link').length === n,
      matches
    )
    const data = await page.evaluate(async () => {
      // Allow layout and React's passive effects to settle.
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      const list = document.querySelector('.table fieldset')
      return {
        mounted: list.querySelectorAll('li').length,
        visible: list.querySelectorAll('li:not([hidden])').length,
        elements: list.querySelectorAll('*').length
      }
    })
    assert.equal(data.visible, matches)
    assert.ok(data.mounted >= data.visible && data.mounted <= rows)
    await cdp.send('HeapProfiler.collectGarbage')
    const { usedSize } = await cdp.send('Runtime.getHeapUsage')
    assert.ok(Number.isSafeInteger(usedSize) && usedSize > 0)
    return { ...data, heapBytes: usedSize }
  }
  try {
    await page.bringToFront()
    const initial = await sample(null, rows)
    const filtered = await sample('FR-11', 11)
    const restored = await sample('', rows)
    const repeated = await sample('FR-11', 11)
    assert.equal(filtered.mounted, repeated.mounted)
    assert.equal(filtered.elements, repeated.elements)
    assert.equal(initial.elements, restored.elements)
    return { initial, filtered, restored, repeated }
  } finally {
    await cdp.detach()
  }
}
