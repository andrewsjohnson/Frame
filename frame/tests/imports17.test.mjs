import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL, fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { compile } from '../src/check.mjs'
import { emitHTML, emitReact, emitRSC } from '../src/web.mjs'
import { emitC } from '../src/native.mjs'
function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'frame imports #'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const put = (path, source) => writeFileSync(join(dir, path), source)
  const cli = fileURLToPath(new URL('../bin/frame.mjs', import.meta.url))
  function run(...args) {
    const r = spawnSync(process.execPath, [cli, ...args], { cwd: dir, encoding: 'utf8' })
    if (r.status !== 0) throw Error(r.stderr)
  }
  return { dir, put, run, load: () => import(pathToFileURL(join(dir, 'dist/index.mjs'))) }
}
test('relative imports follow the declaring Frame module and only run at module load', async (t) => {
  const { dir, put, run, load } = fixture(t)
  mkdirSync(join(dir, 'nested'))
  put('nested/Text.frame', readFileSync('examples/interop/Labels.frame', 'utf8'))
  put('nested/text.mjs', readFileSync('examples/interop/text.mjs', 'utf8'))
  put(
    'App.frame',
    'import { greeting } from "./nested/Text"\nexport fn welcome(name:String) -> String = greeting(name)'
  )
  run('build', 'App.frame', '--target', 'js', '-o', 'dist')
  assert.match(
    readFileSync(join(dir, 'dist/imports.mts'), 'utf8'),
    /import type .*nested.text.mjs[\s\S]*typeof Dependency0.titleCase/
  )
  assert.equal((await load()).welcome('   aLEX smith '), 'Hello, Alex Smith!')
})
test('package function checks inputs, results, promises and private reachability', async (t) => {
  const { dir, put, run, load } = fixture(t)
  mkdirSync(join(dir, 'node_modules', 'money'), { recursive: true })
  put('node_modules/money/package.json', '{"type":"module","exports":"./money.mjs"}')
  put(
    'node_modules/money/money.mjs',
    `export function price(row){
 if (!Object.isFrozen(row)) throw Error('unfrozen input')
 return row.n===0 ? Promise.reject(Error('async')) : row.n===1 ? 1.5 : row.n*2
 }`
  )
  put(
    'App.frame',
    `record PriceRow { n:Int }
 js fn price(row: PriceRow) -> Int assume pure from "money"
 js fn never() -> Int from "missing-package"
 export fn total(n:Int) -> Int = price(PriceRow(n))`
  )
  run('build', 'App.frame', '--target', 'js', '-o', 'dist')
  const lib = await load()
  assert.equal(lib.total(4), 8)
  assert.throws(() => lib.total(1), /Invalid JavaScript result from price/)
  assert.throws(() => lib.total(0), /promise/)
  assert.equal(lib.total(5), 10)
})
test('contracts, targets, and RSC placement', () => {
  const src = 'js fn round(n:Int) -> Int assume pure from "math-tools"\n'
  const view = 'component App(){ view{ Text("{round(2)}") } }'
  const ir = compile(src + view)
  assert.match(emitReact(ir), /import \{ round as frameImport0 \}/)
  assert.throws(() => emitHTML(ir), /ES module target/)
  assert.throws(() => emitC(ir), /JavaScript import/)
  assert.throws(() => compile(src + view.replace('round(2)', 'round(true)')), /Int/)
  for (const path of ['../file.js', 'https://example.org/file.js', './a/../b.js', 'node:fs'])
    assert.throws(() => compile(src.replace('math-tools', path) + view), /npm package/)
  const pair = emitRSC(compile(src + 'server component Page(){ view{ Text("{round(2)}") } }'))
  assert.match(pair['Frame.server.mjs'], /from "math-tools"/)
  assert.doesNotMatch(pair['Frame.client.mjs'], /math-tools/)
})
test('an output cannot overwrite its JavaScript input', (t) => {
  const { put, run } = fixture(t)
  put('App.frame', 'js fn value() -> Int assume pure from "./index.mjs"\nexport fn read() -> Int = value()')
  put('index.mjs', 'export function value(){return 1}')
  assert.throws(
    () => run('build', 'App.frame', '--target', 'js', '-o', '.', '--force'),
    /different from input/
  )
})
