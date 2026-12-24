import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { SourceMap } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { runtimePrefix } from '../src/web.mjs'
import frame from '../vite/index.mjs'

const counter = readFileSync(new URL('../examples/Counter.frame', import.meta.url), 'utf8')

// Load the plugin's actual ESM graph with Node. Keep the SDK's unit suite
// self-contained. The packaged integration suite exercises Vite and React.
function fixture(t, dev = false) {
  const root = mkdtempSync(join(tmpdir(), 'frame-runtime-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const plugin = frame({ types: false })
  plugin.configResolved({ command: dev ? 'serve' : 'build', root, build: { sourcemap: true } })
  const modules = new Map()
  const ctx = {
    addWatchFile() {},
    error(message) {
      throw Error(message)
    }
  }
  const put = (name, value) => writeFileSync(join(root, name), value)
  put(
    'hooks.mjs',
    `
    export function createElement(type, props, ...children) {
      return typeof type === 'function' ? type(props) : {type,props,children}
    }
    export function useRef(current) { return {current} }
    export function useState(init) { return [typeof init === 'function' ? init() : init,()=>{}] }
    export function useSyncExternalStore(_, read) { return read() }
    export function useReducer(_, value) { return [value,()=>{}] }
    export function useEffect() {}
    export function useLayoutEffect() {}
  `
  )
  function link(source, importer) {
    return source.replace(/^(import [^\n]*? from )(['"])([^'"]+)\2/gm, (_, start, quote, specifier) => {
      if (specifier === 'react') return start + '"./hooks.mjs"'
      if (specifier.startsWith('./') && importer.endsWith('.frame'))
        return start + JSON.stringify(specifier)
      const resolved = plugin.resolveId(specifier, importer)
      assert.ok(resolved, specifier)
      assert.equal(resolved.moduleSideEffects, false)
      const { id } = resolved
      if (!modules.has(id)) {
        const name = 'shared-' + modules.size + '.mjs'
        modules.set(id, name)
        put(name, link(plugin.load(id), id))
      }
      return start + '"./' + modules.get(id) + '"'
    })
  }
  function entry(name, source, ssr = false) {
    const id = join(root, name + '.frame')
    writeFileSync(id, source)
    const { code, map } = dev
      ? plugin.transform.call(ctx, source, id, { ssr })
      : plugin.load.call(ctx, id)
    put(name + '.mjs', link(code, id))
    return { code, map, load: () => import(pathToFileURL(join(root, name + '.mjs')).href) }
  }
  return { plugin, modules, entry, put }
}

test('shared runtime keeps program state local and shares only equivalent style tables', async (t) => {
  const { entry, modules } = fixture(t)
  const a = await entry('One', counter).load()
  const b = await entry('Two', counter.replace('component Counter(', 'component Second(')).load()
  assert.equal(a.jsonSource, b.jsonSource)
  assert.equal(a.querySource, b.querySource)
  assert.equal(a.createResourceCache, b.createResourceCache)
  assert.notEqual(a.default, b.default)
  assert.equal(a.cssText, b.cssText)
  assert.equal(a.default({ initial: 3 }).props['data-frame'], 'Counter')
  assert.equal(b.default({ initial: 8 }).props['data-frame'], 'Second')
  assert.equal(a.configure({ stylesheet: false })({}).children[0], null)
  const designs = () =>
    [...modules.keys()].filter((id) => id.startsWith('\0' + runtimePrefix + 'design/'))
  assert.equal(designs().length, 1)
  const other = await entry('Other', counter.replace('12px', '16px')).load()
  assert.notEqual(a.cssText, other.cssText)
  assert.equal(designs().length, 2)
  const general = await entry('General', 'component General() {view{ Text("Hello") }}').load()
  assert.equal(general.default({}).props['data-frame'], 'General')
  assert.equal(a.createResourceCache, general.createResourceCache)
  assert.ok(![...modules.keys()].some((id) => /history|devtools|vite-client/.test(id)))
})

test('foreign functions stay attached to their declaring entry and effects stay lazy', async (t) => {
  const { entry, put } = fixture(t)
  put('one.mjs', 'export function label(){return "First label"}')
  put('two.mjs', 'export function label(){return "Second label"}')
  put('host.mjs', 'throw Error("Loaded before dispatch")')
  const component = (path) => `js fn label() -> String assume pure from "./${path}.mjs"
    js fn host(n:Int) -> Int from "./host.mjs"
    component App(){
      state score = 0
      single action sample() !{Foreign,Async,Fail,State}{
        let n = try await host(1)
        edit { score += n }
      }
      view { Text(label()) Button("Read",onPress:sample) }
    }`
  const a = await entry('First', component('one')).load()
  const b = await entry('Second', component('two')).load()
  assert.equal(a.default({}).children[1][0].children[0], 'First label')
  assert.equal(b.default({}).children[1][0].children[0], 'Second label')
})

test('dev, SSR and build entries keep the same API and individual Frame error locations', async (t) => {
  const src =
    'server fn hidden() -> String = "private server"\ncomponent Broken() { view { Text("{1 / 0}") } }'
  const dev = fixture(t, true)
  const prod = fixture(t)
  let surface
  for (const [name, target, ssr] of [
    ['Live', dev, false],
    ['Server', dev, true],
    ['Built', prod, false]
  ]) {
    const { load, code, map } = target.entry(name, src, ssr)
    assert.doesNotMatch(JSON.stringify({ code, map }), /private server/)
    assert.deepEqual(map.sourcesContent, [''])
    const mod = await load()
    surface ??= Object.keys(mod)
    assert.deepEqual(Object.keys(mod), surface)
    assert.throws(
      () => mod.default({}),
      (error) => {
        assert.equal(error.frame.file, name + '.frame')
        assert.equal(error.frame.line, 2)
        assert.equal(error.frame.offset, src.indexOf('/'))
        return true
      }
    )
    const rows = code.split('\n')
    const i = rows.findIndex((line) => line.includes('  ' + src.indexOf('/') + ':{location:'))
    assert.ok(i >= 0)
    const loc = new SourceMap(map).findEntry(i, rows[i].indexOf('fn(e,env,read)'))
    assert.equal(loc.originalLine, 1)
    assert.equal(loc.originalColumn, src.split('\n')[1].indexOf('/'))
  }
  assert.ok(dev.modules.has('\0' + runtimePrefix + 'vite-client.mjs'))
})

test('only known runtime IDs resolve and no virtual path can load unrelated SDK files', (t) => {
  const { plugin, entry, modules } = fixture(t)
  entry('App', counter)
  const importer = '\0' + runtimePrefix + 'machine.mjs'
  assert.equal(plugin.resolveId('./parser.mjs', importer).id, '\0' + runtimePrefix + 'parser.mjs')
  assert.equal(plugin.resolveId('./parser.mjs', '/app/user.mjs'), undefined)
  for (const name of [
    '../package.json',
    '../../../examples/Counter.frame',
    '../tools/lsp.mjs',
    'web.mjs',
    '../src/parser.mjs',
    '%2e%2e/parser.mjs',
    'parser.mjs?raw',
    'design/../../package.json',
    '..\\package.json',
    'parser.mjs\0'
  ]) {
    assert.equal(plugin.resolveId(runtimePrefix + name), undefined)
    assert.equal(plugin.resolveId('./' + name, importer), undefined)
    assert.equal(plugin.load('\0' + runtimePrefix + name), undefined)
    assert.equal(plugin.load(runtimePrefix + name), undefined)
  }
  const firstDesign = [...modules.keys()].find((id) => id.startsWith('\0' + runtimePrefix + 'design/'))
  assert.ok(plugin.load(firstDesign))
  plugin.closeBundle()
  assert.equal(plugin.load(firstDesign), undefined)
})
