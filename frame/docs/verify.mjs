import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { compile, formatFrame } from '../src/index.mjs'
const source = readFileSync(new URL('Save.frame', import.meta.url), 'utf8')
assert.throws(() => compile(source.replace('Conflict | ReadOnly', 'Conflict | ReadOnly | Archived')), {
  code: 'E0604'
})
assert.ok(
  readFileSync(new URL('start.md', import.meta.url), 'utf8').includes(
    formatFrame(readFileSync(new URL('../examples/Counter.frame', import.meta.url), 'utf8')).trim()
  )
)

const handbook = readFileSync(new URL('../demo/Handbook.html', import.meta.url), 'utf8')
assert.ok(handbook.includes('<h1>benchmarks/react/Issues.frame</h1>'))
assert.ok(!handbook.includes('Relay//'))
assert.ok(!handbook.includes('Relay/benchmarks/'))

const b = await chromium.launch({
  executablePath: process.env.FRAME_CHROME || undefined,
  channel: process.env.FRAME_CHROME ? undefined : 'chrome',
  args: ['--disable-gpu']
})
try {
  const p = await b.newPage({ viewport: { width: 1410, height: 970 } })
  const errors = [],
    other = []
  p.setDefaultTimeout(30000)
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('request', (req) => {
    if (req.url().startsWith('http')) other.push(req.url())
  })
  const url = new URL('../demo/Handbook.html', import.meta.url).href
  await p.goto(url)
  const btn = (name) => p.getByRole('button', { name, exact: true })
  await p.getByText('High tide', { exact: true }).waitFor()
  await btn('React + TypeScript').click()
  await p.locator('#react-source pre').waitFor()
  await btn('Frame').click()
  await p.getByRole('slider').press('ArrowRight')
  assert.equal(await p.locator('#slider output').textContent(), '2')
  const links = await p.evaluate(() =>
    [...document.querySelectorAll('a[href^="#"]')]
      .filter((x) => !document.getElementById(x.hash.slice(1)))
      .map((x) => x.hash)
  )
  console.log('Broken', links)
  await btn('Save').click()
  const draft = p.getByLabel('Draft', { exact: true })
  await draft.fill('After the rain')
  await btn('Reject').click()
  await p.getByText('High tide', { exact: true }).waitFor()
  assert.equal(await draft.inputValue(), 'After the rain')
  await btn('Save').click()
  await btn('Accept').click()
  await p.locator('#editor').getByText('After the rain', { exact: true }).waitFor()
  await p.locator('nav a[href="#start"]').click()
  // Navigation is hash-driven; wait for route() to finish moving focus
  // before sending keyboard input to the new chapter.
  await p.locator('nav a[href="#start"][aria-current="page"]').waitFor()
  const counter = p.locator('#counter')
  const step = counter.getByRole('slider', { name: 'Step', exact: true })
  await step.waitFor()
  assert.equal(await step.inputValue(), '1')
  await step.press('ArrowRight')
  await counter.getByRole('button', { name: 'Add 2', exact: true }).waitFor()
  await step.press('ArrowRight')
  await counter.getByRole('button', { name: 'Add 3', exact: true }).waitFor()
  await btn('Add 3').click()
  await btn('Add 3').click()
  await p.getByText('Doubled = 12', { exact: true }).waitFor()
  await btn('Reset').click()
  assert.equal(await step.inputValue(), '3')
  await p.locator('nav a[href="#arguments"]').click()
  const score = p.locator('#score')
  const order = await score.locator('h2,button').allTextContents()
  assert.deepEqual(
    order.map((s) => s.replace(/\s/g, '')),
    ['Score', '+Addone', 'Again']
  )
  await p
    .locator('#score')
    .getByRole('button', { name: /Add one/ })
    .click()
  await p.locator('#score').getByText('1 pts', { exact: true }).waitFor()
  await btn('Again').click()
  await p.locator('#score').getByText('2 pts', { exact: true }).waitFor()
  await btn('Search').click()
  await p.locator('dialog input').fill('effects')
  await p.locator('#results a').first().click()
  console.log('Search', p.url().split('#')[1])
  await p.setViewportSize({ width: 375, height: 895 })
  await btn('Chapters').click()
  await p.locator('nav a[href="#why"]').click()
  const overflow = await p.evaluate(() =>
    [...document.querySelectorAll('article')]
      .filter((a) => {
        let prev = a.hidden
        a.hidden = false
        const overflow = document.documentElement.scrollWidth > innerWidth
        a.hidden = prev
        return overflow
      })
      .map((a) => a.id)
  )
  console.log({ overflow, errors, other })
  assert.deepEqual(errors, [])
  assert.deepEqual(other, [])
  assert.deepEqual(overflow, [])
  assert.deepEqual(links, [])
} finally {
  await b.close()
}
