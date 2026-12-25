import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { compile } from '../src/check.mjs'
import { emitReact, emitReactClient, emitRSC, packageRuntime } from '../src/web.mjs'
import { frameVersion } from '../src/version.mjs'

const here = fileURLToPath(new URL('.', import.meta.url))
const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8')
const manifest = JSON.parse(read('../package.json'))
const counter = read('../examples/Counter.frame')
const imports = (text) => [...text.matchAll(/^import [^\n]*? from "([^"]+)"/gm)].map((match) => match[1])

// A module inside this package can import the package by its own name, as an
// installed copy is imported from an app. So the real entry points are used.
function workspace(t) {
  const dir = mkdtempSync(join(here, '.shared-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  writeFileSync(
    join(dir, 'hooks.mjs'),
    `export function createElement(type, props, ...children) {
      return typeof type === 'function' ? type(props) : {type,props,children}
    }
    export const Fragment = 'fragment', Suspense = 'suspense'
    export function useRef(current) { return {current} }
    export function useState(init) { return [typeof init === 'function' ? init() : init,()=>{}] }
    export function useSyncExternalStore(_, read) { return read() }
    export function useReducer(_, value) { return [value,()=>{}] }
    export function useEffect() {}
    export function useLayoutEffect() {}
  `
  )
  return (name, text) => {
    writeFileSync(join(dir, name), text.replace('from "react"', 'from "./hooks.mjs"'))
    return import(pathToFileURL(join(dir, name)).href)
  }
}

test('a shared build imports the runtime and carries none of it', () => {
  const ir = compile(counter)
  const alone = emitReact(ir)
  const shared = emitReact(ir, { sharedRuntime: true })
  assert.match(alone, /function createLocalComponent\(/)
  assert.doesNotMatch(shared, /function createLocalComponent\(/)
  assert.ok(shared.length < alone.length / 4, shared.length + ' of ' + alone.length)
  assert.deepEqual(imports(shared), [
    'react',
    packageRuntime + 'version.mjs',
    packageRuntime + 'design.mjs',
    packageRuntime + 'resources.mjs',
    packageRuntime + 'pool.mjs',
    packageRuntime + 'local-react.mjs'
  ])
  assert.equal(emitReactClient(ir, { sharedRuntime: true }), "'use client'\n" + shared)
  // Building alone is unchanged, and stays the default.
  assert.equal(emitReact(ir, { sharedRuntime: false }), alone)
  assert.equal(emitReact(ir, {}), alone)
})

test('every import a shared build can write is an entry point of the package', () => {
  // The emitter names each runtime file it can import in one place.
  const named = [...read('../src/web.mjs').matchAll(/\buse\('([a-z-]+)'/g)].map((match) => match[1])
  // The live preview is the Vite plugin's own, and it resolves that itself.
  const files = [...new Set(named)].filter((name) => name !== 'vite-client').sort()
  assert.ok(files.length >= 14, files.join(', '))
  const opened = Object.keys(manifest.exports)
    .filter((key) => key.startsWith('./runtime/'))
    .sort()
  // Nothing else is opened up under this path, and nothing is missing.
  assert.deepEqual(
    opened,
    files.map((name) => './runtime/' + name + '.mjs')
  )
  for (const name of files) {
    assert.equal(manifest.exports['./runtime/' + name + '.mjs'], './src/' + name + '.mjs')
    assert.equal(
      import.meta.resolve(packageRuntime + name + '.mjs'),
      new URL('../src/' + name + '.mjs', import.meta.url).href
    )
  }
  // Real builds stay inside that list.
  for (const path of ['../examples/Search.frame', '../examples/Tasks.frame', './fixtures/Seats.frame'])
    for (const specifier of imports(emitReact(compile(read(path)), { sharedRuntime: true })))
      if (specifier.startsWith(packageRuntime))
        assert.ok(files.includes(specifier.slice(packageRuntime.length, -4)), specifier)
})

test('two shared modules run from one copy of the runtime', async (t) => {
  const load = workspace(t)
  const a = await load('One.mjs', emitReact(compile(counter), { sharedRuntime: true }))
  const b = await load(
    'Two.mjs',
    emitReact(compile(counter.replace('component Counter(', 'component Second(')), {
      sharedRuntime: true
    })
  )
  assert.equal(a.jsonSource, b.jsonSource)
  assert.equal(a.createResourceCache, b.createResourceCache)
  assert.notEqual(a.default, b.default)
  assert.equal(a.default({ initial: 3 }).props['data-frame'], 'Counter')
  assert.equal(b.default({ initial: 8 }).props['data-frame'], 'Second')
  // A module that needs the full runtime shares the same files.
  const full = await load(
    'Search.mjs',
    emitReact(compile(read('../examples/Search.frame')), { sharedRuntime: true })
  )
  assert.equal(full.jsonSource, a.jsonSource)
  assert.equal(typeof full.default, 'function')
})

test('a module built with another release stops with a clear message', async (t) => {
  const load = workspace(t)
  const text = emitReact(compile(counter), { sharedRuntime: true })
  assert.ok(text.includes('if (frameVersion !== "' + frameVersion + '")'))
  await assert.rejects(
    load(
      'Old.mjs',
      text
        .replaceAll('"' + frameVersion + '"', '"0.9.0"')
        .replaceAll('Frame ' + frameVersion, 'Frame 0.9.0')
    ),
    new RegExp(
      'built with Frame 0\\.9\\.0 and found the runtime of Frame ' +
        frameVersion.replaceAll('.', '\\.') +
        '\\. Build it again'
    )
  )
  assert.equal(frameVersion, manifest.version)
})

test('a server page and its browser module share the runtime too', async (t) => {
  const load = workspace(t)
  const files = emitRSC(compile(read('../examples/Server.frame')), { sharedRuntime: true })
  assert.deepEqual(
    imports(files['Frame.server.mjs']).filter((name) => name.startsWith(packageRuntime)),
    [packageRuntime + 'version.mjs', packageRuntime + 'server.mjs']
  )
  assert.ok(imports(files['Frame.client.mjs']).includes(packageRuntime + 'island.mjs'))
  assert.doesNotMatch(files['Frame.server.mjs'], /function createServerPage\(/)
  assert.doesNotMatch(files['Frame.client.mjs'], /function createIsland\(/)
  const client = await load('Frame.client.mjs', files['Frame.client.mjs'])
  const server = await load('Frame.server.mjs', files['Frame.server.mjs'])
  assert.equal(typeof client.default, 'function')
  assert.equal(typeof server.default, 'function')
  // The declarations and the manifest do not depend on how the runtime arrives.
  const alone = emitRSC(compile(read('../examples/Server.frame')))
  for (const name of ['Frame.server.d.mts', 'Frame.client.d.mts', 'frame-manifest.json'])
    assert.equal(files[name], alone[name])
})

test('the build command takes --shared-runtime for React targets only', (t) => {
  const dir = mkdtempSync(join(here, '.shared-cli-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const run = (...args) =>
    spawnSync(process.execPath, [join(here, '../bin/frame.mjs'), 'build', ...args], {
      cwd: join(here, '..'),
      encoding: 'utf8'
    })
  const built = run(
    'examples/Counter.frame',
    '--target',
    'react',
    '--shared-runtime',
    '-o',
    join(dir, 'A.mjs')
  )
  assert.equal(built.status, 0, built.stderr)
  assert.match(built.stdout, /Shared runtime · imports frame-language\/runtime, built with Frame /)
  assert.ok(readFileSync(join(dir, 'A.mjs'), 'utf8').includes(packageRuntime + 'local-react.mjs'))
  const mapped = run(
    'examples/Counter.frame',
    '--target',
    'react-client',
    '--shared-runtime',
    '--source-map',
    '-o',
    join(dir, 'B.mjs')
  )
  assert.equal(mapped.status, 0, mapped.stderr)
  const text = readFileSync(join(dir, 'B.mjs'), 'utf8')
  assert.match(text, /sourceMappingURL/)
  assert.ok(text.includes(packageRuntime + 'version.mjs'))
  const page = run(
    'examples/Server.frame',
    '--target',
    'rsc',
    '--shared-runtime',
    '-o',
    join(dir, 'page')
  )
  assert.equal(page.status, 0, page.stderr)
  assert.ok(
    readFileSync(join(dir, 'page/Frame.server.mjs'), 'utf8').includes(packageRuntime + 'server.mjs')
  )
  const both = run(
    'examples/Counter.frame',
    '--target',
    'react',
    '--shared-runtime',
    '--direct',
    '-o',
    join(dir, 'C.mjs')
  )
  assert.equal(both.status, 1)
  assert.match(both.stderr, /Use --direct or --shared-runtime, not both/)
  const page2 = run(
    'examples/Counter.frame',
    '--target',
    'html',
    '--shared-runtime',
    '-o',
    join(dir, 'D.html')
  )
  assert.equal(page2.status, 1)
  assert.match(page2.stderr, /--shared-runtime requires --target react, react-client or rsc/)
})
