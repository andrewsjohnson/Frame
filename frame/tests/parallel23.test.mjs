import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  compile,
  compileProject,
  complete,
  createDebugSession,
  mount,
  splitProgram
} from '../src/index.mjs'
import { emitHTML, emitReact } from '../src/web.mjs'
import { auditEffects } from '../tools/effects.mjs'
import { emitC } from '../src/native.mjs'

const source = readFileSync('examples/Departures.frame', 'utf8')
const ir = compile(source)
const tick = () => new Promise((resolve) => setImmediate(resolve))
const route = 'North Bay'
const idle = { pending: false, error: null }
const pending = { pending: true, error: null }
const initial = { destination: 'Choose a route', time: '—', gate: 0, open: 0 }
const final = { destination: route, time: '10:45', gate: 4, open: 28 }
function host(program = ir) {
  const calls = []
  const sources = Object.fromEntries(
    program.sources.map((d) => [
      d.name,
      (args, ctx) => new Promise((resolve, reject) => calls.push({ args, ctx, resolve, reject }))
    ])
  )
  return { calls, sources }
}
const code = (steps, prefix = '', kind = 'latest') =>
  'source get(x:Int)->Int ' +
  prefix +
  ' component A(){state n=0 ' +
  kind +
  ' action run(){' +
  steps +
  '} view{}}'
const group = 'parallel {let a=try await get(n) let b=try await get(n+1)}'
test('an explicit parallel group has typed results and all three reads appear in the audit', () => {
  const inferred = compile(source.replace('!{Read, Async, Fail, State}', ''))
  assert.equal(inferred.version, 14)
  const action = inferred.components[0].actions[0]
  assert.deepEqual(action.effects, ['Read', 'Async', 'Fail', 'State'])
  assert.deepEqual(
    action.steps[0].reads.map((r) => [r.name, r.type]),
    [
      ['next', 'String'],
      ['pier', 'Int'],
      ['seats', 'Int']
    ]
  )
  const audit = auditEffects(inferred, 'Departures.frame')
  assert.deepEqual(
    audit.map((row) => row.paths[0]),
    ['departure', 'pier', 'seats'].map((n) => ['Departures.frame#Departures.load', 'ferry.' + n])
  )
  for (const target of [emitHTML(ir), emitReact(ir)]) assert.match(target, /"parallel"/)
  assert.equal(compile(code('try await get(1)')).version, 13)
  assert.throws(() => emitC(compile(code(group))), /Async I\/O/)
})
test('arguments cannot read sibling values, skip the await, write or change state after suspension', () => {
  for (const [src, error] of [
    [code(group, '', 'single'), 'E2301'],
    [code('parallel {}'), 'E2302'],
    [code('parallel {edit{n=1}}'), 'E2302'],
    [code('parallel {let a=get(n)}'), 'E2302'],
    [code('parallel {parallel {try await get(n)}}'), 'E2302'],
    [code('parallel {let a=try await store.write(n)}'), 'E2201'],
    [code('parallel {try await save(n)}', 'server action save(n:Int)->Int'), 'E2201'],
    [code('parallel {try await read(n)}', 'js fn read(n:Int)->Int from "host"'), 'E2201'],
    [code(group.replace('get(n+1)', 'get(a)')), 'E2303'],
    [code(group.replace('get(n)', 'get(b)')), 'E2303'],
    [code(group.replace('get(n)', 'get(a)')), 'E2303'],
    [code(group.replace('let b', 'let a')), 'E0201'],
    [code(group + ' let result=n'), 'E0521'],
    [code('let x=try await get(1) ' + group), 'E0521'],
    [code(group + ' edit{n="bad"}'), 'E0301'],
    [source.replace('Read, ', ''), 'E0413'],
    [source.replace('source ferry.pier', 'server source ferry.pier'), 'E1122']
  ])
    assert.throws(() => compile(src), { code: error }, src)
  assert.doesNotThrow(() => compile('component X(){state parallel=0 view{}}'))
})
test('all start before yielding, and out-of-order results produce one complete state change', async () => {
  const { calls, sources } = host()
  const m = mount(ir, { sources })
  const seen = []
  m.subscribe(() => seen.push([m.getSnapshot().state, m.getSnapshot().status.load]))
  const p = m.dispatch('load', route)
  assert.equal(calls.length, 3)
  assert.equal(new Set(calls.map((c) => c.ctx.signal)).size, 1)
  assert.equal(new Set(calls.map((c) => c.ctx.id)).size, 3)
  assert.ok(calls.every((c) => c.args.route === route && c.ctx.action === 'load'))
  calls[2].resolve(28)
  calls[0].resolve('10:45')
  await tick()
  assert.deepEqual(seen, [[initial, pending]])
  calls[1].resolve(4)
  assert.equal(await p, true)
  assert.deepEqual(seen, [
    [initial, pending],
    [final, idle]
  ])
  m.dispose()
})
test('sequential reads and multiple parallel groups can feed one another', async () => {
  const program = compile(
    code(
      'let x=try await get(7) parallel {let a=try await get(x) let b=try await get(x+1)} parallel {let c=try await get(a+b) try await get(a)} let d=try await get(c) edit{n=d}'
    )
  )
  const { calls, sources } = host(program)
  const m = mount(program, { sources })
  const p = m.dispatch('run')
  const args = () => calls.map((c) => c.args.x)
  assert.deepEqual(args(), [7])
  calls[0].resolve(2)
  await tick()
  assert.deepEqual(args(), [7, 2, 3])
  calls[2].resolve(5)
  await tick()
  assert.equal(calls.length, 3)
  calls[1].resolve(1)
  await tick()
  assert.deepEqual(args(), [7, 2, 3, 6, 1])
  calls[3].resolve(9)
  calls[4].resolve(3)
  await tick()
  assert.deepEqual(args(), [7, 2, 3, 6, 1, 9])
  assert.equal(new Set(calls.map((c) => c.ctx.signal)).size, 1)
  calls[5].resolve(11)
  assert.equal(await p, true)
  assert.equal(m.getSnapshot().state.n, 11)
  m.dispose()
})
test('a rejection or malformed payload aborts unresponsive siblings and keeps prior state', async () => {
  for (const failure of ['rejection', 'invalid', 'throw']) {
    const { calls, sources } = host()
    if (failure === 'throw')
      sources['ferry.pier'] = () => {
        throw Error('Offline')
      }
    const m = mount(ir, { sources })
    const p = m.dispatch('load', route)
    if (failure === 'rejection') calls[1].reject(Error('Offline'))
    if (failure === 'invalid') calls[1].resolve('4')
    assert.equal(await p, false)
    assert.ok(calls.every((c) => c.ctx.signal.aborted))
    const snapshot = m.getSnapshot()
    assert.deepEqual(snapshot.state, initial)
    assert.equal(snapshot.status.load.pending, false)
    assert.match(snapshot.status.load.error, failure === 'invalid' ? /Int/ : /Offline/)
    calls[0].reject(Error('late error'))
    calls.at(-1).resolve(28)
    await tick()
    assert.equal(m.getSnapshot(), snapshot)
    m.dispose()
  }
})
test('a missing provider is caught before starting any siblings', async () => {
  const { sources, calls } = host()
  delete sources['ferry.seats']
  const m = mount(ir, { sources })
  assert.equal(await m.dispatch('load', route), false)
  assert.equal(calls.length, 0)
  assert.match(m.getSnapshot().status.load.error, /ferry.seats/)
  m.dispose()
})
test('stale results cannot cancel a replacement or update another instance', async () => {
  const { sources, calls } = host()
  const one = mount(ir, { sources }),
    two = mount(ir, { sources })
  const a = one.dispatch('load', route)
  const b = two.dispatch('load', route)
  const c = one.dispatch('load', 'East Point')
  assert.equal(await a, false)
  calls[1].reject(Error('late failure'))
  await tick()
  assert.deepEqual(
    calls.map((c) => c.ctx.signal.aborted),
    [true, true, true, false, false, false, false, false, false]
  )
  assert.deepEqual(one.getSnapshot().status.load, pending)
  one.cancel('load')
  assert.equal(await c, false)
  assert.ok(calls.slice(6).every((c) => c.ctx.signal.aborted))
  assert.deepEqual(one.getSnapshot().status.load, idle)
  two.dispose()
  assert.equal(await b, false)
  assert.ok(calls.every((c) => c.ctx.signal.aborted))
  one.dispose()
})
test('a synchronous restart inside an adapter suppresses the remaining launches', async () => {
  const { sources, calls } = host()
  let newer
  const find = sources['ferry.departure']
  sources['ferry.departure'] = (args, ctx) => {
    const read = find(args, ctx)
    if (args.route === 'first') newer = m.dispatch('load', 'second')
    return read
  }
  const m = mount(ir, { sources })
  const first = m.dispatch('load', 'first')
  assert.equal(await first, false)
  assert.deepEqual(
    calls.map((c) => c.args.route),
    ['first', 'second', 'second', 'second']
  )
  assert.ok(calls[0].ctx.signal.aborted)
  m.dispose()
  assert.equal(await newer, false)
})
test('a restart from a sibling abort handler owns the pending and error state', async () => {
  const { sources, calls } = host()
  const m = mount(ir, { sources })
  const old = m.dispatch('load', 'old')
  let newer
  calls[0].ctx.signal.addEventListener(
    'abort',
    () => {
      newer = m.dispatch('load', 'new')
    },
    { once: true }
  )
  calls[1].reject(Error('old failure'))
  assert.equal(await old, false)
  assert.deepEqual(m.getSnapshot().status.load, pending)
  assert.equal(calls.length, 6)
  calls[3].resolve('10:45')
  calls[4].resolve(4)
  calls[5].resolve(28)
  assert.equal(await newer, true)
  assert.deepEqual(m.getSnapshot().state, { ...final, destination: 'new' })
  m.dispose()
})
test('a completed group adds one history step and replay retires pending siblings without reissuing reads', async () => {
  const { calls, sources } = host()
  const d = createDebugSession({}, ir, { sources })
  const p = d.session.m.dispatch('load', route)
  calls[2].resolve(28)
  calls[0].resolve('10:45')
  calls[1].resolve(4)
  await p
  assert.equal(d.history.size, 2)
  const q = d.session.m.dispatch('load', 'second')
  d.seek(0)
  assert.equal(await q, false)
  assert.ok(calls.slice(3).every((c) => c.ctx.signal.aborted))
  d.seek(1)
  assert.deepEqual(d.session.m.getSnapshot().state, final)
  assert.equal(calls.length, 6)
  d.dispose()
})
test('linked model reads and returned records survive the client split', async () => {
  const files = {
    'Api.frame':
      'export record Card {name:String} export source label(id:Int)->Card export source cost(id:Int)->Int',
    'App.frame':
      'import {label as title,cost} from "./Api" model Price(){state result="" latest action open(){parallel {let item=try await title(2) let amount=try await cost(2)} edit {result="{item.name} {amount}"}}} client component UI(){own price=Price() view{Text(price.result)}} server component Page(){view{UI()}}'
  }
  const { client, server } = splitProgram(compileProject(files, 'App.frame'))
  assert.equal(client.sources.length, 2)
  assert.equal(server.sources.length, 0)
  const { calls, sources } = host(client)
  const m = mount(client, { sources })
  const p = m.dispatch('price$open')
  calls[1].resolve(12)
  calls[0].resolve({ name: 'Dinner' })
  assert.equal(await p, true)
  assert.equal(m.getSnapshot().state.price$result, 'Dinner 12')
  m.dispose()
})
test('completion offers typed names after a join and hides unfinished siblings', () => {
  function items(part) {
    const pos = source.indexOf(part) + part.length
    return complete(source, pos, { ir, explicit: true }).items
  }
  assert.ok(items('paral').some((x) => x.name === 'parallel'))
  assert.deepEqual(
    items('parallel {\n            ').map((x) => x.name),
    ['let', 'try']
  )
  assert.ok(!items('ferry.pier(').some((x) => x.name === 'next'))
  assert.ok(!items('let seats = ').some((x) => x.name === 'perform'))
  assert.ok(items('open = se').some((x) => x.name === 'seats' && x.detail.includes('Int')))
})
