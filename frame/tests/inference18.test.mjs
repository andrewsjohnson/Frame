import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { openProject } from '../src/project-node.mjs'
import { createProjectCompiler, projectFileIR } from '../src/project.mjs'
import { emitJS } from '../src/web.mjs'
import { complete } from '../src/editor.mjs'

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'frame 18-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  function put(file, contents) {
    const dest = join(root, file)
    mkdirSync(dirname(dest), { recursive: true })
    writeFileSync(dest, contents)
  }
  const compiler = createProjectCompiler()
  const project = openProject(join(root, 'App.frame'), compiler)
  const check = () => project.compile({ library: true, wasm: false })
  return { root, put, project, compiler, check }
}
test('typed ESM dependency, re-exports, aliases and nested Frame imports survive a real JS build', (t) => {
  const { root, put, project, check } = fixture(t)
  const pkg = 'node_modules/@demo/strings/'
  put(
    pkg + 'package.json',
    JSON.stringify({
      name: '@demo/strings',
      type: 'module',
      exports: { './tools': { types: './api.d.ts', import: './runtime.mjs' } }
    })
  )
  put(pkg + 'api.d.ts', 'export { format as heading } from "./impl.js"')
  put(pkg + 'impl.d.ts', 'export declare function format(text:string, up:boolean):string')
  put(
    pkg + 'runtime.mjs',
    `import {writeFileSync} from 'node:fs'
  writeFileSync('ran','yes')
  export function heading(text,up){return up?text.toUpperCase():text}`
  )
  put(
    'lib/Text.frame',
    'import { heading as shout assume pure } from "@demo/strings/tools"\nexport fn title(text:String) -> String = shout(text, true)'
  )
  put(
    'App.frame',
    'import { title } from "./lib/Text"\nexport fn label(text: String) -> String = title(text)'
  )
  const ir = check()
  const files = emitJS(ir)
  assert.ok(project.paths.has(join(root, pkg + 'impl.d.ts')))
  assert.match(files['imports.mts'], /typeof Dependency0.heading/)
  assert.doesNotMatch(files['index.mjs'], /impl.d.ts|node_modules/)
  const cli = fileURLToPath(new URL('../bin/frame.mjs', import.meta.url))
  const r = spawnSync(process.execPath, [cli, 'build', 'App.frame', '--target', 'js', '-o', 'out'], {
    cwd: root,
    encoding: 'utf8'
  })
  assert.equal(r.status, 0, r.stderr)
  assert.equal(existsSync(join(root, 'ran')), false)
  const run = spawnSync(
    process.execPath,
    ['--input-type=module', '-e', `import {label} from './out/index.mjs'; console.log(label("hello"))`],
    { cwd: root, encoding: 'utf8' }
  )
  assert.equal(run.status, 0, run.stderr)
  assert.equal(run.stdout.trim(), 'HELLO')
  assert.ok(existsSync(join(root, 'ran')))
})
test('same source re-resolves edited declarations, including after errors', (t) => {
  const { put, compiler, project, check } = fixture(t)
  const source =
    'import { label as caption assume pure } from "./Edit.mjs"\ncomponent App(){ view{ Text(caption("yes")) } }'
  put('App.frame', source)
  put('Edit.d.mts', 'export function label(text:string):string')
  const view = projectFileIR(check(), 'App.frame')
  const result = complete(source, source.indexOf('caption(') + 4, { ir: view, explicit: true })
  assert.ok(result.items.some((x) => x.detail === 'caption(text: String) → String'))
  put('Edit.d.mts', 'export function label(text:boolean):string')
  assert.throws(check, { code: 'E0301', file: 'App.frame', at: source.indexOf('"yes"') })
  put('Edit.d.mts', 'export function label(s:string):string')
  check()
  assert.deepEqual(compiler.stats.reused, ['App.frame'])
  assert.equal(project.types.bindings.get('App.frame').get('caption').params[0].name, 's')
})
test('declaration support is conservative, with actionable import diagnostics', (t) => {
  const { put, check } = fixture(t)
  put(
    'Shapes.d.mts',
    `
export function sum(xs:readonly number[]):number
export function flags(xs:ReadonlyArray<boolean>):string[]
export function mutable(xs:string[]):number
export function mixed(x:string|number):boolean
export function maybe(x:string,options?: { upper: boolean }):string
export function rest(...args:string[]):string
export function overloaded(x:string):number
export function overloaded(x:number):number
export function generic<T>(x:T):T
export function io():Promise<string>
export function loose(x:any):string
export interface JustType { value: number }
`
  )
  put(
    'App.frame',
    'import { sum assume pure, flags, maybe, io } from "./Shapes.mjs"\nexport fn total(xs:List<Int>) -> Int = sum(xs)'
  )
  const ir = projectFileIR(check(), 'App.frame')
  assert.equal(ir.functions.find((f) => f.name === 'io').js.async, true)
  assert.equal(ir.functions.find((f) => f.name === 'flags').result, 'List<String>')
  assert.equal(ir.functions.find((f) => f.name === 'maybe').params.length, 1)
  for (const name of [
    'mutable',
    'mixed',
    'rest',
    'overloaded',
    'generic',
    'loose',
    'JustType',
    'absent'
  ]) {
    put('App.frame', 'import { ' + name + ' } from "./Shapes.mjs"\ncomponent App(){view{}}')
    assert.throws(check, { code: name === 'absent' ? 'E1802' : 'E1803', file: 'App.frame', at: 9 })
  }
  put('App.frame', 'import { x } from "./nowhere.mjs"\ncomponent App(){view{}}')
  assert.throws(check, { code: 'E1801' })
})
test('local module inference preserves offsets and runtime range checks', (t) => {
  const { root, put, check } = fixture(t)
  put(
    'App.frame',
    'import { increment assume pure } from "./numbers.mjs"\nexport fn add(n:Int) -> Int = increment(n)'
  )
  put('numbers.d.mts', 'export function increment(n:number):number')
  put('numbers.mjs', 'export const increment = n=>n+1')
  put('index.mjs', emitJS(check())['index.mjs'])
  const r = spawnSync(
    process.execPath,
    ['--input-type=module', '-e', `import {add} from './index.mjs'; console.log(add(2147483647))`],
    { cwd: root, encoding: 'utf8' }
  )
  assert.notEqual(r.status, 0)
  assert.match(r.stderr, /Invalid JavaScript result from increment/)
})
