// Reuse the regular renderer's server response for both builds. Keep a
// reference to every server input, including one focused before hydration.
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { createElement as h } from 'react'
import { renderToString } from 'react-dom/server'
import { compile } from '../../frame/src/check.mjs'
import { emitReact } from '../../frame/src/web.mjs'
import { bundle } from './harness.mjs'

export async function verifyUpdates(browser) {
  const dir = mkdtempSync('./.direct-')
  try {
    const rows = Array.from({ length: 100 }, (_, i) => ({
      id: 1000 - i,
      title: 'Issue ' + i,
      closed: i % 2 === 0
    }))
    const fixtures = { DirectInvoice: {}, Issues: { initial: rows }, ConditionalCounter: {}, Quote: {} }
    const components = {},
      builds = {}
    for (const [name, props] of Object.entries(fixtures)) {
      const ir = compile(readFileSync(name + '.frame', 'utf8'))
      for (const mode of ['Regular', 'Direct']) {
        const id = mode + name
        builds[id] = emitReact(ir, { direct: mode === 'Direct' })
        assert.equal(builds[id].includes('function DirectFrame'), mode === 'Direct')
      }
      const file = dir + '/' + name + '.mjs'
      writeFileSync(file, builds['Regular' + name])
      const { default: Component } = await import(file)
      const html = renderToString(h(Component, props))
      for (const mode of ['Regular', 'Direct']) {
        const id = mode + name
        components[id] = '<section id="' + id + '">' + html + '</section>'
      }
    }
    const ids = Object.keys(components)
    const script = await bundle(
      builds,
      ids.map((id) => 'import ' + id + " from 'bench:" + id + "'").join('\n') +
        `
 import {hydrateRoot} from 'react-dom/client'
 import {flushSync} from 'react-dom'
 import {useEffect} from 'react'
 const roots=[]
 const rows=Object.freeze(${JSON.stringify(rows)}.map(Object.freeze))
 const errors=window.mismatches=[]
 for(const [id,C] of Object.entries({${ids.join(',')}})){
   const node=document.getElementById(id)
   function App(props){
     useEffect(()=>{ node.dataset.ready="yes" },[])
     return <C {...props}/>
   }
   const initial=id.endsWith('Issues')?{initial:rows}:{}
   const root=hydrateRoot(node,<App {...initial}/>,{onRecoverableError:e=>errors.push(e.message)})
   roots.push({
     update:()=>root.render(<App initial={id.endsWith('Issues')?[]:123} start={0} className="refreshed" />),
     close:()=>root.unmount()
   })
 }
 window.refresh=()=>flushSync(()=>roots.forEach(r=>r.update()))
 window.dispose=()=>roots.forEach(r=>r.close())
 `
    )
    const page = await browser.newPage()
    page.setDefaultTimeout(6000)
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text())
    })
    try {
      await page.setContent('<!doctype html>' + Object.values(components).join(''))
      await page.evaluate(() => {
        window.inputs = [...document.querySelectorAll('input')]
        window.focused = document.querySelector('#DirectIssues input')
        window.focused.focus({ preventScroll: true })
      })
      await page.addScriptTag({ content: script.text })
      await page.waitForFunction(
        (n) => document.querySelectorAll('section[data-ready]').length === n,
        ids.length
      )
      assert.ok(
        await page.evaluate(
          () => document.activeElement === window.focused && window.inputs.every((el) => el.isConnected)
        )
      )
      const both = async (name, fn) => {
        for (const mode of ['Regular', 'Direct']) await fn(page.locator('#' + mode + name))
      }
      await both('Issues', async (root) => {
        const result = await root.evaluate(async (el) => {
          const boxes = [...el.querySelectorAll('input')]
          const other = boxes[2]
          other.focus({ preventScroll: true })
          const changed = []
          const observer = new MutationObserver((rs) => changed.push(...rs))
          observer.observe(el, { subtree: true, attributes: true, childList: true, characterData: true })
          boxes[99].click()
          await Promise.resolve()
          changed.push(...observer.takeRecords())
          observer.disconnect()
          return {
            title: el.querySelector('h2').textContent,
            checked: boxes[99].checked,
            identity: boxes.every((node, i) => node === el.querySelectorAll('input')[i]),
            focused: document.activeElement === other,
            unrelated: changed.filter(
              (r) => !el.querySelector('h2').contains(r.target) && r.target !== boxes[99]
            ).length
          }
        })
        assert.deepEqual(result, {
          title: '49 open',
          checked: true,
          identity: true,
          focused: true,
          unrelated: 0
        })
        await root.locator('input').nth(99).press('Space')
        assert.equal(await root.locator('h2').innerText(), '50 open')
      })
      await both('Quote', async (root) => {
        const remove = root.getByRole('button', { name: 'Remove seat' })
        assert.ok(await remove.isDisabled())
        await root.getByRole('button', { name: 'Add seat' }).click()
        assert.ok(await remove.isEnabled())
        assert.equal(await root.locator('h2').innerText(), 'Monthly total: 54')
        await remove.press('Enter')
        assert.ok(await remove.isDisabled())
        assert.equal(await root.locator('h2').innerText(), 'Monthly total: 27')
        await remove.evaluate((node) => node.click())
        assert.equal(await root.locator('h2').innerText(), 'Monthly total: 27')
      })
      await both('ConditionalCounter', async (root) => {
        const slider = root.getByRole('slider')
        const add = root.getByRole('button', { name: 'Add 1' })
        await slider.focus()
        await add.evaluate((el) => el.click())
        await root.getByText('Active', { exact: true }).waitFor()
        assert.ok(await slider.evaluate((el) => el === document.activeElement))
        await add.evaluate((el) => el.click())
        await root.getByText('Active', { exact: true }).waitFor({ state: 'detached' })
        assert.ok(await slider.evaluate((el) => el === document.activeElement))
      })
      await both('DirectInvoice', async (root) => {
        const add = root.getByRole('button', { name: 'Add' })
        const remove = root.getByRole('button', { name: /Remove/ })
        const annual = root.getByRole('checkbox')
        assert.equal(await root.getByRole('alert').innerText(), 'Monthly 25')
        assert.ok(await remove.isDisabled())
        await add.click()
        assert.equal(await root.locator('h2').innerText(), 'Total 58')
        assert.equal(await remove.innerText(), 'Remove 2')
        assert.ok(await remove.isEnabled())
        await annual.press('Space')
        await root.getByText('Annual 648').waitFor()
        await root.getByText('Previous 25').waitFor()
        assert.equal(await root.getByRole('alert').count(), 0)
        const slider = root.getByRole('slider')
        const disposed = await slider.elementHandle()
        assert.equal(await slider.inputValue(), '27')
        await slider.press('ArrowRight')
        assert.equal(await root.locator('output').innerText(), '28')
        assert.equal(await root.locator('h2').innerText(), 'Total 60')
        await annual.press('Space')
        await root.getByText('Monthly 56').waitFor()
        assert.equal(await disposed.evaluate((e) => e.isConnected), false)
        await disposed.dispose()
        await add.click()
        await annual.press('Space')
        await root.getByText('Annual 1116').waitFor()
        await root.getByText('Previous 56').waitFor()
        assert.equal(await slider.inputValue(), '31')
        assert.equal(await root.locator('output').innerText(), '31')
        await root.getByRole('button', { name: 'Reset' }).click()
        await root.getByText('Standard').waitFor()
        assert.equal(await root.getByText('Previous 56').count(), 0)
        assert.equal(await root.locator('h2').innerText(), 'Total 27')
        assert.ok(await root.getByRole('button', { name: 'Reset' }).isDisabled())
        assert.ok(await remove.isDisabled())
      })
      await page.evaluate(() => window.refresh())
      assert.equal(await page.locator('.refreshed').count(), ids.length)
      await both('DirectInvoice', async (root) => {
        assert.equal(await root.locator('h2').innerText(), 'Total 27')
        assert.equal(await root.getByRole('slider').inputValue(), '25')
      })
      await both('Issues', async (root) => {
        assert.equal(await root.locator('input').count(), rows.length)
        assert.equal(await root.locator('h2').innerText(), '50 open')
      })
      assert.ok(await page.evaluate(() => window.inputs.every((el) => el.isConnected)))
      assert.deepEqual(await page.evaluate(() => window.mismatches), [])
      await page.evaluate(() => window.dispose())
      assert.equal(await page.locator('input').count(), 0)
      assert.deepEqual(errors, [])
      console.log('Direct pricing, conditional focus, hidden edits, keyed identity and hydration passed')
    } finally {
      await page.close()
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}
