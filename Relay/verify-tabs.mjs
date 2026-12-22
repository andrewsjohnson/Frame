// Verify the packaged page with two tabs in one disposable browser profile.
// Only this HTML file is served from a fresh, loopback-only origin.
import { chromium, webkit, firefox } from 'playwright-core'
import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { once } from 'node:events'
import assert from 'node:assert/strict'

const html = readFileSync(new URL('./Relay.html', import.meta.url))
const engine = process.env.RELAY_ENGINE ?? 'chromium'
assert.ok(['chromium', 'firefox', 'webkit'].includes(engine))
const browser =
  engine === 'chromium'
    ? await chromium.launch({
        executablePath: process.env.RELAY_CHROME || undefined,
        channel: process.env.RELAY_CHROME ? undefined : 'chrome',
        args: ['--disable-gpu']
      })
    : await { webkit, firefox }[engine].launch()
const server = createServer((req, res) => {
  if (req.url !== '/') return res.writeHead(204).end()
  res
    .writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' })
    .end(html)
})
try {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const url = 'http://127.0.0.1:' + server.address().port + '/'
  const errors = []
  const context = await browser.newContext({ reducedMotion: 'reduce' })
  const title = (p) => p.getByRole('textbox', { name: 'Issue title', exact: true })
  const save = (p) => p.getByRole('button', { name: 'Save issue', exact: true })
  const get = (p, text) => p.getByText(text, { exact: true })
  // A saving preview and the row may briefly display the same title.
  // Check the persisted revision and the issue link independently.
  const committed = async (page, text, revision) => {
    await page.waitForFunction(
      n => JSON.parse(localStorage.getItem('frame-relay:v1'))?.revision === n,
      revision
    )
    await page.getByRole('link').getByText(text, { exact: true }).waitFor()
  }
  const open = async (hash) => {
    const p = await context.newPage()
    p.on('pageerror', (e) => errors.push(e.message))
    await p.goto(url + hash)
    await title(p).waitFor()
    return p
  }
  const a = await open('#new'),
    b = await open('#new')
  await title(a).fill('Left tab edit')
  await title(b).fill('Right tab edit')
  await save(a).click()
  await committed(a, 'Left tab edit', 1)
  await get(b, 'Review changes').waitFor()
  // Saving a stale version must not clobber the first create.
  await save(b).click()
  await b.waitForFunction(() => !document.querySelector('[data-frame-part=save]')?.disabled)
  const rows = () => a.evaluate(() => JSON.parse(localStorage.getItem('frame-relay:v1')))
  assert.equal((await rows()).revision, 1)
  assert.equal(await title(b).inputValue(), 'Right tab edit')
  await get(b, 'Review changes').click()
  await get(b, 'Keep my draft').click()
  await save(b).click()
  await committed(b, 'Right tab edit', 2)
  const { issues, revision } = await rows()
  assert.equal(revision, 2)
  const left = issues.find((i) => i.title === 'Left tab edit')
  const right = issues.find((i) => i.title === 'Right tab edit')
  assert.ok(left && right && left.id !== right.id)
  const reopened = await open('#FR-' + left.id)
  assert.equal(await title(reopened).inputValue(), left.title)
  // Simulate a quota refusal on this page only, then retry the same draft.
  await reopened.evaluate(() => {
    const fn = Storage.prototype.setItem
    Storage.prototype.setItem = function () {
      Storage.prototype.setItem = fn
      throw new DOMException('Quota', 'QuotaExceededError')
    }
  })
  await title(reopened).fill('Try again safely')
  await save(reopened).click()
  await reopened
    .getByText(/Browser storage is unavailable/)
    .first()
    .waitFor()
  assert.equal((await rows()).revision, 2)
  assert.equal(await title(reopened).inputValue(), 'Try again safely')
  await save(reopened).click()
  await committed(reopened, 'Try again safely', 3)
  const final = await rows()
  assert.equal(final.revision, 3)
  assert.equal(final.issues.find((i) => i.id === left.id).title, 'Try again safely')
  assert.deepEqual(errors, [])
  console.log(
    JSON.stringify({
      engine,
      browser: browser.version(),
      separateIds: [left.id, right.id],
      revision: final.revision,
      deepLink: true,
      quotaRetry: true,
      errors
    })
  )
} finally {
  server.close()
  await browser.close()
}
