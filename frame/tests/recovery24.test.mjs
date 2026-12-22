import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  checkTests,
  compile,
  compileProject,
  complete,
  completeTests,
  createDebugSession,
  mount,
  splitProgram
} from '../src/index.mjs'
import { emitHTML, emitReact } from '../src/web.mjs'
import { auditEffects } from '../tools/effects.mjs'
const source = readFileSync('examples/Arrivals.frame', 'utf8')
const ir = compile(source)
const tick = () => new Promise((resolve) => setImmediate(resolve))
const offline = { tag: 'Offline', values: [] }
const pending = { pending: true, error: null }
const options = (fn) => ({ sources: { 'transit.arrival': fn } })
function clock() {
  const q = new Map()
  return {
    q,
    setTimeout(fn, ms) {
      const id = Symbol()
      q.set(id, { fn, ms })
      return id
    },
    clearTimeout(id) {
      q.delete(id)
    },
    async fire(ms) {
      assert.equal(q.size, 1)
      const [id, t] = q.entries().next().value
      assert.equal(t.ms, ms)
      q.delete(id)
      t.fn()
      await tick()
    }
  }
}
test('typed reads preserve Read, Async, Fail and State across React, the HTML target and the audit', () => {
  assert.equal(ir.version, 15)
  assert.deepEqual(ir.components[0].actions[0].effects, ['Read', 'Async', 'Fail', 'State'])
  assert.deepEqual(
    auditEffects(ir, 'Arrivals.frame').map((r) => r.paths[0]),
    [['Arrivals.frame#Arrivals.refresh', 'transit.arrival']]
  )
  for (const s of [emitHTML(ir), emitReact(ir)]) assert.match(s, /"failureType":"ArrivalError"/)
  assert.equal(
    compile('source get()->Int component A(){latest action load(){try await get()} view{}}').version,
    13
  )
})
test('the compiler checks coverage, payloads, return types, suspension and finite waits', () => {
  for (const [before, after, code] of [
    ['throws ArrivalError', 'throws String', 'E2401'],
    ['throws ArrivalError', '', 'E2402'],
    [/recover \{[^}]*Delayed[^\n]*\n[^\n]*\n *\}/, '', 'E2403'],
    [/Delayed\(minutes\) => .*\n/, '', 'E0604'],
    ['Delayed(minutes)', 'Delayed', 'E0603'],
    ['Closed(reason)', 'Unknown(reason)', 'E0603'],
    ['Delayed(minutes)', 'Offline => "stop" Delayed(minutes)', 'E0603'],
    ['"Delayed by {minutes} minutes"', 'minutes', 'E0301'],
    ['"Delayed by {minutes} minutes"', 'board', 'E0521'],
    ['fail "Line closed. {reason}"', 'fail 12', 'E0301'],
    ['2 after 500ms', '0 after 1ms', 'E2404'],
    ['2 after 500ms', '1 after 0s', 'E2404'],
    ['2 after 500ms', '1 after 2147484s', 'E2404']
  ]) {
    const s = source.replace(before, after)
    assert.notEqual(s, source)
    assert.throws(() => compile(s), { code }, String(before) + ' -> ' + after)
  }
})
test('a retry keeps the input and signal, receives a fresh id, and can supply a fallback', async () => {
  const resourceClock = clock(),
    calls = []
  const m = mount(ir, {
    resourceClock,
    ...options(async (args, c) => {
      calls.push([args, c])
      return c.fail(c.attempt === 1 ? offline : { tag: 'Delayed', values: [7] })
    })
  })
  const p = m.dispatch('refresh')
  await tick()
  assert.deepEqual(m.getSnapshot().status.refresh, pending)
  await resourceClock.fire(500)
  assert.equal(await p, true)
  assert.deepEqual(
    calls.map(([, c]) => c.attempt),
    [1, 2]
  )
  assert.equal(calls[0][0], calls[1][0])
  assert.ok(Object.isFrozen(calls[0][0]))
  assert.equal(calls[0][1].signal, calls[1][1].signal)
  assert.notEqual(calls[0][1].id, calls[1][1].id)
  assert.equal(m.getSnapshot().state.board, 'Delayed by 7 minutes')
  m.dispose()
})
test('alternating failures spend a separate finite budget for each case', async () => {
  const program = compile(
    'type Problem=Again|Busy source get()->String throws Problem component A(){state msg="" latest action go(){let x=try await get() recover {Again=>retry 1 after 1s else "stopped" Busy=>retry 1 after 10ms else "done"} edit{msg=x}} view{}}'
  )
  const resourceClock = clock()
  const m = mount(program, {
    resourceClock,
    sources: {
      get(_, c) {
        return c.fail({ tag: c.attempt % 2 ? 'Again' : 'Busy', values: [] })
      }
    }
  })
  const p = m.dispatch('go')
  await tick()
  await resourceClock.fire(1000)
  await resourceClock.fire(10)
  assert.equal(resourceClock.q.size, 0)
  assert.equal(await p, true)
  assert.equal(m.getSnapshot().state.msg, 'stopped')
  m.dispose()
})
test('unexpected host exceptions and invalid values fail once and stay outside recovery', async () => {
  for (const [fn, expected] of [
    [
      () => {
        throw Error('internal detail')
      },
      'Request failed'
    ],
    [
      async () => {
        throw offline
      },
      'Request failed'
    ],
    [(_, c) => c.fail({ tag: 'Delayed', values: ['7'] }), 'Invalid failure from transit.arrival'],
    [(_, c) => c.fail({ tag: 'NoSuchCase', values: [] }), 'Invalid failure from transit.arrival'],
    [() => 42, 'Invalid response from transit.arrival']
  ]) {
    const resourceClock = clock()
    const m = mount(ir, { resourceClock, ...options(fn) })
    assert.equal(await m.dispatch('refresh'), false)
    assert.equal(resourceClock.q.size, 0)
    assert.deepEqual(m.getSnapshot().status.refresh, { pending: false, error: expected })
    assert.equal(m.getSnapshot().state.board, 'No update yet')
    m.dispose()
  }
})
test('a previous attempt cannot report a failure for a replacement', async () => {
  let stale
  const m = mount(
    ir,
    options((_, c) => {
      if (!stale) {
        stale = c
        return 'Now'
      }
      return stale.fail({ tag: 'Closed', values: ['old'] })
    })
  )
  await m.dispatch('refresh')
  assert.equal(await m.dispatch('refresh'), false)
  assert.equal(m.getSnapshot().status.refresh.error, 'Request failed')
  assert.equal(m.getSnapshot().state.board, 'Now')
  m.dispose()
})
for (const op of ['cancel', 'dispose', 'supersede', 'seek']) {
  test(op + ' retires the waiting attempt and removes its timer', async () => {
    const resourceClock = clock(),
      calls = []
    let prime = op === 'seek'
    const d = createDebugSession({}, ir, {
      resourceClock,
      ...options((_, c) => {
        if (prime) return 'Start'
        calls.push(c)
        return calls.length === 1 ? c.fail(offline) : 'Now'
      })
    })
    const m = d.session.m
    if (prime) {
      await m.dispatch('refresh')
      prime = false
    }
    const p = m.dispatch('refresh')
    await tick()
    assert.equal(resourceClock.q.size, 1)
    if (op === 'seek') d.seek(0)
    else if (op === 'dispose') d.dispose()
    else if (op === 'cancel') m.cancel('refresh')
    else {
      assert.equal(await m.dispatch('refresh'), true)
      assert.equal(m.getSnapshot().state.board, 'Now')
      d.seek(0)
      d.seek(1)
      assert.equal(d.session.m.getSnapshot().state.board, 'Now')
    }
    assert.equal(await p, false)
    assert.equal(resourceClock.q.size, 0)
    assert.ok(calls[0].signal.aborted)
    assert.equal(calls.length, op === 'supersede' ? 2 : 1)
    if (op !== 'dispose') d.dispose()
  })
}
const pair = compile(
  'type Problem=Lost source a()->Int throws Problem source b()->Int component A(){state n=0 latest action go(){parallel {let x=try await a() recover {Lost=>retry 1 after 10ms else 0} let y=try await b()} edit{n=x+y}} view{}}'
)
test('a parallel retry does not restart a successful peer', async () => {
  let n = 0
  const resourceClock = clock()
  const m = mount(pair, {
    resourceClock,
    sources: { a: (_, c) => (c.attempt === 1 ? c.fail({ tag: 'Lost', values: [] }) : 6), b: () => ++n }
  })
  const p = m.dispatch('go')
  await tick()
  assert.equal(m.getSnapshot().state.n, 0)
  await resourceClock.fire(10)
  assert.equal(await p, true)
  assert.equal(n, 1)
  assert.equal(m.getSnapshot().state.n, 7)
  m.dispose()
})
test('a terminal failure in a parallel group clears a waiting peer', async () => {
  let stop
  const resourceClock = clock()
  const m = mount(pair, {
    resourceClock,
    sources: {
      a: (_, c) => c.fail({ tag: 'Lost', values: [] }),
      b: () =>
        new Promise((_, reject) => {
          stop = reject
        })
    }
  })
  const p = m.dispatch('go')
  await tick()
  assert.equal(resourceClock.q.size, 1)
  stop(Error('unavailable'))
  assert.equal(await p, false)
  assert.equal(resourceClock.q.size, 0)
  assert.equal(m.getSnapshot().state.n, 0)
  m.dispose()
})
test('imported source aliases and case bindings work inside a model across a server split', async () => {
  const files = {
    'Api.frame': 'export type Err = NotFound(String) | Down export source get()->String throws Err',
    'App.frame':
      'import {get as load, Err} from "./Api" model Model(){state info="Hi" latest action refresh(){let x=try await load() recover { NotFound(v)=>v Down=>fail "Down" } edit{info=x}}} client component UI(){own m=Model() view{Text(m.info)}} server component Page(){view{UI()}}'
  }
  const { client } = splitProgram(compileProject(files, 'App.frame'))
  const m = mount(client, {
    sources: { [client.sources[0].name]: (_, ctx) => ctx.fail({ tag: 'NotFound', values: ['Missing'] }) }
  })
  assert.equal(await m.dispatch('m$refresh'), true)
  assert.equal(m.getSnapshot().state.m$info, 'Missing')
  m.dispose()
})
test('the editor offers the missing recovery and typed test failures', () => {
  const site = source.slice(0, source.indexOf('recover {'))
  const suggest = (s) => complete(s, s.length, { ir, explicit: true }).items
  const snippet = suggest(site).find((i) => i.name === 'recover').text
  assert.match(snippet, /^recover \{\n {12}Offline/)
  assert.doesNotThrow(() => compile(site + snippet + source.slice(source.indexOf('\n        edit'))))
  assert.deepEqual(
    suggest(site + 'recover {')
      .map((i) => i.name)
      .sort(),
    ['Closed', 'Delayed', 'Offline']
  )
  const arm = suggest(source.slice(0, source.indexOf('=> "Delayed') + 3)).map((i) => i.name)
  for (const n of ['minutes', 'retry', 'fail']) assert.ok(arm.includes(n), n)
  for (const n of ['arrival', 'board', 'refresh']) assert.ok(!arm.includes(n), n)
  const prefix =
    'import "./Arrivals.frame" test "a" {mount Arrivals() press "Refresh" let r=take transit.arrival("Coastal") reject r with '
  assert.throws(() => checkTests(prefix + 'Delayed("late") expect refresh.pending == false }', ir), {
    code: 'E1310'
  })
  assert.throws(() => checkTests(prefix + '"Offline" expect refresh.pending == false }', ir), {
    code: 'E1310'
  })
  const items = completeTests(prefix, prefix.length, { ir, explicit: true }).items
  assert.deepEqual(items.map((i) => i.text).sort(), ['Closed("")', 'Delayed(0)', 'Offline'])
})
test('typed failures are limited to client action reads and public signatures', () => {
  const declaration = 'type Err = Lost | NoAnswer source read()->Int throws Err '
  assert.throws(() => compile(declaration + 'component A(){resource n=read().latest() view{}}'), {
    code: 'E2402'
  })
  assert.throws(
    () => compile(declaration.replace('source', 'server source') + 'component A(){view{}}'),
    { code: 'E2401' }
  )
  assert.throws(
    () =>
      compileProject(
        {
          'Api.frame': declaration.replace('source', 'export source'),
          'App.frame': 'import {read} from "./Api" component A(){view{}}'
        },
        'App.frame'
      ),
    { code: 'E0906' }
  )
})
test('a generic error payload can recover a result of the same type', async () => {
  const program = compile(
    'type Err<T> = Lost(T) | NoAnswer source read()->Int throws Err<Int> component A(){state n=0 latest action go(){let x=try await read() recover {Lost(v)=>v NoAnswer=>fail "Stop"} edit{n=x}} view{}}'
  )
  const m = mount(program, { sources: { read: (_, c) => c.fail({ tag: 'Lost', values: [17] }) } })
  assert.equal(await m.dispatch('go'), true)
  assert.equal(m.getSnapshot().state.n, 17)
  m.dispose()
})
