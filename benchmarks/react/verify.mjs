// Verify the emitted modules with real React, including the initial markup,
// strict attach/detach, and an interleaved parent render in a hydrated root.
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { writeFileSync, mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { build } from 'esbuild'
import { launch, engine } from './browser.mjs'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { compile } from '../../frame/src/check.mjs'
import { emitHTML, emitReact, emitReactClient } from '../../frame/src/web.mjs'

process.chdir(fileURLToPath(new URL('.', import.meta.url)))
const temp = mkdtempSync('verify-')
const probe = `component Panel(initial: Int = 4, style: String = "Rate") {
    state amount = initial
    state step = 2
    state label = ""
    let price = amount * 2

    action add() {
        edit {
            amount += step
            label = "<b>{amount}</b>"
        }
    }
    action restart() {
        edit {
            amount = initial
            label = ""
        }
    }
    action failUpdate() {
        edit { amount = 0 }
    }

    view {
        Title("{style} {price}", part: heading)
        Text(label)
        Text("Ratio {120 / amount}")
        Row(gap: 8px) {
            Slider("Step", bind step, 1..10)
            Button("Add {step}", onPress: add)
            Button("Reset", onPress: restart, enabled: amount != initial)
            Button("Fail", onPress: failUpdate)
        }
        Column
    }
}`
const props = {
  className: 'host',
  frameMode: 'dark',
  style: 'Cost',
  partProps: { heading: { className: 'total', style: { color: 'red' } } }
}
const browser = await launch()
try {
  console.log(engine, browser.version())
  const offline = await browser.newPage()
  offline.setDefaultTimeout(10000)
  await offline.setContent(emitHTML(compile(probe)))
  await offline.getByRole('button', { name: 'Add 2' }).click()
  assert.equal(await offline.locator('h2').textContent(), 'Rate 12')
  await offline.getByRole('button', { name: 'Fail' }).click()
  assert.match(await offline.locator('#issue').textContent(), /Division by zero/)
  assert.equal(await offline.locator('h2').textContent(), 'Rate 12')
  await offline.close()
  const counters = ['ChildCounter', 'ConditionalCounter']
  const html = {}
  for (const [name, source] of [
    ['Quote', readFileSync('Quote.frame', 'utf8')],
    ['Panel', probe],
    ...counters.map((name) => [name, readFileSync(name + '.frame', 'utf8')])
  ]) {
    const ir = compile(source)
    const input = name === 'Panel' ? props : counters.includes(name)
      ? { initial: 1 }
      : { style: { color: 'red' } }
    const render = async (local) => {
      const file = './' + temp + '/' + name + local + '.mjs'
      writeFileSync(file, emitReact(ir, { local, sourceMap: source }))
      const mod = await import(file)
      const html = renderToString(createElement(mod.default, input))
      assert.doesNotMatch(
        renderToString(createElement(mod.configure({ stylesheet: false }), input)),
        /<style/
      )
      return html
    }
    html[name] = await render(true)
    assert.equal(html[name], await render(false), 'Initial HTML changed for ' + name)
  }
  const client = emitReactClient(compile(probe), { sourceMap: probe, entry: 'Panel.frame' })
  assert.match(client, /return createLocalComponent\(/)
  writeFileSync(temp + '/client.mjs', client)
  for (const mode of ['development', 'production']) {
    const errors = []
    const page = await browser.newPage()
    page.setDefaultTimeout(10000)
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('console', (m) => {
      if (m.type() === 'error' || m.type() === 'warning') errors.push(m.text())
    })
    const { outputFiles } = await build({
      stdin: {
        contents: `import { hydrateRoot } from 'react-dom/client'
        import { StrictMode } from 'react'
        import {configure} from './${temp}/client.mjs'
        import Child from './${temp}/ChildCountertrue.mjs'
        import Conditional from './${temp}/ConditionalCountertrue.mjs'
        window.counters = [Child, Conditional].map((Component, i) => {
          const node = document.querySelectorAll('section')[i]
          const old = [...node.querySelectorAll('button,input,h2')]
          const root = hydrateRoot(node, <StrictMode><Component initial={1}/></StrictMode>,
            {onRecoverableError:e=>console.error(e)})
          return {root, old}
        })
        const View=configure({onError(e){window.problem={code:e.code,file:e.frame?.file}}})
        const render=p=><StrictMode><View {...${JSON.stringify(props)}} {...p}/></StrictMode>
        const root=hydrateRoot(document.querySelector('main'),render({}),{onRecoverableError:e=>console.error(e)})
        window.update=p=>root.render(render(p))
        window.dispose=()=>root.unmount()`,
        loader: 'tsx',
        resolveDir: process.cwd()
      },
      bundle: true,
      write: false,
      jsx: 'automatic',
      define: { 'process.env.NODE_ENV': JSON.stringify(mode) }
    })
    await page.setContent(
      '<!doctype html><main>' + html.Panel + '</main>' +
      counters.map((name) => '<section>' + html[name] + '</section>').join('')
    )
    await page.addScriptTag({ content: outputFiles[0].text })
    for (const [i, name] of counters.entries()) {
      const section = page.locator('section').nth(i)
      const title = section.locator('h2')
      const button = section.locator('button')
      const active = () => section.getByText('Active', { exact: true }).count()
      assert.equal(await title.textContent(), 'Count is 1')
      for (const count of [2, 3]) {
        await button.press('Enter')
        assert.equal(await title.textContent(), 'Count is ' + count)
        assert.equal(await active(), name === 'ConditionalCounter' ? count % 2 : 0)
        assert.ok(await page.evaluate((i) => {
          const node = document.querySelectorAll('section')[i]
          const now = [...node.querySelectorAll('button,input,h2')]
          return window.counters[i].old.every((n, k) => n === now[k]) &&
            document.activeElement === node.querySelector('button')
        }, i), 'Hydration and edits must preserve controls and focus in ' + name)
      }
    }
    await page.evaluate(() => window.counters.forEach(({ root }) => root.unmount()))
    assert.deepEqual(await page.locator('section').allTextContents(), ['', ''])
    const title = page.locator('h2.total')
    const label = page.locator('.frame-text').first()
    await page.locator('input').press('ArrowRight')
    const press = (name) => page.getByRole('button', { name, exact: true }).click()
    await press('Add 3')
    assert.equal(await title.textContent(), 'Cost 14')
    assert.equal(await label.innerHTML(), '&lt;b&gt;7&lt;/b&gt;')
    await page.evaluate(() => window.update({ initial: 8, style: 'Fee', className: 'new' }))
    await page.locator('.new').waitFor()
    assert.equal(await title.textContent(), 'Fee 14')
    assert.equal(await label.textContent(), '<b>7</b>')
    await press('Fail')
    assert.deepEqual(await page.evaluate(() => window.problem), { code: 'R0001', file: 'Panel.frame' })
    assert.equal(await title.textContent(), 'Fee 14')
    await press('Add 3')
    assert.equal(await title.textContent(), 'Fee 20')
    await press('Reset')
    assert.equal(await title.textContent(), 'Fee 16')
    assert.equal(await label.textContent(), '')
    assert.equal(await page.getByRole('button', { name: 'Reset' }).isDisabled(), true)
    await page.evaluate(() => window.dispose())
    assert.equal(await page.locator('main').innerHTML(), '')
    assert.deepEqual(errors, [])
    await page.close()
    console.log(mode, 'hydration, updates and recovery passed')
  }
} finally {
  await browser.close()
  rmSync(temp, { recursive: true, force: true })
}
