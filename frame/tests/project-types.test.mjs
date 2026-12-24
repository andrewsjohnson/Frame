import test from 'node:test'
import assert from 'node:assert/strict'
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
  existsSync,
  statSync,
  rmSync,
  symlinkSync,
  linkSync
} from 'node:fs'
import { join, dirname, basename } from 'node:path'
import { tmpdir } from 'node:os'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { syncProject, discoverEntries } from '../tools/project-types.mjs'
import { syncTypes } from '../tools/sync-types.mjs'

const entry = 'component Badge(title: String){ view { Title(title) } }'
const cli = fileURLToPath(new URL('../bin/frame.mjs', import.meta.url))
const settings = {
  compilerOptions: {
    module: 'ESNext',
    moduleResolution: 'Bundler',
    target: 'ES2022',
    allowArbitraryExtensions: true,
    strict: true,
    skipLibCheck: true
  }
}

function fixture(t) {
  const tmp = mkdtempSync(join(tmpdir(), 'frame sync-'))
  t.after(() => rmSync(tmp, { recursive: true, force: true }))
  const root = join(tmp, 'app')
  mkdirSync(root)
  const path = (name) => join(root, name)
  function put(name, contents) {
    mkdirSync(dirname(path(name)), { recursive: true })
    writeFileSync(path(name), typeof contents === 'string' ? contents : JSON.stringify(contents))
  }
  const read = (name) => readFileSync(path(name), 'utf8')
  const run = (...args) =>
    spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8', cwd: root, timeout: 60000 })
  return { root, path, put, read, run }
}

test('discover actual imports across JSX, JS, TS, re-exports and literal dynamic imports', (t) => {
  const { root, put, path } = fixture(t)
  put(
    'main.tsx',
    [
      '// import Bad from "./Bogus.frame"',
      'const sample = "import Bad from \'./Quoted.frame\'"',
      'const node = <div>import Sample from "./JSX.frame"</div>',
      'import { default as Badge } from "./Badge.frame"',
      'const actual=<Badge title="hello"/>',
      'import source from "./Sample.frame?raw"',
      'import Same from "./Badge.frame"'
    ].join('\n')
  )
  put('view.jsx', 'export const load=()=>import("./Other.frame")')
  put('api.ts', 'export {default as Third} from "./Third.frame"')
  put('types.mts', 'type T=import("./Fourth.frame").Props')
  put('legacy.cjs', 'const Last=require("./Last.frame")')
  put('shelf.js', 'export {default as Item} from "./Item.frame"')
  put('ignored/Helper.frame', 'not a component')
  const names = ['Badge', 'Fourth', 'Item', 'Last', 'Other', 'Third']
  for (const name of names) put(name + '.frame', entry)
  assert.deepEqual(
    syncProject(root).entries,
    names.map((n) => path(n + '.frame'))
  )
  for (const name of names) assert.ok(existsSync(path(name + '.d.frame.ts')))
  const stamp = statSync(path('Badge.d.frame.ts')).mtimeMs
  assert.equal(syncProject(root).removed.length, 0)
  assert.equal(statSync(path('Badge.d.frame.ts')).mtimeMs, stamp)
  assert.equal(discoverEntries(root).imports.length, 7)
})

test('honor tsconfig references, extended paths, explicit includes and linked local barrels', (t) => {
  const { root, path, put, read } = fixture(t)
  put('tsconfig.json', { files: [], references: [{ path: './tsconfig.app.json' }] })
  put('base.json', { compilerOptions: { ...settings.compilerOptions, paths: { '@/*': ['./ui/*'] } } })
  put('tsconfig.app.json', {
    extends: './base.json',
    include: ['src/**/*.tsx'],
    exclude: ['src/ignored']
  })
  put('src/main.tsx', 'import { Other } from "../lib/index"\nimport Badge from "@/Badge.frame"')
  put('lib/index.ts', 'export {default as Other} from "../ui/Other.frame"')
  put('ui/Badge.frame', entry)
  put('ui/Other.frame', entry)
  put('src/ignored/demo.tsx', 'import Broken from "../Missing.frame"')
  put('tools/play.ts', 'import Wrong from "./Missing.frame"')
  assert.deepEqual(syncProject(root).entries, [path('ui/Badge.frame'), path('ui/Other.frame')])
  assert.match(read('ui/Badge.d.frame.ts'), /readonly title: string/)
  put('ui/Badge.frame', entry.replaceAll('title', 'name'))
  syncProject(root)
  assert.match(read('ui/Badge.d.frame.ts'), /readonly name: string/)
})

test('keep the last good declarations through invalid edits and report broken dependencies', (t) => {
  const { root, put, path, read } = fixture(t)
  put('main.ts', 'import Badge from "./Badge.frame"')
  put('Badge.frame', entry)
  syncProject(root)
  const before = read('Badge.d.frame.ts')
  put('Badge.frame', entry.replace('Title(title)', 'Title(unknownName)'))
  assert.throws(() => syncProject(root), /Badge.frame:1:.*Unknown name/)
  assert.equal(read('Badge.d.frame.ts'), before)
  put('main.ts', 'import Badge from ')
  syncProject(root)
  assert.equal(read('Badge.d.frame.ts'), before)
  put('main.ts', 'import Badge from "./Badge.frame"')
  rmSync(path('Badge.frame'))
  assert.throws(() => syncProject(root), /Missing source file/)
  assert.ok(!existsSync(path('Badge.d.frame.ts')))
})

test('prune obsolete managed types and deleted explicit sources, preserve other files', (t) => {
  const { root, put, path, read } = fixture(t)
  put('main.ts', 'import A from "./A.frame"; import B from "./B.frame"')
  for (const source of ['A', 'B', 'C', 'D']) put(source + '.frame', entry)
  syncProject(root)
  const edited = read('A.d.frame.ts') + '// user edit\n'
  put('A.d.frame.ts', edited)
  assert.throws(() => syncProject(root), /Preserving/)
  put('main.ts', 'export {}')
  put('Manual.d.frame.ts', '// manual')
  syncTypes(path('C.frame'))
  syncTypes(path('D.frame'))
  rmSync(path('D.frame'))
  const stale = syncProject(root)
    .removed.map((f) => basename(f))
    .sort()
  assert.deepEqual(stale, ['B.d.frame.ts', 'D.d.frame.ts'])
  assert.equal(read('A.d.frame.ts'), edited)
  assert.equal(read('Manual.d.frame.ts'), '// manual')
  assert.ok(existsSync(path('C.d.frame.ts')))
})

test('do not write outside the package or traverse dependencies, build output and links', (t) => {
  const { root, path, put } = fixture(t)
  for (const dir of ['..', 'node_modules/dependency', 'package', 'dist', 'out', '.hidden']) {
    put(dir + '/Widget.frame', entry)
    put(dir + '/view.jsx', 'import Widget from "./Widget.frame"')
  }
  put('package/package.json', {})
  put('main.tsx', 'import External from "../Widget.frame"\nimport Another from "./package/Widget.frame"')
  assert.deepEqual(syncProject(root).entries, [])
  assert.ok(!existsSync(path('../Widget.d.frame.ts')))
  if (process.platform !== 'win32') {
    symlinkSync(path('..'), path('linked'))
    put('from-link.ts', 'import External from "./linked/Widget.frame"')
    assert.deepEqual(syncProject(root).entries, [])
    assert.ok(!existsSync(path('../Widget.d.frame.ts')))
    put('App.frame', entry)
    const saved = syncTypes(path('App.frame'))
    linkSync(saved, path('../backup'))
    rmSync(path('App.frame'))
    assert.deepEqual(syncProject(root).removed, [])
    assert.ok(existsSync(saved))
  }
})

test('check and sync discover a new second import before Vite, then host tsc checks props', (t) => {
  const { path, run, put } = fixture(t)
  put('tsconfig.json', settings)
  put('App.frame', entry)
  put('src/Badge.frame', entry)
  put(
    'main.ts',
    'import App from "./App.frame"\nimport type {Props} from "./src/Badge.frame"\nconst props: Props={title:"hello"}'
  )
  // Provide an isolated host tsc with the real SDK TypeScript compiler. The
  // surrounding machine need not have any global npm packages installed.
  const ts = fileURLToPath(new URL('../vendor/typescript/lib/typescript.js', import.meta.url))
  put(
    'node_modules/typescript/bin/tsc',
    'const ts=require(' +
      JSON.stringify(ts) +
      ');ts.executeCommandLine(ts.sys,()=>{},process.argv.slice(2))'
  )
  const result = run('check')
  assert.equal(result.status, 0, result.stdout + result.stderr)
  assert.match(result.stdout, /2 Frame entries/)
  assert.ok(existsSync(path('src/Badge.d.frame.ts')))
  rmSync(path('src/Badge.d.frame.ts'))
  assert.equal(run('sync').status, 0)
  assert.ok(existsSync(path('src/Badge.d.frame.ts')))
  put('main.ts', 'import type {Props} from "./src/Badge.frame"\nconst props: Props={title:5}')
  const bad = run('check')
  assert.equal(bad.status, 1)
  assert.match(bad.stderr, /TS2322.*not assignable to type 'string'/)
})

test('plain Frame starter checks its App without TypeScript or new outputs', (t) => {
  const { put, path, run } = fixture(t)
  put('App.frame', entry)
  const result = run('check')
  assert.equal(result.status, 0, result.stderr)
  assert.ok(!existsSync(path('App.d.frame.ts')))
  put('App.frame', 'component Broken')
  assert.equal(run('check').status, 1)
})
