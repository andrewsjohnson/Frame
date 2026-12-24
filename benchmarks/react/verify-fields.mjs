// Exercise the emitted components through real React. Keyboard events here
// cover the composition guards. Native input methods need a device check.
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
const source = `component Readout(value: String) {
    view {
        if value != "" {
            if value == "mute" { Text("Muted") }
            else { Text("Now {value}", part: caption) }
        } else { Text("Blank") }
    }
}

component Form() {
    state text = ""
    state draft = "Saved"
    state receipt = ""
    action send() { edit { receipt = draft } }
    view {
        TextField("Name", bind text)
        Readout(text)
        TextField("Draft", bind draft, commitOnBlur: true, required: true, onSubmit: send)
        Text("Draft {draft}")
        Title("Sent {receipt}")
    }
}`
const ir = compile(source)
const variants = { Local: emitReact(ir), General: emitReact(ir, { local: false }) }
assert.match(variants.Local, /return createLocalComponent\(/)
const props = { partProps: { caption: { className: 'caption' } } }
const browser = await launch()
const temp = mkdtempSync('verify-')
const errors = []
try {
  let html
  for (const [name, module] of Object.entries(variants)) {
    const file = './' + temp + '/' + name + '.mjs'
    writeFileSync(file, module)
    const markup = renderToString(createElement((await import(file)).default, props))
    html ??= markup
    assert.equal(markup, html, 'Form markup changed')
    const page = await browser.newPage()
    page.setDefaultTimeout(7000)
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('console', (event) => {
      if (event.type() === 'error' || event.type() === 'warning') errors.push(event.text())
    })
    await page.setContent('<!doctype html><main>' + html + '</main>')
    const script = await bundle(
      variants,
      `
      import { hydrateRoot } from 'react-dom/client'
      import { useEffect } from 'react'
      import View from 'bench:${name}'
      function App({revision}) {
        useEffect(() => { window.ready = revision }, [revision])
        return <View {...${JSON.stringify(props)}} className={revision ? 'rev1' : undefined}/>
      }
      const root = hydrateRoot(document.querySelector('main'), <App revision={0}/>, {
        onRecoverableError: (e) => console.error(e)
      })
      window.refresh = () => root.render(<App revision={1}/>)
      window.dispose = () => root.unmount()
    `
    )
    await page.addScriptTag({ content: script.text })
    await page.waitForFunction(() => window.ready === 0)
    const input = page.getByLabel('Name', { exact: true })
    const draft = page.getByLabel('Draft', { exact: true })
    const title = page.locator('h2')
    const saved = page.getByText('Draft Saved', { exact: true })
    await input.fill('before')
    await input.evaluate((el) => {
      el.setSelectionRange(1, 4)
      window.field = el
      window.refresh()
    })
    await page.waitForFunction(() => window.ready === 1)
    assert.deepEqual(
      await input.evaluate((el) => [
        document.activeElement === el,
        window.field === el,
        el.selectionStart,
        el.selectionEnd
      ]),
      [true, true, 1, 4]
    )
    await page.keyboard.insertText('A')
    await page.getByText('Now bAre', { exact: true }).waitFor()
    await page.locator('.caption').evaluate((el) => {
      window.firstCaption = el
    })
    await input.fill('mute')
    await page.getByText('Muted', { exact: true }).waitFor()
    await input.fill('')
    await page.getByText('Blank', { exact: true }).waitFor()
    await input.fill('after')
    await page.getByText('Now after', { exact: true }).waitFor()
    assert.deepEqual(
      await page
        .locator('.caption')
        .evaluate((el) => [
          el !== window.firstCaption,
          window.firstCaption.isConnected,
          window.firstCaption.textContent
        ]),
      [true, false, 'Now bAre']
    )
    await draft.fill('入力')
    for (const event of [{ isComposing: true }, { keyCode: 229 }]) {
      await draft.evaluate((el, init) => {
        const key = new KeyboardEvent('keydown', {
          key: 'Enter',
          bubbles: true,
          cancelable: true,
          ...init
        })
        if (init.keyCode) Object.defineProperty(key, 'keyCode', { value: init.keyCode })
        el.dispatchEvent(key)
      }, event)
      assert.equal(await title.textContent(), 'Sent ')
      assert.equal(await saved.count(), 1)
    }
    await draft.press('Escape')
    assert.equal(await draft.inputValue(), 'Saved')
    await draft.fill('  ')
    await draft.press('Enter')
    assert.equal(await draft.inputValue(), 'Saved')
    await draft.fill('After\nblur')
    await draft.blur()
    await page.getByText('Draft After blur', { exact: true }).waitFor()
    assert.equal(await title.textContent(), 'Sent ')
    await draft.fill('Accepted')
    await draft.press('Enter')
    await page.getByText('Sent Accepted', { exact: true }).waitFor()
    await page.evaluate(() => window.dispose())
    assert.equal(await page.locator('main').innerHTML(), '')
    assert.equal(await page.evaluate(() => window.field.isConnected), false)
    await page.close()
    assert.deepEqual(errors, [])
    console.log(
      engine,
      name,
      'input hydration, selection, synthetic composition, blur and submit passed'
    )
  }
} finally {
  await browser.close()
  rmSync(temp, { recursive: true, force: true })
}
