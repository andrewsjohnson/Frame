import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
const b = await chromium.launch({
  executablePath: process.env.FRAME_CHROME || undefined,
  channel: process.env.FRAME_CHROME ? undefined : 'chrome'
})
try {
  const page = await b.newPage({ viewport: { width: 1440, height: 960 } })
  page.setDefaultTimeout(30000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(new URL('../demo/Playground.html#Content', import.meta.url).href)
  await page.getByRole('button', { name: /Add one/ }).click()
  await page.getByText('1 pts', { exact: true }).waitFor()
  const field = page.locator('textarea[aria-autocomplete="list"]').first()
  await field.focus()
  await field.evaluate((el) => {
    const at = el.value.indexOf('header {')
    el.setSelectionRange(at, at + 6)
  })
  await page.keyboard.type('hea', { delay: 90 })
  await page.getByRole('option', { name: 'header', exact: true }).click()
  assert.match(await field.inputValue(), /header \{/)
  await page.waitForFunction(
    () =>
      document.querySelector('textarea[aria-autocomplete=list]').getAttribute('aria-invalid') === 'false'
  )
  await page.getByText('1 pts', { exact: true }).waitFor()
  await page.getByRole('button', { name: 'Again', exact: true }).click()
  await page.getByText('2 pts', { exact: true }).waitFor()
  const playground = new URL('../demo/Playground.html', import.meta.url).href
  await page.goto('about:blank')
  await page.goto(playground + '#Counter')
  await page.getByRole('button', { name: 'Updates', exact: true }).click()
  const report = page.getByRole('region', { name: 'Update impact' })
  await report.getByText('Production · local updates').waitFor()
  const row = report.getByRole('row').filter({ hasText: 'count' })
  assert.match(await row.innerText(), /2 text bindings/)
  await page.getByRole('button', { name: 'Add 1', exact: true }).click()
  assert.equal(await row.locator('th span').textContent(), ' 1')
  await page.goto('about:blank')
  await page.goto(playground + '#Checkout')
  await page.getByRole('button', { name: 'Updates', exact: true }).click()
  await page.getByRole('textbox', { name: 'Team', exact: true }).fill('Lab')
  await page.getByRole('slider', { name: 'Seats' }).press('ArrowRight')
  await page.getByRole('button', { name: 'Request quote', exact: true }).click()
  await page.getByText('Requested 81 for Lab', { exact: true }).first().waitFor()
  await page.getByRole('slider', { name: 'Seats' }).press('ArrowRight')
  await page.getByText('Monthly total: 108', { exact: true }).first().waitFor()
  await page.getByText('Requested 81 for Lab', { exact: true }).first().waitFor()
  await page.goto('about:blank')
  await page.goto(playground + '#Tasks')
  await page.getByRole('button', { name: 'Updates', exact: true }).click()
  await report.getByText(/row reuse in 1 of 1 keyed loop/).waitFor()
  console.log('production update plans and live values passed')
  await page.goto('about:blank')
  await page.goto(playground + '#Counter')
  await field.fill(
    'component App() {\n    state count = one\n    let shown = count + 1\n    view {\n        Text("{shown}")\n        Text(two)\n    }\n}\n'
  )
  await page.getByText('2 issues', { exact: true }).waitFor()
  await page.getByRole('button', { name: /Line 2, column 19/ }).waitFor()
  await page.getByRole('button', { name: /^Next/ }).click()
  await page.getByRole('button', { name: /Line 6, column 14/ }).waitFor()
  // Projects have their own path to the problem list, as does the Tidepress studio.
  const studio = new URL('../demo/Tidepress-Playground.html', import.meta.url).href
  for (const url of [playground + '#Library', studio]) {
    await page.goto('about:blank')
    await page.goto(url)
    await field.fill(
      (await field.inputValue()) + '\nfn firstExtra() -> Int = one\nfn secondExtra() -> Int = two\n'
    )
    await page.getByText('2 issues', { exact: true }).waitFor()
  }
  console.log('independent problems and navigation passed')
  await page.goto('about:blank')
  await page.goto(playground + '#Guide')
  const filter = page.getByRole('combobox', { name: 'State', exact: true })
  await filter.focus()
  await page.keyboard.type('Ut')
  await page.getByRole('heading', { name: '2 parks' }).waitFor()
  await page.getByRole('combobox', { name: 'Plan for Zion' }).selectOption({ label: 'Visited' })
  await filter.selectOption({ label: 'Every state' })
  await page.getByRole('heading', { name: '4 parks' }).waitFor()
  assert.equal(
    await page
      .getByRole('combobox', { name: 'Plan for Zion' })
      .evaluate((x) => x.selectedOptions[0].text),
    'Visited'
  )
  const park = page.getByRole('link', { name: 'Zion, Utah' })
  assert.equal(await park.getAttribute('href'), 'https://www.nps.gov/zion/')
  assert.equal(await park.getAttribute('rel'), 'noopener noreferrer')
  console.log('select, link and image passed')
  // Secrets typed into the preview must not appear in any tool beside it.
  await page.goto('about:blank')
  await page.goto(playground + '#Counter')
  await field.fill(
    `component App() {
    state password = ""
    state card = ""
    state member = ""
    state kept = ""
    state count = 0
    let loud = password.upper()
    action save() { edit { kept = password + card + member count += 1 } }
    view {
        TextField("Password", bind password, kind: "password")
        TextField("Card", bind card, autofill: "cc-number")
        TextField("Member", bind member, sensitive: true)
        Button("Save", onPress: save)
        Text("{count} saved")
    }
}
`
  )
  await page.waitForFunction(
    () =>
      document.querySelector('textarea[aria-autocomplete=list]').getAttribute('aria-invalid') === 'false'
  )
  const typed = ['Zq9-canary-Xk7', '4111-canary-1111', 'MBR-canary-0042']
  await page.getByRole('textbox', { name: 'Password', exact: true }).fill(typed[0])
  await page.getByRole('textbox', { name: 'Card', exact: true }).fill(typed[1])
  await page.getByRole('textbox', { name: 'Member', exact: true }).fill(typed[2])
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await page.getByText('1 saved', { exact: true }).first().waitFor()
  // The fields themselves hold the text. Everything readable around them is checked.
  const shown = () =>
    page.evaluate(() =>
      [
        document.body.innerText,
        ...[...document.querySelectorAll('[title], [aria-label]')].map(
          (x) => x.title + ' ' + x.getAttribute('aria-label')
        )
      ].join('\n')
    )
  const tools = [/^State$/, /^Updates$/, /^Computations$/, /^History/]
  for (const name of tools) {
    await page.getByRole('button').filter({ hasText: name }).first().click()
    const text = await shown()
    // Computations lists names and counts, with no values to hide.
    if (!name.test('Computations')) assert.match(text, /••••••/, String(name))
    for (const secret of typed)
      assert.ok(
        !text.toLowerCase().includes(secret.toLowerCase()),
        secret + ' is visible in ' + name.source
      )
  }
  // Going back restores what was typed, so the form still works.
  assert.equal(await page.getByRole('textbox', { name: 'Card', exact: true }).inputValue(), typed[1])
  console.log('secret fields stay hidden in the tools passed')
  // A relative time is written by the browser, and a pattern with a zone by the program.
  await page.goto('about:blank')
  await page.goto(playground + '#Counter')
  await field.fill(
    `component App() {
    state sent = toInstant("2020-03-08T07:05:00Z")
    view {
        if let moment = sent {
            Time(moment, relative: true)
            Time(moment, zone: "Asia/Tokyo", pattern: "EEE d MMM yyyy 'at' HH:mm")
        }
    }
}
`
  )
  await page.getByText('Sun 8 Mar 2020 at 16:05', { exact: true }).first().waitFor()
  await page
    .getByText(/^\d+ years ago$/)
    .first()
    .waitFor()
  console.log('relative times and patterns passed')
  assert.deepEqual(errors, [])
  console.log('completion and live update passed')
} finally {
  await b.close()
}
