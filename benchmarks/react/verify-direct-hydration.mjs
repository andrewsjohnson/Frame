// Hydrate both builds with the *same* ordinary server result. Confirm
// visible state independently so a shared renderer bug cannot pass.
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createElement as h } from 'react'
import { renderToString } from 'react-dom/server'
import { compile } from '../../frame/src/check.mjs'
import { emitReact } from '../../frame/src/web.mjs'
import { engine, launch } from './browser.mjs'
import { bundle } from './harness.mjs'
import { verifyUpdates } from './verify-direct-updates.mjs'

const ir = compile(readFileSync('Score.frame', 'utf8'))
const builds = { Regular: emitReact(ir), Direct: emitReact(ir, { direct: true }) }
assert.match(builds.Direct, /function DirectFrame/)
const dir = mkdtempSync('./.direct-')
let browser
try {
  const paths = Object.keys(builds).map((name) => dir + '/' + name + '.mjs')
  for (const [i, js] of Object.values(builds).entries()) writeFileSync(paths[i], js)
  const { default: Score } = await import(paths[0])
  const direct = await import(paths[1])
  assert.throws(() => direct.configure({ onProfile() {} }), /profiling/)
  for (const props of [{ ready: 1 }, { start: null }, { start: 1.5 }, { start: 2147483648 }])
    for (const component of [Score, direct.default])
      assert.throws(() => renderToString(h(component, props)))
  const html = renderToString(h(Score, { start: 2147483647 }))
  const script = await bundle(
    builds,
    `
    import Regular from 'bench:Regular'
    import Direct from 'bench:Direct'
    import {hydrateRoot} from 'react-dom/client'
    import {useEffect} from 'react'
    import {flushSync} from 'react-dom'
    const errors=window.mismatches=[]
    const roots=[]
    for(const [id,Component] of Object.entries({Regular,Direct})){
      const el=document.getElementById(id)
      const first=el.querySelector("h2")
      function App(props){
        useEffect(()=>{ el.dataset.ready="yes"; if(el.querySelector("h2")!==first) errors.push("replaced") },[])
        return <Component {...props}/>
      }
      const root=hydrateRoot(el,<App start={2147483647}/>,{onRecoverableError:e=>errors.push(e.message)})
      roots.push({refresh:()=>root.render(<App start={33} ready={true} className="after"/>),unmount:()=>root.unmount()})
    }
    window.hostUpdate=()=>flushSync(()=>roots.forEach(r=>r.refresh()))
    window.dispose=()=>roots.forEach(r=>r.unmount())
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
  async function check(score, active) {
    const d = Math.imul(score, 2)
    const expected = score + ' / ' + d + ' / ' + ((d >= 0 && !active) || score === 0)
    for (const id of ['Regular', 'Direct']) {
      const root = page.locator('#' + id)
      await root.getByRole('heading', { name: expected, exact: true }).waitFor({ timeout: 4000 })
      assert.equal(await root.locator('h2').innerText(), expected)
      assert.equal(await root.locator('button').first().innerText(), 'Add ' + score)
      for (const box of await root.locator('input').all()) assert.equal(await box.isChecked(), active)
    }
  }
  const both = async (work) => {
    for (const id of ['Regular', 'Direct']) await work(page.locator('#' + id))
  }
  await check(2147483647, false)
  await both((r) => r.locator('button').first().click())
  await check(-2147483648, false)
  await both((r) => r.locator('input').first().press('Space'))
  await check(-2147483648, true)
  await both((r) => r.locator('button').last().press('Enter'))
  await check(-2147483648, false)
  await page.evaluate(() => window.hostUpdate())
  assert.equal(await page.locator('.after').count(), 2)
  await check(-2147483648, false)
  await both((r) => r.locator('input').last().click())
  await check(-2147483648, true)
  await page.evaluate(() => window.dispose())
  assert.equal(await page.locator('input').count(), 0)
  assert.deepEqual(await page.evaluate(() => window.mismatches), [])
  assert.deepEqual(errors, [])
  await verifyUpdates(browser)
  console.log(
    engine,
    'Direct and regular hydration, overflow, mirrors, keyboard, parent render and cleanup passed'
  )
} finally {
  await browser?.close()
  rmSync(dir, { recursive: true, force: true })
}
