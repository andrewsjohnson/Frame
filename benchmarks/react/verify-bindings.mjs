// Direct controls still live in a React tree. Exercise the emitted client
// after hydration, parent renders and Strict Mode detach/reattach.
import assert from 'node:assert/strict'
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { compile } from '../../frame/src/check.mjs'
import { emitReact } from '../../frame/src/web.mjs'
import { bundle } from './harness.mjs'
import { launch, engine } from './browser.mjs'

process.chdir(fileURLToPath(new URL('.', import.meta.url)))
const form = `component Settings() {
  state label = ""
  state count = 2
  state posted = 0
  let valid = label.trim() != "" && count > 2
  action send() { edit { posted = count } }
  action clear() { edit { label = "" count = 2 } }
  view {
    TextField("Name", bind label)
    TextField("Mirror", bind label)
    Slider("Count", bind count, 0..6)
    if valid { Text("Hello {label}") } else { ErrorText("Check your settings") }
    Text("{12 / count}")
    Button("Send", onPress:send, enabled:valid)
    Button("Clear", onPress:clear)
    Title("Posted {posted}")
  }
}`
const save = readFileSync('../../frame/docs/Save.frame', 'utf8')
const builds = {}
const dir = mkdtempSync('verify-')
const browser = await launch()
try {
  let markup = ''
  for (const [name, source] of Object.entries({ Form: form, Editor: save })) {
    const ir = compile(source)
    async function render(local) {
      const module = emitReact(ir, { local, sourceMap: source, entry: name + '.frame' })
      if (local) {
        assert.match(module, /return createLocalComponent\(/)
        builds[name] = module
      }
      const file = './' + dir + '/' + name + local + '.mjs'
      writeFileSync(file, module)
      return renderToString(createElement((await import(file)).default))
    }
    const html = await render(true)
    assert.equal(html, await render(false), name + ' server markup')
    markup += html
  }
  const app = await bundle(
    builds,
    `
    import {StrictMode, useEffect} from 'react'
    import {hydrateRoot} from 'react-dom/client'
    import {configure as form} from 'bench:Form'
    import {configure as editor} from 'bench:Editor'
    window.problems=[]
    window.jobs=[]
    window.phases=[]
    const Form = form({onError: e=>window.problems.push([e.code,e.frame?.file])})
    const Editor = editor({
      onMutation: e=>window.phases.push(e.phase),
      actions:{'titles.save': (args,context)=>new Promise(done=>window.jobs.push({args,context,done}))}
    })
    function App({revision}){
      useEffect(()=>{window.ready=revision},[revision])
      const props={className:revision?'revised':undefined}
      return <StrictMode><Form {...props}/><Editor {...props}/></StrictMode>
    }
    const root=hydrateRoot(document.querySelector('main'),<App revision={0}/>,{
      onRecoverableError: error=>console.error(error)
    })
    window.update=revision=>root.render(<App revision={revision}/>)
    window.stopApp=()=>root.unmount()
  `
  )
  const page = await browser.newPage()
  page.setDefaultTimeout(8500)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (e) => {
    if (e.type() === 'error' || e.type() === 'warning') errors.push(e.text())
  })
  await page.setContent('<!doctype html><main>' + markup + '</main>')
  await page.addScriptTag({ content: app.text })
  await page.waitForFunction(() => window.ready === 0)
  const name = page.getByLabel('Name', { exact: true })
  const mirror = page.getByLabel('Mirror')
  const slider = page.getByRole('slider')
  const send = page.getByRole('button', { name: 'Send' })
  const label = page.locator('.frame-slider + span')
  assert.ok(await send.isDisabled())
  await name.fill('Aurora')
  assert.equal(await mirror.inputValue(), 'Aurora')
  await slider.press('ArrowRight')
  assert.equal(await label.textContent(), 'Hello Aurora')
  assert.equal(await label.getAttribute('role'), null)
  await send.press('Enter')
  await page.getByText('Posted 3').waitFor()
  await name.fill('Blue hour')
  await name.evaluate((el) => {
    el.setSelectionRange(0, 4)
    window.original = el
    window.update(1)
  })
  await page.waitForFunction(() => window.ready === 1)
  assert.equal(await label.textContent(), 'Hello Blue hour')
  assert.ok(
    await name.evaluate(
      (el) =>
        window.original === el &&
        el === document.activeElement &&
        el.selectionStart === 0 &&
        el.selectionEnd === 4
    )
  )
  await page.keyboard.insertText('Gold')
  assert.equal(await mirror.inputValue(), 'Gold hour')
  await slider.press('Home')
  assert.equal(await slider.inputValue(), '3')
  assert.equal(await page.locator('output').textContent(), '3')
  assert.deepEqual(await page.evaluate(() => window.problems), [['R0001', 'Form.frame']])
  await page.getByRole('button', { name: 'Clear' }).click()
  assert.equal(await mirror.inputValue(), '')
  assert.equal(await name.inputValue(), '')
  assert.ok(await send.isDisabled())
  assert.equal(await label.getAttribute('role'), 'alert')
  assert.equal(await label.textContent(), 'Check your settings')
  await send.evaluate((el) => el.dispatchEvent(new MouseEvent('click', { bubbles: true })))
  assert.equal(await page.locator('h2').first().textContent(), 'Posted 3')
  const button = page.getByRole('button', { name: 'Save' })
  const draft = page.getByLabel('Draft')
  await button.press('Space')
  await page.getByText('Waiting for a reply…').waitFor()
  await draft.fill('Second draft')
  await page.evaluate(() => window.update(2))
  await page.waitForFunction(() => window.ready === 2)
  assert.ok(await button.isDisabled())
  await page.evaluate(() => window.jobs[0].done({ ok: false, failure: { tag: 'ReadOnly', values: [] } }))
  await page.getByText('The document is read only.').waitFor()
  assert.equal(await draft.inputValue(), 'Second draft')
  assert.equal(await page.locator('h2').last().textContent(), 'High tide')
  await button.click()
  await page.getByText('Waiting for a reply…').waitFor()
  await page.evaluate(() => window.stopApp())
  await page.waitForFunction(() => window.jobs[1].context.signal.aborted)
  assert.deepEqual(await page.evaluate(() => window.phases), ['optimistic', 'rolledBack', 'optimistic'])
  assert.equal(await page.locator('main').innerHTML(), '')
  assert.deepEqual(errors, [])
  console.log(engine, 'hydrated direct inputs, keyboard, recovery, server writes and unmount passed')
} finally {
  await browser.close()
  rmSync(dir, { recursive: true, force: true })
}
