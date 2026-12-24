import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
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
const source = new URL('./Relay.html', import.meta.url)
const server = createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/html;charset=utf-8' })
  res.end(readFileSync(source))
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port + '/'
const errors = []
const axe = createRequire(import.meta.url).resolve('axe-core/axe.min.js')
async function scan(page, label) {
  await page.addScriptTag({ path: axe })
  const violations = await page.evaluate(async () =>
    (
      await window.axe.run(document, {
        runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] }
      })
    ).violations.map((v) => [v.id, ...v.nodes.slice(0, 3).map((n) => n.target)])
  )
  console.log(label, JSON.stringify(violations))
  if (violations.length) errors.push(violations)
}
async function exercise(url) {
  console.log(engine.name(), browser.version(), url.startsWith('file') ? 'offline' : 'http')
  const ctx = await browser.newContext({ viewport: { width: 1370, height: 825 } })
  const p = await ctx.newPage()
  p.on('pageerror', (e) => errors.push(e.message))
  p.setDefaultTimeout(15000)
  const q = (s) => p.locator(s)
  const button = (name) => p.getByRole('button', { name, exact: true })
  const title = q('[data-frame-part=title]')
  const links = q('li:not([hidden]) > .issue-link')
  // A newly inserted row with content-visibility:auto can already have its
  // DOM text before WebKit exposes innerText. Check both on the same link.
  const firstRow = async (expected) => {
    const link = await links.first().elementHandle()
    assert.match(await link.textContent(), expected)
    await p.waitForFunction((el) => el.isConnected && el.innerText.trim().length > 0, link)
    assert.match(await link.innerText(), expected)
    assert.ok(await links.first().evaluate((first, el) => first === el, link))
    await link.dispose()
  }
  const key = (x) => p.keyboard.press(x)
  const drawer = q('[data-frame-part=editor]')
  const save = async () => {
    await button('Save issue').click()
    await drawer.waitFor({ state: 'hidden' })
  }
  await p.goto(url)
  await links.first().waitFor()
  assert.equal(await links.count(), 18)
  await scan(p, 'desktop')
  await key('/')
  await p.keyboard.type('FR-115')
  await p.waitForFunction(() => document.querySelectorAll('li:not([hidden]) > .issue-link').length === 1)
  await key('Escape')
  await p.getByLabel('Sort issues').selectOption('Alphabetical')
  await firstRow(/upgrade example/)
  await p.getByLabel('Sort issues').selectOption('Recent')
  await p.getByRole('button', { name: /^Compiler/ }).click()
  assert.equal(await links.count(), 4)
  await p.getByRole('button', { name: /^All issues/ }).click()
  await key('j')
  await key('Enter')
  await title.waitFor()
  assert.ok(p.url().endsWith('#FR-118'))
  await title.fill('X')
  await button('Save issue').click()
  await p.getByText(/3–120/).waitFor()
  assert.equal(await title.inputValue(), 'X')
  assert.equal(await title.evaluate((input) => input === document.activeElement), true)
  await firstRow(/Keep drafts/)
  await scan(p, 'refused')
  await title.fill('Persist this title')
  await q('textarea').fill('Persistent notes')
  await p.getByRole('combobox', { name: 'Assignee' }).selectOption('3')
  await save()
  await p.reload()
  await p.getByText('Persist this title').waitFor()
  await links.first().click()
  assert.equal(await q('textarea').inputValue(), 'Persistent notes')
  await key('Escape')
  await drawer.waitFor({ state: 'hidden' })
  await key('c')
  await title.fill('New issue created')
  await key('Control+Enter')
  await drawer.waitFor({ state: 'hidden' })
  assert.equal(await links.count(), 19)
  await firstRow(/FR-119/)
  // Exercise selection through a link shortcut, the native checkbox and
  // clearing a partial selection. The memoized content must keep its focus.
  const newest = p.getByLabel('Select FR-119')
  const all = p.getByLabel('Select all visible issues')
  await links.first().focus()
  await key('x')
  await q('li.selected').waitFor()
  assert.ok(await newest.isChecked())
  assert.ok(await all.evaluate((el) => el.indeterminate))
  assert.ok(await links.first().evaluate((el) => el === document.activeElement))
  await key('Escape')
  await q('.bulk').waitFor({ state: 'hidden' })
  assert.equal(await q('li.selected').count(), 0)
  assert.ok(!(await newest.isChecked()))
  await newest.press('Space')
  assert.ok(await newest.isChecked())
  await p.getByLabel('Sort issues').selectOption('Alphabetical')
  await q('.bulk').waitFor({ state: 'hidden' })
  assert.equal(await q('li.selected, li input:checked').count(), 0)
  await p.getByLabel('Sort issues').selectOption('Recent')
  await newest.check()
  await p.getByLabel('Select FR-118').check()
  await p.getByLabel('Set status', { exact: true }).selectOption('4')
  await q('.bulk').waitFor({ state: 'hidden' })
  await button('Done').click()
  assert.equal(await links.count(), 7)
  await button('All').click()
  await key('?')
  await button('Close shortcuts').click()
  for (const width of [1041, 815, 640, 425, 375, 320]) {
    await p.setViewportSize({ width, height: 745 })
    assert.ok(
      await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      'overflow at ' + width
    )
  }
  await scan(p, 'mobile')
  await button('Open navigation').click()
  await p.getByRole('button', { name: /^Runtime/ }).click()
  await links.first().click()
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await key('Escape')
  await drawer.waitFor({ state: 'hidden' })
  await ctx.close()
}
try {
  await exercise(source.href)
  await exercise(origin)
  assert.deepEqual(errors, [])
  console.log('PASS')
} finally {
  server.close()
  await browser.close()
}
