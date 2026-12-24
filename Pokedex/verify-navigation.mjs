// Run from the repository root after building the standalone catalog.
import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { engine, launch } from '../benchmarks/react/browser.mjs'

const file = pathToFileURL(process.argv[2] || 'Pokedex.html').href
const browser = await launch()
try {
  const page = await browser.newPage()
  page.setDefaultTimeout(5000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text())
  })
  page.on('request', (req) => {
    if (/^https?:/.test(req.url())) errors.push('Network request ' + req.url())
  })
  const button = (name) => page.getByRole('button', { name, exact: true })
  const text = (name) => page.getByText(name, { exact: true }).first().waitFor()
  const search = page.getByRole('textbox', { name: 'Search' })
  const grid = page.locator('[data-frame-part="resultsGrid"]')
  const tiles = grid.locator('button')
  const hash = () => new URL(page.url()).hash
  const scroll = () => grid.evaluate((el) => el.scrollTop)
  const checkScroll = async (top) => {
    await page.waitForFunction(
      (y) => document.querySelector('[data-frame-part="resultsGrid"]')?.scrollTop === y,
      top
    )
  }

  await page.goto(file)
  await text('1025 found')
  const length = await page.evaluate(() => history.length)
  await search.fill(' #00?&é %')
  assert.equal(hash(), '#/index?query=%20%2300%3F%26%C3%A9%20%25')
  await search.fill('a')
  await button('Filters +').click()
  await button('Water').click()
  await button(/^Show \d+ results$/).click()
  await button('Number ↑').click()
  await button('Show more ↓').click()
  const list = '#/index?query=a&element=Water&order=Alphabetical&page=2'
  assert.equal(hash(), list)
  assert.equal(await page.evaluate(() => history.length), length)
  assert.equal(await tiles.count(), 72)
  const card = tiles.nth(45)
  await card.scrollIntoViewIfNeeded()
  const top = await scroll()
  assert.ok(top > 0)
  const id = Number((await card.innerText()).match(/#(\d+)/)[1])
  await card.click()
  const detail = list.replace('index', 'pokemon/' + id)
  assert.equal(hash(), detail)
  await button('☆ Favorite').click()
  await button('★ Saved').waitFor()
  assert.equal(hash(), detail)
  for (let i = 0; i < 2; i++) {
    await page.goBack()
    await checkScroll(top)
    assert.equal(hash(), list)
    assert.equal(await search.inputValue(), 'a')
    assert.equal(await tiles.count(), 72)
    await button('★ 1').or(button('☆ 1')).waitFor()
    await page.goForward()
    await button('★ Saved').waitFor()
    assert.equal(hash(), detail)
  }
  await button('← Index').click()
  await checkScroll(top)
  await button('☆ 1').click()
  await text('1 found')
  await tiles.first().click()
  await button('★ Saved').click()
  await page.goBack()
  await text('No favorites yet')
  await button('Show all Pokémon').click()
  await text('1025 found')

  await page.goto(file + list)
  await text('Name A–Z')
  await card.scrollIntoViewIfNeeded()
  const y = await scroll()
  await card.click()
  await button('Next →').click()
  await page.reload()
  await button('☆ Favorite').waitFor()
  assert.equal(hash(), list.replace('index', 'pokemon/' + (id + 1)))
  await button('← Index').click()
  await checkScroll(y)

  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(file + '#/pokemon/25?query=pika&generation=1')
  await text('Pikachu')
  await page.reload()
  await text('Pikachu')
  await button('← Index').click()
  await text('Generation 1')
  assert.equal(await search.inputValue(), 'pika')
  await text('1 found')
  assert.equal(await page.evaluate(() => document.body.scrollWidth <= window.innerWidth), true)

  for (const [path, title] of [
    ['#/pokemon/9999', 'Pokémon not found'],
    ['#/pokemon/0', 'Pokémon not found'],
    ['#/pokemon/nope', 'Invalid Pokédex link'],
    ['#/pokemon/25?page=oops', 'Invalid Pokédex link'],
    ['#/index?element=Lava', 'Invalid index filters'],
    ['#/index?generation=10', 'Invalid index filters'],
    ['#/index?page=30', 'Invalid index filters'],
    ['#/index?page=1&page=2', 'Invalid Pokédex link'],
    ['#/index?query=%FF', 'Invalid Pokédex link']
  ]) {
    await page.goto(file + path)
    await text(title)
    await button('Show all Pokémon').click()
    await text('1025 found')
    assert.equal(hash(), '#/index')
  }
  assert.deepEqual(errors, [])
  console.log(engine + ' passed catalog navigation, scroll, reload, favorites and recovery checks')
} finally {
  await browser.close()
}
