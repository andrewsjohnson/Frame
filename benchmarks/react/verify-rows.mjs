// Verify the HTML, native behavior and failed transactions independently
// of the timed fixture. Also exercise identical data in separate mounts.
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { compile } from '../../frame/src/check.mjs'
import { emitReact } from '../../frame/src/web.mjs'
import { bundle } from './harness.mjs'
import { launch, engine } from './browser.mjs'

process.chdir(fileURLToPath(new URL('.', import.meta.url)))
const source = `record Channel { code: String, name: String, active: Bool, level: Int }
component Mixer(start: List<Channel>, prefix: String) {
    state channels = start
    let enabled = count(filter(channels, x => x.active))
    view {
        Title("{prefix} {enabled}")
        for c in channels key c.code {
            Row {
                TextField("Name", bind c.name)
                Toggle("Live", bind c.active)
                Slider("Level", bind c.level, 0..6)
                Text("{c.name} {12 / c.level}")
            }
        }
        for c in channels key c.code {
            Toggle("Monitor", bind c.active)
        }
    }
}`
const ir = compile(source)
const start = [
  { code: 'a.1', name: 'Percussion', active: true, level: 2 },
  { code: 't/3', name: 'Bass', active: false, level: 3 }
]
const local = emitReact(ir, { sourceMap: source, entry: 'Mixer.frame' })
assert.match(local, /return createLocalComponent\(/)
const dir = mkdtempSync('verify-')
async function render(name, module) {
  const file = './' + dir + '/' + name + '.mjs'
  writeFileSync(file, module)
  const Mixer = (await import(file)).default
  return renderToString(createElement(Mixer, { start, prefix: 'Live' }))
}
const browser = await launch()
try {
  const html = await render('local', local)
  assert.equal(html, await render('general', emitReact(ir, { local: false })))
  const client = await bundle(
    { Mixer: local },
    `
    import { StrictMode, useEffect } from 'react'
    import { hydrateRoot } from 'react-dom/client'
    import { configure } from 'bench:Mixer'
    window.failures = []
    const Mixer = configure({ onError(e) { window.failures.push([e.code,e.frame?.file]) } })
    const start = ${JSON.stringify(start)}
    function App({revision}) {
      useEffect(() => { window.ready = revision }, [revision])
      return <StrictMode>
        <Mixer start={revision ? [] : start} prefix={revision ? 'Now' : 'Live'}/>
        <Mixer start={start} prefix="Live"/>
      </StrictMode>
    }
    const root=hydrateRoot(document.querySelector('main'),<App revision={0}/>,
      {onRecoverableError:e=>console.error(e)})
    window.update=()=>root.render(<App revision={1}/>)
    window.stopApp=()=>root.unmount()
  `
  )
  const page = await browser.newPage()
  page.setDefaultTimeout(20000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (e) => {
    if (['warning', 'error'].includes(e.type())) errors.push(e.text())
  })
  await page.setContent('<!doctype html><main>' + html + html + '</main>')
  await page.evaluate(() => {
    window.nodes = [...document.querySelectorAll('input')]
  })
  await page.addScriptTag({ content: client.text })
  await page.waitForFunction(() => window.ready === 0)
  const boards = page.locator('main > .frame-component')
  const one = boards.first(),
    two = boards.last()
  const live = one.getByRole('checkbox', { name: 'Live' }).last()
  const mirror = one.getByRole('checkbox', { name: 'Monitor' }).last()
  await live.press('Space')
  assert.equal(await one.locator('h2').textContent(), 'Live 2')
  assert.equal(await mirror.isChecked(), true)
  assert.equal(await two.locator('h2').textContent(), 'Live 1')
  const input = one.getByRole('textbox').last()
  await input.fill('Piano')
  await input.evaluate((n) => {
    n.setSelectionRange(1, 3)
    window.update()
  })
  await page.waitForFunction(() => window.ready === 1)
  await one.getByText('Now 2').waitFor()
  assert.ok(
    await input.evaluate(
      (n) => document.activeElement === n && n.selectionStart === 1 && n.selectionEnd === 3
    )
  )
  assert.equal(await live.isChecked(), true)
  assert.equal(await mirror.isChecked(), true)
  const level = one.getByRole('slider').last()
  await level.press('Home')
  assert.deepEqual(await page.evaluate(() => window.failures), [['R0001', 'Mixer.frame']])
  assert.equal(await level.inputValue(), '3')
  await one.getByText('Piano 4').waitFor()
  await level.press('ArrowRight')
  await one.getByText('Piano 3').waitFor()
  await mirror.click()
  assert.equal(await live.isChecked(), false)
  assert.equal(await one.locator('h2').textContent(), 'Now 1')
  assert.equal(await two.getByRole('textbox').last().inputValue(), 'Bass')
  assert.ok(
    await page.evaluate(() => {
      const fresh = [...document.querySelectorAll('input')]
      return window.nodes.length === fresh.length && window.nodes.every((el, i) => el === fresh[i])
    })
  )
  await page.evaluate(() => window.stopApp())
  assert.equal(await page.locator('main').innerHTML(), '')
  assert.deepEqual(errors, [])
  console.log(
    engine,
    'fixed rows, SSR, hydration, keyboards, mirrors, selection, recovery and unmount passed'
  )
} finally {
  await browser.close()
  rmSync(dir, { recursive: true, force: true })
}
