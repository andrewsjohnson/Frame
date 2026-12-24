import test from 'node:test'
import assert from 'node:assert/strict'
import { compile, complete, mount, emitDeclarations } from '../src/index.mjs'
import { formatFrame } from '../src/format.mjs'
import { compileProject } from '../src/project.mjs'
import { emitHTML, emitReact } from '../src/web.mjs'
import { destinationCodec, connectDestination, initialDestination } from '../src/navigation.mjs'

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

const hosted = { mode: 'path', base: '/docs/' }

test('hosted routes accept request targets, absolute URLs and typed queries at the base', () => {
  const decode = (url) => initialDestination(ir, { ...hosted, url })
  assert.deepEqual(decode('/docs'), {})
  assert.deepEqual(decode('/docs/?page=3&order=Date'), { page: 3, order: variant('Date') })
  assert.deepEqual(decode('/docs?sorted=true&q=茶'), { sorted: true, q: '茶' })
  assert.deepEqual(decode('https://example.org/docs/entry/25?q=fox+glove#local'), {
    screen: variant('Entry', 25),
    q: 'fox glove'
  })
  assert.deepEqual(decode(new URL('https://example.org/docs/entry/9')), { screen: variant('Entry', 9) })
  assert.deepEqual(decode('/docs/entry/1?q=valid&privateData=secret'), { screen: variant('Broken') })
  assert.deepEqual(decode('/docs/entry/1?q=valid&page=01'), { screen: variant('Broken') })
  assert.deepEqual(decode('/docs/entry/???'), { screen: variant('Broken') })
  assert.deepEqual(decode('/docset/entry/1'), {})
  assert.deepEqual(decode('/docs'), {})
  assert.deepEqual(decode('/docs/entry/25?page=1&page=2'), { screen: variant('Broken') })
  assert.deepEqual(initialDestination(ir, { mode: 'path', url: '/entry/25' }), {
    screen: variant('Entry', 25)
  })
  assert.throws(() => initialDestination(ir, { mode: 'relative' }), /navigation mode/)
  for (const base of [
    '//evil',
    '/foo/../bar',
    '/foo#bar',
    'foo',
    '/doc//path',
    '/doc/%2e%2e',
    '/foo?q=bar'
  ])
    assert.throws(() => initialDestination(ir, { ...hosted, base }), /base path/)
  assert.throws(() => initialDestination(ir, { ...hosted, router: {} }), /read, navigate and subscribe/)
  assert.match(emitDeclarations(ir), /navigation\?: \{\s+mode: "path"/)
  assert.match(emitDeclarations(ir), /subscribe\(listener: \(\) => void\): \(\) => void/)
  assert.doesNotMatch(emitDeclarations(compile('component Plain(){view{Text("Hi")}}')), /navigation\?/)
})
test('dot segments, empty strings and escaped prefix characters survive the browser URL parser', () => {
  const { write } = destinationCodec(ir, true)
  const defaults = mount(ir).destinationDefaults
  for (const payload of [
    '.',
    '..',
    '',
    '~',
    '~.',
    '~..',
    '~~end',
    '%2e%2e',
    '../../top',
    'a/?#',
    '🙂'
  ]) {
    const screen = variant('Item', payload, true)
    const url = new URL(
      '/docs' + write({ ...defaults, screen }, defaults).slice(1),
      'https://example.org'
    )
    assert.deepEqual(initialDestination(ir, { ...hosted, url }), { screen }, payload)
  }
})

test('only declared fields can be seeded before the first render and resource read', async (t) => {
  const base = mount(ir, { initialDestination: { q: 'aster', privateData: 'injected' } })
  t.after(() => base.dispose())
  assert.equal(base.getSnapshot().state.privateData, 'local')
  assert.equal(base.getSnapshot().view[0].args.text, 'aster')
  assert.equal(base.destinationDefaults.q, '')
  assert.throws(() => mount(ir, { initialDestination: { page: 'wrong' } }), /Expected/)
  const program = compile(`
   type Screen = ListView | Invalid
   source catalog.find(q:String) -> String
   component Catalog(){
    state screen: Screen = ListView
    state q = "wrong"
    destination screen(q) recover Invalid
    resource result = catalog.find(q).latest()
    view {match result {
     Loading => Text("Wait")
     Failed(reason) => Text("Failed")
     Ready(data) => Text(data)
    }}
   }`)
  const seen = []
  const app = mount(program, {
    initialDestination: initialDestination(program, { ...hosted, url: '/docs/listview?q=typed' }),
    sources: {
      'catalog.find': ({ q }) => {
        seen.push(q)
        return q
      }
    }
  })
  t.after(() => app.dispose())
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.deepEqual(seen, ['typed'])
  assert.equal(app.getSnapshot().view[0].args.text, 'typed')
})

test('a host router retains history ownership, controls vetoes and suspends outside the base', async (t) => {
  let selected = '/docs/entry/7?q=oak',
    listener,
    detached = 0
  const calls = [],
    errors = []
  const router = {
    read: () => selected,
    subscribe(fn) {
      listener = fn
      return () => {
        detached++
        listener = null
      }
    },
    navigate(url, { replace }) {
      calls.push([url, replace])
      selected = url
      listener()
    }
  }
  const options = { ...hosted, router }
  const app = mount(ir, { initialDestination: initialDestination(ir, options) })
  t.after(() => app.dispose())
  const history = { state: { custom: true }, scrollRestoration: 'auto' }
  const root = { ownerDocument: { defaultView: { history } } }
  const state = () => app.getSnapshot().state
  const detach = connectDestination(ir, app, root, options, (e) => errors.push(e.message))
  assert.deepEqual(state().screen, variant('Entry', 7))
  await app.dispatch('open', 25)
  app.restoreDestination({ ...state(), q: 'new search' })
  assert.deepEqual(calls, [
    ['/docs/entry/25?q=oak', false],
    ['/docs/entry/25?q=new%20search', true]
  ])
  assert.deepEqual(history, { state: { custom: true }, scrollRestoration: 'auto' })
  selected = '/docs/entry/7?q=oak'
  listener()
  assert.equal(state().q, 'oak')
  await app.dispatch('pin')
  selected = '/settings'
  listener()
  await app.dispatch('open', 23)
  assert.equal(calls.length, 2)
  selected = '/docs/home'
  listener()
  assert.deepEqual(state().screen, variant('Home'))
  assert.equal(state().privateData, 'mine')
  router.navigate = () => false
  await app.dispatch('open', 9)
  assert.deepEqual(state().screen, variant('Home'))
  router.navigate = () => Promise.reject(new Error('Could not navigate'))
  await app.dispatch('open', 9)
  await Promise.resolve()
  assert.deepEqual(state().screen, variant('Home'))
  assert.deepEqual(errors, ['Could not navigate'])
  let reject
  router.navigate = () => new Promise((_, r) => (reject = r))
  await app.dispatch('open', 4)
  selected = '/docs/entry/10'
  listener()
  reject(new Error('stale'))
  await Promise.resolve()
  assert.deepEqual(state().screen, variant('Entry', 10))
  assert.equal(errors.length, 1)
  await app.dispatch('open', 5)
  detach()
  reject(new Error('closed'))
  await Promise.resolve()
  assert.equal(detached, 1)
  assert.equal(listener, null)
  assert.equal(errors.length, 1)
})
