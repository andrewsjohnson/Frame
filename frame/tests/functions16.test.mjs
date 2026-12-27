import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { spawnSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { compileProject } from '../src/project.mjs'
import { emitJS } from '../src/web.mjs'

function build(source, files = {}) {
  return emitJS(
    compileProject({ ...files, 'Lib.frame': source }, 'Lib.frame', { library: true, wasm: false })
  )
}
const load = (files) =>
  import('data:text/javascript;base64,' + Buffer.from(files['index.mjs']).toString('base64'))
test('standalone CLI emits paired files, validates data and protects siblings', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'frame16-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const run = (...args) =>
    spawnSync(process.execPath, [fileURLToPath(new URL('../bin/frame.mjs', import.meta.url)), ...args], {
      encoding: 'utf8'
    })
  const path = 'examples/functions/Pricing.frame'
  const args = ['build', path, '--target', 'js', '-o', dir]
  assert.equal(run('check', path).status, 0)
  const r = run(...args)
  assert.equal(r.status, 0, r.stderr)
  const js = join(dir, 'index.mjs')
  const lib = await import(pathToFileURL(js))
  assert.deepEqual(Object.keys(lib), ['label', 'subtotal'])
  const cart = [{ price: 50, quantity: 3 }]
  assert.equal(lib.label('Cart', cart), 'Cart: 150 cents')
  assert.equal(lib.subtotal([]), 0)
  assert.throws(() => lib.label('Cart'), /2 arguments/)
  for (const price of ['5', 1.5, Infinity, 2147483648])
    assert.throws(() => lib.subtotal([{ price, quantity: 1 }]), /subtotal.items/)
  assert.equal(lib.subtotal([...cart, ...Array(2048).fill(cart[0])]), 150 * 2049)
  assert.throws(() => lib.subtotal([...cart, ...Array(50000).fill(cart[0])]), /subtotal.items/)
  const dts = readFileSync(join(dir, 'index.d.mts'), 'utf8')
  assert.match(dts, /ReadonlyArray<FrameItem>/)
  assert.doesNotMatch(dts, /React/)
  writeFileSync(js, 'local')
  assert.notEqual(run(...args).status, 0)
  assert.equal(readFileSync(js, 'utf8'), 'local')
  assert.equal(run(...args, '--force').status, 0)
})
test('imports, generic helpers, tagged data and mixed UI entry', async () => {
  const files = build(
    `import { twice } from "./Math"
 export type Choice = Empty | Value(Int)
 fn identity<T>(v:T) -> T = v
 export fn choice(x:Int) -> Choice = Value(identity(twice(x)))
 export fn echo(x:Choice) -> Choice = x
 server fn hidden() -> String = "unused-private-literal"
 component Demo(){view{Text("unused-view-literal")}}`,
    { 'Math.frame': 'export fn twice(n:Int) -> Int = n * 2' }
  )
  assert.doesNotMatch(files['index.mjs'], /unused-private-literal|unused-view-literal/)
  const lib = await load(files)
  assert.deepEqual(lib.choice(5), { tag: 'Value', values: [10] })
  assert.deepEqual(lib.echo(lib.choice(4)), { tag: 'Value', values: [8] })
  assert.throws(() => lib.echo({ tag: 'Bad', values: [] }))
  assert.match(files['index.d.mts'], /readonly tag: "Value"/)
})
test('reject server reachability, hidden functions and unsafe signatures', () => {
  assert.throws(() => build('export server fn only() -> Int = 1'), /server function/i)
  assert.throws(
    () => build('server fn hidden() -> Int = 1\nexport fn leak() -> Int = hidden()'),
    /server function/i
  )
  assert.throws(() => build('export fn id<T>(x:T) -> T = x'), /concrete data/)
  assert.throws(() => build('export fn apply(f:(Int) -> Int) -> Int = f(1)'), /concrete data/)
  assert.throws(() => build('export fn then() -> Int = 0'), /Rename then/)
  assert.throws(
    () => build('fn privateFunc() -> Int = 1\ncomponent Demo(){view{Text("ok")}}'),
    /export fn/
  )
})
