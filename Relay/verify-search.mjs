// Exercise the packaged app in a disposable profile. The sparse hits leave
// large gaps before, between and after the rows accessible to the keyboard.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { chromium, firefox, webkit } from 'playwright-core'

const engine = { chromium, firefox, webkit }[process.env.RELAY_ENGINE || 'chromium']
const named = { 580: 'Cedar trail', 393: 'Aspen trail', 192: 'Birch trail' }
const board = {
  revision: 1,
  issues: Array.from({ length: 500 }, (_, i) => {
    const id = 101 + i
    return {
      id,
      title: named[id] ?? 'Task ' + id,
      notes: 'Draft ' + id,
      project: 1,
      status: 1,
      owner: 0,
      priority: 2
    }
  })
}
const recent = board.issues.map((i) => i.id).reverse()
const hits = [580, 393, 192]
const tasks = recent.filter((id) => !hits.includes(id)).reverse()
const browser = await engine.launch(
  engine === chromium
    ? {
        executablePath: process.env.RELAY_CHROME,
        channel: process.env.RELAY_CHROME ? undefined : 'chrome'
      }
    : {}
)
try {
  const page = await browser.newPage({ viewport: { width: 1370, height: 825 }, reducedMotion: 'reduce' })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const url = 'http://localhost/relay'
  const body = readFileSync(new URL('./Relay.html', import.meta.url))
  await page.route('**/*', (r) =>
    r.request().url() === url ? r.fulfill({ body, contentType: 'text/html;charset=utf-8' }) : r.abort()
  )
  await page.addInitScript(
    (value) => localStorage.setItem('frame-relay:v1', JSON.stringify(value)),
    board
  )
  await page.goto(url)
  const search = page.getByLabel('Search issues')
  const all = page.getByLabel('Select all visible issues')
  const key = (k) => page.keyboard.press(k)
  const field = page.locator('.table fieldset')
  const visible = field.locator('li:not([hidden]) .issue-link')
  const title = page.locator('[data-frame-part=title]')
  const editor = page.locator('[data-frame-part=editor]')
  const link = (id) => field.locator('a[href="#FR-' + id + '"]')
  const focused = async (target) =>
    assert.ok(
      await target.evaluate((node) => node === document.activeElement),
      'Expected focus on ' + target
    )
  async function expectRows(ids) {
    await page.waitForFunction(
      (n) => document.querySelector('h1 small')?.textContent === String(n),
      ids.length
    )
    assert.deepEqual(
      await visible.evaluateAll((links) => links.map((l) => Number(l.hash.slice(4)))),
      ids
    )
    assert.equal(
      await field
        .locator('li[hidden]')
        .evaluateAll((rows) => rows.every((r) => getComputedStyle(r).display === 'none')),
      true
    )
    assert.equal(await field.locator('li[hidden] input:checked,li[hidden].selected').count(), 0)
    if (ids.length)
      assert.equal(await page.locator('footer').textContent(), ids.length + ' of 500 issues')
    else {
      assert.ok(await all.isDisabled())
      await page.getByText('No matching issues', { exact: true }).waitFor()
    }
  }
  const selected = async (ids) => {
    const actual = await field
      .locator('li input:checked')
      .evaluateAll((boxes) => boxes.map((b) => Number(b.nextElementSibling.hash.slice(4))))
    assert.deepEqual(actual, ids)
    assert.equal(await field.locator('li.selected').count(), ids.length)
  }
  async function filter(term, ids) {
    await search.fill(term)
    await expectRows(ids)
    await focused(search)
    await selected([])
  }
  await expectRows(recent)
  await field.evaluate((el) => {
    window.savedRows = [...el.querySelectorAll('li')].map((row) => [
      row,
      row.querySelector('input'),
      row.querySelector('a')
    ])
  })
  async function retained() {
    assert.ok(
      await field.evaluate((el) =>
        window.savedRows.every(
          ([row, box, a]) =>
            el.contains(row) && row.querySelector('input') === box && row.querySelector('a') === a
        )
      ),
      'A row, checkbox or link was remounted on an unchanged board'
    )
  }
  await page.getByLabel('Select FR-600', { exact: true }).check()
  await filter('  TrAiL  ', hits)
  await retained()
  assert.equal(await field.getByRole('link').count(), hits.length)
  assert.equal(await field.getByRole('checkbox').count(), hits.length)
  await all.focus()
  if (engine === chromium) {
    // WebKit's default Tab policy differs from Chromium's.
    await key('Tab')
    await focused(page.getByLabel('Select FR-580', { exact: true }))
    await key('Tab')
    await focused(link(580))
    await key('Tab')
    await focused(page.getByLabel('Select FR-393', { exact: true }))
    await key('Shift+Tab')
    await focused(link(580))
    await all.focus()
  }
  for (const [shortcut, id] of [
    ['j', 580],
    ['k', 192],
    ['j', 580],
    ['j', 393]
  ]) {
    await key(shortcut)
    await focused(link(id))
  }
  await key('x')
  await selected([393])
  await key('Enter')
  await title.waitFor()
  assert.equal(await title.inputValue(), 'Aspen trail')
  await key('Escape')
  await editor.waitFor({ state: 'hidden' })
  await focused(link(393))
  await all.check()
  await selected(hits)
  await filter('birch trail', [192])
  await filter('nothing matches', [])
  await retained()
  assert.equal(await field.getByRole('link').count(), 0)
  assert.equal(await field.getByRole('checkbox').count(), 0)
  await key('Escape')
  await expectRows(recent)
  await retained()
  await filter('draft 393', [393])
  await filter('', recent)
  await retained()
  await page.evaluate(() => delete window.savedRows)

  // Sorting while filtered must not restore the full board in its old order.
  await filter('trail', hits)
  await page.getByLabel('Sort issues').selectOption('Alphabetical')
  await expectRows([393, 192, 580])
  await filter('', [393, 192, 580, ...tasks])
  await filter('trail', [393, 192, 580])
  assert.equal(await field.locator('li[hidden]').count(), 497)
  await all.check()
  await page.getByLabel('Set assignee', { exact: true }).selectOption('3')
  await page.locator('.bulk').waitFor({ state: 'hidden' })
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('frame-relay:v1')))
  assert.equal(saved.issues.length, 500)
  for (const item of saved.issues) assert.equal(item.owner, hits.includes(item.id) ? 3 : 0)
  await expectRows([393, 192, 580])
  await selected([])

  // Exercise both a move and removal from the active filter. After clearing,
  // the new title and draft must survive the trip through the retained list.
  async function rename(id, from, to) {
    await link(id).focus()
    await key('Enter')
    await title.waitFor()
    assert.equal(await title.inputValue(), from)
    await title.fill(to)
    await key('Control+Enter')
    await editor.waitFor({ state: 'hidden' })
  }
  await rename(393, 'Aspen trail', 'Willow trail')
  await expectRows([192, 580, 393])
  await focused(link(393))
  await filter('', [192, 580, ...tasks, 393])
  await filter('trail', [192, 580, 393])
  await rename(393, 'Willow trail', 'Alpine ridge')
  await expectRows([192, 580])
  await focused(search)
  await filter('', [393, 192, 580, ...tasks])
  assert.equal(await link(393).locator('.subject').textContent(), 'Alpine ridge')
  await filter('trail', [192, 580])
  await filter('never matches', [])
  await page.getByRole('button', { name: 'Clear filters' }).click()
  await expectRows(recent)
  await link(393).click()
  await title.waitFor()
  assert.equal(await title.inputValue(), 'Alpine ridge')
  assert.equal(await page.locator('textarea').inputValue(), 'Draft 393')
  assert.deepEqual(errors, [])
  console.log(
    engine.name(),
    'retained rows, hidden controls, keyboard, selection, filtered saves and sort passed'
  )
} finally {
  await browser.close()
}
