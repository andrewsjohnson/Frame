import test from 'node:test'
import assert from 'node:assert/strict'
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
  rmSync,
  symlinkSync,
  statSync,
  existsSync
} from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { spawnSync } from 'node:child_process'
import frame from '../vite/index.mjs'
import { syncTypes } from '../tools/sync-types.mjs'
import { updateFrameModule } from '../src/vite-client.mjs'
import { openProject } from '../src/project-node.mjs'
import { emitReact, runtimePrefix } from '../src/web.mjs'

const code = readFileSync(new URL('../examples/Counter.frame', import.meta.url), 'utf8')
function setup(t, options, command = 'serve', sourcemap = false) {
  const root = mkdtempSync(join(tmpdir(), 'frame-vite-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const file = join(root, 'App.frame'),
    types = join(root, 'App.d.frame.ts')
  writeFileSync(file, code)
  const plugin = frame(options)
  plugin.configResolved({ command, root, build: { sourcemap } })
  const watched = new Set()
  function transform(input = code, id = file, ssr = false) {
    const ctx = {
      addWatchFile: (f) => watched.add(f),
      error: (message) => {
        throw Error(message)
      }
    }
    if (command === 'build') return plugin.load.call(ctx, id)
    return plugin.transform.call(ctx, input, id, { ssr })
  }
  return { plugin, root, file, types, transform, watched }
}

test('direct imports use the Vite buffer and emit safe maps and guarded declarations', (t) => {
  const { file, types, transform } = setup(t)
  const first = transform(code.replaceAll('initial', 'seed'), file + '?import')
  assert.match(first.code, /import.meta.hot.accept\(\)/)
  assert.ok(first.code.includes(runtimePrefix + 'vite-client.mjs'))
  assert.match(first.code, /return createViteComponent\(/)
  assert.doesNotMatch(first.code, /function createDebugSession\(/)
  assert.doesNotMatch(first.code, /sourceMappingURL/)
  assert.deepEqual(first.map.sources, ['frame:///App.frame'])
  assert.deepEqual(first.map.sourcesContent, [''])
  const decl = readFileSync(types, 'utf8')
  assert.match(decl, /readonly seed\?: number/)
  assert.doesNotMatch(decl, /readonly initial/)
  const stamp = statSync(types).mtimeMs
  transform(code.replaceAll('initial', 'seed'))
  assert.equal(statSync(types).mtimeMs, stamp)
  assert.throws(
    () => transform(code.replace('step = 1', 'step = nope')),
    /App.frame:.*Unknown name nope/
  )
  assert.equal(readFileSync(types, 'utf8'), decl)
  assert.equal(syncTypes(file), types)
  assert.match(readFileSync(types, 'utf8'), /readonly initial\?: number/)
  writeFileSync(types, decl + '// keep\n')
  assert.throws(() => transform(), /Preserving/)
  assert.equal(readFileSync(types, 'utf8'), decl + '// keep\n')
  assert.equal(transform(code, file + '?raw'), undefined)
  assert.equal(transform(code, file + '?url'), undefined)
  assert.equal(transform(code, file + '.ts'), undefined)
})

test('never write through links, outside the Vite root or inside node_modules', (t) => {
  const { root, file, types, transform, plugin } = setup(t)
  if (process.platform !== 'win32') {
    symlinkSync(file, types)
    assert.throws(() => transform(), /Preserving/)
    assert.equal(readFileSync(file, 'utf8'), code)
    rmSync(types)
  }
  const other = mkdtempSync(join(tmpdir(), 'frame-outside-'))
  t.after(() => rmSync(other, { recursive: true, force: true }))
  plugin.configResolved({ root: other, command: 'serve' })
  transform()
  assert.ok(!existsSync(types))
  const dep = join(root, 'node_modules')
  mkdirSync(dep)
  plugin.configResolved({ root, command: 'serve' })
  transform(code, join(dep, 'App.frame'))
  assert.ok(!existsSync(join(dep, 'App.d.frame.ts')))
})

test('production and SSR use the React backend, without HMR or the inspector', (t) => {
  const { transform, file, types } = setup(t, { types: false }, 'build')
  const result = transform()
  const standalone = emitReact(openProject(file).compile())
  assert.match(standalone, /function createLocalComponent\(/)
  assert.ok(!standalone.includes(runtimePrefix))
  assert.ok(result.code.includes(runtimePrefix + 'local-react.mjs'))
  assert.doesNotMatch(result.code, /function createLocalComponent\(/)
  assert.match(result.code, /return createLocalComponent\(/)
  assert.equal(result.map, null)
  assert.ok(!existsSync(types))
  const dev = setup(t, { devtools: false })
  assert.match(dev.transform().code, /\.\.\.options\},false\)/)
  for (const output of [
    result,
    dev.transform(code, dev.file, true),
    setup(t, {}, 'build', true).transform()
  ]) {
    assert.ok(!output.code.includes(runtimePrefix + 'vite-client.mjs'))
    assert.doesNotMatch(output.code, /import.meta.hot|frame-inspector|createDebugSession/)
  }
  assert.ok(setup(t, {}, 'build', true).transform().map)
})

test('build maps start with the compiled client module and exclude server source', (t) => {
  const { file, transform, plugin } = setup(t, {}, 'build', true)
  const mixed = 'server fn secret() -> String = "PRIVATE_SERVER_TEXT"\n' + code
  writeFileSync(file, mixed)
  assert.equal(plugin.transform(mixed, file, {}), undefined)
  const loaded = transform()
  assert.deepEqual(loaded.map.sources, ['App.frame'])
  assert.doesNotMatch(JSON.stringify(loaded), /PRIVATE_SERVER_TEXT/)
  assert.deepEqual(loaded.map.sourcesContent, [''])
})

test('linked and missing files invalidate their importing entry, then release stale edges', (t) => {
  const { root, transform, watched, file, plugin } = setup(t)
  const source = code.replace(/^fn double.*$/m, 'import { double } from "./Math"')
  const math = join(root, 'Math.frame')
  const path = math.replaceAll('\\', '/')
  const node = { id: file }
  const invalidate = () =>
    plugin.handleHotUpdate({
      file: path,
      modules: [],
      server: {
        moduleGraph: {
          getModulesByFile: (id) => (id === file.replaceAll('\\', '/') ? new Set([node]) : undefined)
        }
      }
    })
  assert.throws(() => transform(source), /Math/)
  assert.ok(watched.has(path))
  assert.deepEqual(invalidate(), [node])
  writeFileSync(math, 'export fn double(n: Int) -> Int = n * 2')
  assert.ok(transform(source).map.sources.includes('frame:///Math.frame'))
  assert.deepEqual(invalidate(), [node])
  transform(code)
  assert.equal(invalidate(), undefined)
})

test('hot module data only persists the program and live subscriptions', () => {
  const hot = { data: {} }
  const first = updateFrameModule(hot, { entry: 'A', frameSites: { a: 1 } })
  assert.equal(first.program.frameSites.a, 1)
  assert.ok(!Object.keys(first.program).includes('frameSites'))
  let updated
  first.listeners.add(() => (updated = first.program.entry))
  assert.equal(updateFrameModule(hot, { entry: 'B' }), first)
  assert.equal(updated, 'B')
  assert.notEqual(updateFrameModule({ data: {} }, { entry: 'C' }), first)
})

test('frame sync works before Vite runs and rejects test files', (t) => {
  const { root, types } = setup(t)
  const run = (file) =>
    spawnSync(process.execPath, [resolve('bin/frame.mjs'), 'sync', file], {
      cwd: root,
      encoding: 'utf8'
    })
  const result = run('App.frame')
  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stdout.trim(), types)
  assert.equal(run('App.test.frame').status, 1)
})
