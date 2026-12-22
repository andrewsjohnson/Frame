import test from 'node:test'
import assert from 'node:assert/strict'
import {
  mkdtempSync,
  mkdirSync,
  rmSync,
  writeFileSync,
  unlinkSync,
  existsSync,
  symlinkSync
} from 'node:fs'
import { join, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { compile, createDebugSession, mount } from '../src/index.mjs'
import { openProject } from '../src/project-node.mjs'
import { emitReact, emitRSC, emitJS } from '../src/web.mjs'
import { auditEffects } from '../tools/effects.mjs'

function project(t) {
  const dir = mkdtempSync(join(tmpdir(), 'frame-effects-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  function put(file, source) {
    mkdirSync(dirname(join(dir, file)), { recursive: true })
    writeFileSync(join(dir, file), source)
  }
  const p = openProject(join(dir, 'App.frame'))
  function check(source) {
    if (source) put('App.frame', source)
    return p.compile({ library: true, wasm: false })
  }
  const run = (...args) => spawnSync(process.execPath, args, { cwd: dir, encoding: 'utf8' })
  return { dir, put, run, check, p }
}
const foreign = 'js fn host(x:Int) -> Int from "./host.mjs"\n'
const body = `component App(){
  state score = 0
  single action sample() !{Foreign,Async,Fail,State}{
    let n = try await host(1)
    edit { score += n }
  }
  view{Text("{score}") Button("Read",onPress:sample)}
}`
test('unknown and declared JS stay out of helpers, callbacks, initializers, arguments, views and edits', () => {
  for (const source of [
    'fn nested(x:Int) -> Int = host(x) component App(){view{Text("{nested(1)}")}}',
    'component App(){let xs = map([1,2],host) view{}}',
    'component App(){let xs = map([1,2], n => host(n)) view{}}',
    'component App(){state x = host(1) view{}}',
    'component App(){let result = 1.host() view{}}',
    'component App(){view{Text("{host(1)}")}}',
    'server component App(){view{Text("{host(1)}")}}',
    'component App(){state x=0 action test(){edit{x=host(x)}} view{}}',
    'component App(){action test(){let h=host} view{}}',
    body.replace('host(1)', 'host(host(1))').replace('Foreign,', 'Foreign,Time,')
  ]) {
    for (const signature of [foreign, foreign.replace(' from', ' !{Time} from')])
      assert.throws(() => compile(signature + source), { code: 'E1901' }, source)
  }
})
test('unknown requires explicit Foreign, single, Async and Fail. Empty sets never imply purity', () => {
  const rejects = (sig, app, code) => assert.throws(() => compile(sig + app), { code })
  rejects(foreign, body.replace('Foreign,', ''), 'E1904')
  rejects(foreign, body.replace(/ !\{[^}]*\}/, ''), 'E1904')
  rejects(foreign, body.replace('Async,', ''), 'E0413')
  rejects(foreign, body.replace('single ', ''), 'E0501')
  rejects(foreign, body.replace('host(1)', 'host("bad")'), 'E0301')
  for (const set of ['', 'Clock', 'Time,Time', 'State'])
    rejects(foreign.replace(' from', ' !{' + set + '} from'), body, 'E1902')
  const named = foreign.replace(' from', ' !{Time,Random} from')
  rejects(named, body, 'E0413')
  const ir = compile(named + body.replace(/ !\{[^}]*\}/, ''))
  assert.deepEqual(ir.components[0].actions[0].effects, ['Time', 'Random', 'Async', 'Fail', 'State'])
  assert.equal(auditEffects(ir, 'App.frame')[0].requiresTrust, true)
  rejects(foreign + 'js fn alias() -> Int assume pure from "./host.mjs"\n', body, 'E1905')
  rejects(foreign.replace(' from', ' pure from'), body, 'E1903')
})
test('single dispatch, validated output, time travel and retry have distinct execution semantics', async () => {
  const ir = compile(foreign + body)
  let calls = 0,
    resolve
  ir.functions[0].implementation = (x) => {
    calls++
    assert.equal(x, 1)
    return new Promise((done) => {
      resolve = done
    })
  }
  const d = createDebugSession({}, ir)
  const m = d.session.m
  const pending = m.dispatch('sample')
  assert.equal(m.getSnapshot().status.sample.pending, true)
  assert.equal(await m.dispatch('sample'), false)
  assert.throws(() => d.seek(0), /pending/)
  resolve(42)
  assert.equal(await pending, true)
  assert.equal(m.getSnapshot().state.score, 42)
  assert.equal(d.seek(0).m.getSnapshot().state.score, 0)
  assert.equal(d.seek(1).m.getSnapshot().state.score, 42)
  assert.equal(calls, 1)
  const next = d.session.m
  const retry = next.dispatch('sample')
  resolve(1.5)
  assert.equal(await retry, false)
  assert.match(next.getSnapshot().status.sample.error, /Invalid JavaScript result/)
  assert.equal(next.getSnapshot().state.score, 42)
  assert.equal(calls, 2)
  d.dispose()
})
test('a rejected module, invalid discarded result or disposal does not run the later edit', async () => {
  const ir = compile(foreign + body.replace('let n = try', 'try').replace('+= n', '+= 1'))
  const m = mount(ir)
  ir.functions[0].load = async () => {
    throw Error('unavailable')
  }
  assert.equal(await m.dispatch('sample'), false)
  assert.equal(m.getSnapshot().status.sample.error, 'unavailable')
  ir.functions[0].load = async () => ({ host: () => false })
  assert.equal(await m.dispatch('sample'), false)
  assert.equal(m.getSnapshot().state.score, 0)
  let calls = 0
  ir.functions[0].load = async () => ({ host: () => ++calls })
  const pending = m.dispatch('sample')
  m.dispose()
  assert.equal(await pending, false)
  assert.equal(calls, 0)
})
test('typed Promise aliases load only on dispatch in emitted modules. RSC keeps the action dependency', (t) => {
  const { put, dir, check, run } = project(t)
  put('host.d.mts', 'export function sample(x:number):Promise<number>')
  put(
    'host.mjs',
    `import {appendFileSync} from 'node:fs'
    appendFileSync('events','load ')
    export async function sample(x){appendFileSync('events','call '); return x+3}`
  )
  const sig = 'import { sample as host } from "./host.mjs"\n'
  assert.throws(() => check(sig.replace('host }', 'host assume pure }') + body), { code: 'E1902' })
  const ir = check(sig + body)
  assert.equal(ir.functions[0].js.async, true)
  assert.equal(existsSync(join(dir, 'events')), false)
  put('node_modules/react/package.json', '{"type":"module","exports":"./index.js"}')
  put('node_modules/react/index.js', 'export const createElement = ()=>null')
  put('out.mjs', emitReact(ir) + '\nexport const app = mount(program)\n')
  const result = run(
    '--input-type=module',
    '-e',
    `
    import {app} from './out.mjs'
    import {existsSync,readFileSync} from 'node:fs'
    console.log(existsSync('events'),app.getSnapshot().state.score)
    await app.dispatch('sample')
    console.log(readFileSync('events','utf8').trim(),app.getSnapshot().state.score)
  `
  )
  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stdout.trim(), 'false 0\nload call 4')
  const split = check(
    sig +
      body.replace('component App', 'client component App') +
      '\nserver component Page(){view{ App() }}'
  )
  const rsc = emitRSC(split)
  assert.match(rsc['Frame.client.mjs'], /\.load = .*host\.mjs/)
  assert.doesNotMatch(rsc['Frame.server.mjs'], /from "\.\/host\.mjs"/)
})
test('checked adapter uses only its validated expression, even if the module changes or disappears', (t) => {
  const { check, put, p, run, dir } = project(t)
  put(
    'lib/Helper.frame',
    'js fn label(x:Int) -> String pure from "./host.mjs"\nexport fn display(x:Int) -> String = label(x)'
  )
  put('lib/host.mjs', 'export function label(n){ return n < 1 ? "zero" : "No. " + (n*2) }')
  const ir = check(
    'import { display } from "./lib/Helper"\nexport fn name(x:Int) -> String = display(x)'
  )
  assert.ok(p.paths.has(join(dir, 'lib/host.mjs')))
  const rows = auditEffects(ir, 'App.frame')
  assert.equal(rows[0].evidence, 'checked')
  assert.ok(rows[0].paths.some((path) => path.join('/') === 'App.frame#name/display/label'))
  put('out.mjs', emitJS(ir)['index.mjs'])
  put('lib/host.mjs', 'throw Error("changed")')
  assert.throws(() => check(), { code: 'E1903', file: 'lib/Helper.frame' })
  unlinkSync(join(dir, 'lib/host.mjs'))
  const result = run(
    '--input-type=module',
    '-e',
    `import {name} from './out.mjs';console.log(name(0),name(2))`
  )
  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stdout.trim(), 'zero No. 4')
})
test('a pure claim fails closed on startup, calls, hidden reads, assignments, defaults, symlinks or missing implementations', (t) => {
  const { check, put, dir } = project(t)
  const source = foreign.replace(' from', ' pure from') + 'export fn read(x:Int) -> Int=host(x)'
  assert.throws(() => check(source), { code: 'E1903' })
  for (const code of [
    'console.log(x); export function host(x){return x}',
    'import "./effect.mjs"; export function host(x){return x}',
    'export async function host(x){return x}',
    'export function host(x=1){return x}',
    'export function host(x){return Math.random()}',
    'export function host(x){return x.value}',
    'export function host(x){return x++}',
    'export function host(x){return x ? x : Date.now()}',
    'export function host(x){return x + globalThis.counter}',
    'export function host(x){return eval(x)}'
  ]) {
    put('host.mjs', code)
    assert.throws(() => check(), { code: 'E1903' }, code)
  }
  unlinkSync(join(dir, 'host.mjs'))
  put('other.mjs', 'export function host(x){return x}')
  symlinkSync(join(dir, 'other.mjs'), join(dir, 'host.mjs'))
  assert.throws(() => check(), { code: 'E1903' })
})
test('CLI lists assumptions through callers. Strict accepts opaque action use and checked code', () => {
  const cli = fileURLToPath(new URL('../bin/frame.mjs', import.meta.url))
  function audit(file) {
    return spawnSync(
      process.execPath,
      [cli, 'effects', 'examples/interop/' + file + '.frame', '--strict', '--json'],
      { encoding: 'utf8' }
    )
  }
  const clock = audit('Clock')
  assert.equal(clock.status, 0, clock.stderr)
  const [now, label] = JSON.parse(clock.stdout)
  assert.equal(now.evidence, 'unknown')
  assert.deepEqual(now.paths, [['Clock.frame#Clock.sample', 'now']])
  assert.equal(label.loading, 'embedded')
  const result = audit('Inferred')
  assert.equal(result.status, 1)
  assert.match(result.stderr, /Unverified/)
  assert.deepEqual(JSON.parse(result.stdout)[0].paths[0], [
    'Inferred.frame#Greeting',
    'greeting',
    'title'
  ])
})

test('a checked adapter change invalidates a cached Frame test without a Frame source edit', (t) => {
  const { dir, put } = project(t)
  put(
    'src/App.frame',
    foreign.replace(' from', ' pure from') + 'component App(){ view { Text("{host(1)}") } }'
  )
  put('src/host.mjs', 'export function host(x){return x+1}')
  put(
    'tests/Value.test.frame',
    'import "../src/App.frame"\ntest "checked" { mount App() expect Text("2") }'
  )
  const cli = fileURLToPath(new URL('../bin/frame.mjs', import.meta.url))
  const env = { ...process.env }
  delete env.NODE_TEST_CONTEXT
  delete env.NODE_OPTIONS
  const run = () =>
    spawnSync(process.execPath, [cli, 'test', '--changed', '--explain'], {
      cwd: dir,
      encoding: 'utf8',
      env
    })
  const result = run()
  assert.equal(result.status, 0, result.stderr + result.stdout)
  assert.match(run().stdout, /0 ran · 1 reused/)
  put('src/host.mjs', 'export function host(x){return x+2}')
  const changed = run()
  assert.equal(changed.status, 1)
  assert.match(changed.stdout, /changed src\/host.mjs/)
})

test('a typed import contract follows its local alias and remains an unverified upper bound', (t) => {
  const { put, check } = project(t)
  put('host.d.mts', 'export function clock(n:number):number')
  const sig = 'import { clock as host !{Time, Log} } from "./host.mjs"\n'
  const app = body.replace('Foreign,', 'Time,Log,')
  const ir = check(sig + app)
  assert.deepEqual(ir.components[0].actions[0].effects, ['Time', 'Log', 'Async', 'Fail', 'State'])
  const [row] = auditEffects(ir, 'App.frame')
  assert.equal(row.name, 'host')
  assert.equal(row.exportName, 'clock')
  assert.equal(row.evidence, 'declared')
  assert.equal(row.requiresTrust, true)
  assert.throws(() => check(sig + app.replace('Log,', '')), { code: 'E0413' })
  assert.throws(() => check(sig.replace('Time, Log', '') + app), { code: 'E1902' })
  assert.throws(() => check('import { clock assume pure } from "./Clock.frame"\n' + body), {
    code: 'E1902'
  })
})
