import test from 'node:test'
import assert from 'node:assert/strict'
import { compile, complete, mount } from '../src/index.mjs'
import { formatFrame } from '../src/format.mjs'
import { compileProject } from '../src/project.mjs'
import { emitHTML, emitReact } from '../src/web.mjs'
import { destinationCodec, connectDestination } from '../src/navigation.mjs'

const screens = 'type Screen = Home | Entry(Int) | Item(String, Bool) | Broken'
const body = `
type Sort = Date | Name
component Browse(){
  state screen: Screen = Home
  state q = ""
  state page = 1
  state sorted = false
  state order: Sort = Name
  state privateData = "local"
  state ids = [1,2,3]
  destination screen(q, sorted, page, order) recover Broken
  action open(id: Int) { edit { screen = Entry(id) } }
  action pin() { edit { privateData = "mine" } }
  view { Text(q) }
}`
const source = screens + body
const ir = compile(source)
const { read, write } = destinationCodec(ir)
const variant = (tag, ...values) => ({ tag, values })

test('a typed destination is opt-in and survives formatting, linking and emission', () => {
  assert.equal(ir.version, 17)
  const formatted = formatFrame(source)
  assert.equal(formatFrame(formatted), formatted)
  assert.match(formatted, /\n    destination screen\(q, sorted, page, order\) recover Broken/)
  const linked = compileProject(
    {
      'Screens.frame': 'export ' + screens,
      'App.frame': 'import { Screen } from "./Screens"' + body
    },
    'App.frame'
  )
  for (const program of [compile(formatted), linked]) {
    const codec = destinationCodec(program)
    assert.deepEqual(codec.read('#/entry/25'), { screen: variant('Entry', 25) })
    assert.deepEqual(codec.read('#/unknown'), { screen: variant('Broken') })
    assert.match(emitReact(program), /function destinationCodec\(/)
    assert.match(emitHTML(program), /function destinationCodec\(/)
  }
  const plain = compile('component Plain() {state destination = "hello" view { Text(destination) }}')
  assert.ok(plain.version < 17)
  assert.doesNotMatch(emitReact(plain), /function destinationCodec\(/)
  assert.doesNotMatch(emitHTML(plain), /function destinationCodec\(/)
  assert.equal(mount(plain).restoreDestination, undefined)
})

test('invalid destinations fail at compile time, including incorrect constructors', () => {
  for (const [from, to, code] of [
    ['destination screen(', 'destination screen() recover Broken destination screen(', 'E3101'],
    ['state q = ""', 'let q = ""', 'E3102'],
    ['screen(q,', 'screen(missing,', 'E3102'],
    ['screen(q,', 'screen(q, q,', 'E3102'],
    ['screen(q,', 'screen(screen,', 'E3102'],
    ['screen(q,', 'page(q,', 'E3103'],
    ['Item(String', 'Item(List<String>', 'E3103'],
    ['Item(String', 'Item(Sort', 'E3103'],
    ['screen(q,', 'screen(ids,', 'E3104'],
    ['recover Broken', 'recover Name', 'E3105'],
    ['recover Broken', 'recover Entry', 'E0302'],
    ['Entry(id)', 'Entry("wrong")', 'E0301'],
    ['Entry(id)', 'Entry()', 'E0302']
  ])
    assert.throws(() => compile(source.replace(from, to)), { code }, to)
  assert.throws(() => compile(source + ' component Outer(){view{Browse()}}'), { code: 'E3101' })
})

test('route paths and query values round trip with strict types and percent encoding', () => {
  const defaults = mount(ir).destinationDefaults
  assert.equal(write(defaults, defaults), '#/home')
  assert.deepEqual(read(''), {})
  assert.deepEqual(read('#'), {})
  const args = {
    screen: variant('Item', 'one/two?#', true),
    q: '雪 = +&',
    sorted: true,
    page: 2,
    order: variant('Date')
  }
  const link = '#/item/one%2Ftwo%3F%23/true?q=%E9%9B%AA%20%3D%20%2B%26&sorted=true&page=2&order=Date'
  assert.equal(write({ ...defaults, ...args }, defaults), link)
  assert.deepEqual(read(link), args)
  assert.deepEqual(read('#/item//false?q=red+fox'), { screen: variant('Item', '', false), q: 'red fox' })
  assert.deepEqual(read('#/entry/-2147483648'), { screen: variant('Entry', -2147483648) })
})

test('invalid links discard all fields and use the explicit error case', () => {
  for (const hash of [
    '#other',
    '#/',
    '#/unknown',
    '#/entry',
    '#/entry/1/2',
    '#/entry/01',
    '#/entry/-0',
    '#/entry/+1',
    '#/entry/1.0',
    '#/entry/2147483648',
    '#/entry/-2147483649',
    '#/entry/NaN',
    '#/entry/%E0',
    '#/item/slug/1',
    '#/home?sorted=TRUE',
    '#/home?order=name',
    '#/home?q=%XX',
    '#/home?q=' + 'x'.repeat(65537),
    '#/home?q=ok&privateData=secret',
    '#/home?__proto__=x',
    '#/home?screen=Home',
    '#/home?page=2&page=3',
    '#/home?q=a=b',
    '#/home?q=one?two',
    '#/home?q'
  ])
    assert.deepEqual(read(hash), { screen: variant('Broken') }, hash.slice(0, 120))
})

test('history restores one checked patch, resets omitted defaults and preserves private state', async () => {
  const app = mount(ir)
  await app.dispatch('pin')
  await app.dispatch('open', 25)
  const state = () => app.getSnapshot().state
  assert.equal(write(state(), app.destinationDefaults), '#/entry/25')
  let notifications = 0
  app.subscribe(() => notifications++)
  app.restoreDestination({ ...read('#/home?q=dex&page=3&order=Date'), privateData: 'URL' })
  assert.equal(notifications, 1)
  assert.equal(state().privateData, 'mine')
  assert.equal(state().page, 3)
  const before = state()
  assert.throws(() => app.restoreDestination({ q: 'new', page: 'three' }), /Expected/)
  assert.equal(state(), before)
  app.restoreDestination(read('#/entry/11'))
  assert.equal(notifications, 2)
  assert.equal(state().q, '')
  assert.equal(state().page, 1)
  assert.deepEqual(state().order, variant('Name'))
  assert.deepEqual(state().screen, variant('Entry', 11))
  app.restoreDestination(read('#/entry/11'))
  assert.equal(notifications, 2)
  app.dispose()
})

test('the browser adapter preserves host history state and releases listeners on unmount', async () => {
  const location = { hash: '#/entry/9' }
  const listeners = new Map()
  const history = {
    state: { host: 42 },
    scrollRestoration: 'auto',
    replaceState(value, title, url) {
      this.state = value
      if (url) location.hash = url
    },
    pushState(value, title, url) {
      this.replaceState(value, title, url)
    }
  }
  const win = {
    location,
    history,
    scrollX: 0,
    scrollY: 0,
    addEventListener: (name, handler) => listeners.set(name, handler),
    removeEventListener: (name, handler) => {
      assert.equal(listeners.get(name), handler)
      listeners.delete(name)
    },
    cancelAnimationFrame() {},
    requestAnimationFrame() {
      return 1
    }
  }
  const root = { ownerDocument: { defaultView: win }, querySelectorAll: () => [] }
  const app = mount(ir)
  const detach = connectDestination(ir, app, root)
  assert.equal(history.scrollRestoration, 'manual')
  assert.equal(listeners.size, 2)
  assert.deepEqual(app.getSnapshot().state.screen, variant('Entry', 9))
  await app.dispatch('open', 25)
  assert.equal(location.hash, '#/entry/25')
  assert.equal(history.state.host, 42)
  detach()
  assert.equal(history.scrollRestoration, 'auto')
  assert.equal(listeners.size, 0)
  await app.dispatch('open', 10)
  assert.equal(location.hash, '#/entry/25')
  app.dispose()
})

test('completion uses an in-scope screen with a no-argument recovery case', () => {
  const sample =
    screens +
    '\ncomponent Browse(){\n    state screen: Screen = Home\n    dest\n    view { Text("Ready") }\n}'
  const results = complete(sample, sample.indexOf('dest') + 4, { explicit: true })
  const item = results.items.find((entry) => entry.name === 'destination')
  assert.equal(item.text, 'destination screen() recover Home')
  compile(sample.slice(0, results.from) + item.text + sample.slice(results.to))
})
