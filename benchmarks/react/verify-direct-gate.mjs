// A button that starts out disabled on the server has to work once the page
// enables it, and an edit of several fields has to land as one change. Both
// builds hydrate the same ordinary server markup and are driven side by side.
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createElement as h } from 'react'
import { renderToString } from 'react-dom/server'
import { compile } from '../../frame/src/check.mjs'
import { emitReact } from '../../frame/src/web.mjs'
import { engine, launch } from './browser.mjs'
import { bundle } from './harness.mjs'

const ir = compile(readFileSync('Gate.frame', 'utf8'))
const builds = { Regular: emitReact(ir), Direct: emitReact(ir, { direct: true }) }
assert.match(builds.Direct, /function DirectFrame/)
const dir = mkdtempSync('./.direct-')
let browser
try {
  writeFileSync(dir + '/Regular.mjs', builds.Regular)
  const { default: Gate } = await import(dir + '/Regular.mjs')
  const html = renderToString(h(Gate, { start: 0 }))
  assert.match(html, /<button[^>]*disabled=""[^>]*>Sell</)
  const script = await bundle(
    builds,
    `
    import Regular from 'bench:Regular'
    import Direct from 'bench:Direct'
    import {hydrateRoot} from 'react-dom/client'
    import {useEffect} from 'react'
    const errors=window.mismatches=[]
    for(const [id,Component] of Object.entries({Regular,Direct})){
      const el=document.getElementById(id)
      const first=el.querySelector("button")
      function App(props){
        useEffect(()=>{ el.dataset.ready="yes"; if(el.querySelector("button")!==first) errors.push("replaced") },[])
        return <Component {...props}/>
      }
      hydrateRoot(el,<App start={0}/>,{onRecoverableError:e=>errors.push(e.message)})
    }
  `
  )
  browser = await launch()
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.setContent(
    ['Regular', 'Direct'].map((id) => '<section id="' + id + '">' + html + '</section>').join('')
  )
  await page.addScriptTag({ content: script.text })
  await page.waitForFunction(() => document.querySelectorAll('[data-ready=yes]').length === 2)
  const state = (id) =>
    page.locator('#' + id).evaluate((el) => [
      el.querySelector('h2').textContent,
      ...[...el.querySelectorAll('button')].map((b) => b.textContent + (b.disabled ? ' (off)' : ''))
    ])
  const seen = []
  async function step(name, expected, options) {
    for (const id of ['Regular', 'Direct']) {
      const button = page.locator('#' + id).getByRole('button', { name })
      // A disabled button must ignore a press, however it is delivered.
      if (options?.force) await button.dispatchEvent('click')
      else if (options?.keyboard) await button.press('Enter')
      else await button.click()
    }
    const [regular, direct] = [await state('Regular'), await state('Direct')]
    if (process.env.DEBUG) console.log(String(name), JSON.stringify(regular), JSON.stringify(direct))
    assert.deepEqual(direct, regular, 'after ' + name)
    if (expected) assert.deepEqual(direct, expected, 'after ' + name)
    seen.push(direct)
  }
  assert.deepEqual(await state('Direct'), await state('Regular'))
  assert.deepEqual(await state('Direct'), ['0 left, 0 sold', 'Sell (off)', 'Restock 0', 'Close'])
  await step(/^Sell/, ['0 left, 0 sold', 'Sell (off)', 'Restock 0', 'Close'], { force: true })
  await step(/^Restock/, ['2 left, 0 sold', 'Sell', 'Restock 2 (off)', 'Close'])
  // The button was disabled when React first saw it. It must work now.
  await step(/^Sell/, ['1 left, 1 sold', 'Sell', 'Restock 2 (off)', 'Close'])
  // One edit sells the last item and closes, reading its own earlier write.
  await step(/^Sell/, ['0 left, 2 sold', 'Sell (off)', 'Restock 2', 'Close'], { keyboard: true })
  await step(/^Restock/, ['2 left, 2 sold', 'Sell', 'Restock 4 (off)', 'Close'])
  await step(/^Close/, ['2 left, 2 sold', 'Sell (off)', 'Restock 4', 'Close'])
  await step(/^Sell/, ['2 left, 2 sold', 'Sell (off)', 'Restock 4', 'Close'], { force: true })
  await step(/^Restock/, ['4 left, 2 sold', 'Sell', 'Restock 6 (off)', 'Close'])
  // A longer walk, where only agreement between the two builds is checked.
  let seed = 11
  for (let i = 0; i < 60; i++) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff
    await step([/^Sell/, /^Restock/, /^Close/][seed % 3], null, { force: true })
  }
  assert.ok(new Set(seen.map(String)).size > 12)
  assert.deepEqual(await page.evaluate(() => window.mismatches), [])
  assert.deepEqual(errors, [])
  console.log(engine, 'Direct and regular agree on gated buttons and edits of several fields')
} finally {
  await browser?.close()
  rmSync(dir, { recursive: true, force: true })
}
