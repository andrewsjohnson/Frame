import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import {
  compile,
  compileProject,
  checkTests,
  completeTests,
  complete,
  createDebugSession,
  mount,
  splitProgram
} from '../src/index.mjs'
import { emitReact, emitHTML } from '../src/web.mjs'
import { auditEffects } from '../tools/effects.mjs'

const source = readFileSync('examples/Lookup.frame', 'utf8')
const ir = compile(source)
const tick = () => new Promise((r) => setImmediate(r))
function host() {
  const calls = []
  function read(args, ctx) {
    return new Promise((resolve, reject) => calls.push({ args, ctx, resolve, reject }))
  }
  const sources = { 'library.find': read, 'library.summary': read }
  return { calls, sources }
}
const result = (m) => m.getSnapshot().state.result
const status = (m) => m.getSnapshot().status.lookup
const idle = { pending: false, error: null }
const pending = { pending: true, error: null }

test('latest infers Read and is visible in the audit and generated clients', () => {
  assert.equal(ir.version, 13)
  const inferred = compile(source.replace('!{Read, Async, Fail, State}', ''))
  assert.deepEqual(inferred.components[0].actions[0].effects, ['Read', 'Async', 'Fail', 'State'])
  const rows = auditEffects(ir, 'Lookup.frame')
  assert.deepEqual(
    rows.map((r) => r.paths[0]),
    [
      ['Lookup.frame#Lookup.lookup', 'library.find'],
      ['Lookup.frame#Lookup.lookup', 'library.summary']
    ]
  )
  assert.ok(rows.every((r) => r.async && r.evidence === 'source'))
  for (const code of [emitReact(ir), emitHTML(ir)]) assert.match(code, /library\.summary/)
})
test('a latest action is a read chain with at most one final local edit', () => {
  const cases = [
    [source.replace('Read, ', ''), 'E0413'],
    [source.replace('latest ', ''), 'E1204'],
    [source.replace('library.find(title)', 'store.write(title)'), 'E2201'],
    [source.replace('source library.find', 'server action library.find'), 'E2201'],
    [source.replace('source library.find', 'server source library.find'), 'E1122'],
    [
      'js fn foreign(title:String)->Int from "opaque" ' +
        source.replace('library.find(title)', 'foreign(title)'),
      'E2201'
    ],
    [source.replace('let id =', 'edit{result=title} let id ='), 'E2202'],
    [source.replace('let id =', 'optimistic{result=title} let id ='), 'E2202'],
    [source.replace('let summary =', 'let bad=result let summary ='), 'E0521'],
    [source.replace('library.summary(id)', 'library.summary(title)'), 'E0301'],
    ['component A(){latest action go(){edit{}} view{}}', 'E2201'],
    ['component A(){action go(){} view{Button("Stop",onPress:go.cancel)}}', 'E2203'],
    [source.replace('state result', 'let bad=lookup.cancel state result'), 'E2203']
  ]
  for (const [input, code] of cases) assert.throws(() => compile(input), { code }, input)
  assert.doesNotThrow(() => compile('component App(){state latest=1 view{}}'))
})
test('A → B → A uses invocation identity even when hosts ignore every abort', async () => {
  const { calls, sources } = host()
  const m = mount(ir, { sources })
  const first = m.dispatch('lookup', 'Dune')
  const second = m.dispatch('lookup', 'Emma')
  const third = m.dispatch('lookup', 'Dune')
  assert.deepEqual(await Promise.all([first, second]), [false, false])
  assert.deepEqual(
    calls.map((c) => c.ctx.signal.aborted),
    [true, true, false]
  )
  assert.deepEqual(calls[0].args, calls[2].args)
  calls[0].resolve(15)
  calls[1].reject(Error('obsolete'))
  await tick()
  assert.equal(calls.length, 3)
  assert.deepEqual(status(m), pending)
  calls[2].resolve(5)
  await tick()
  assert.deepEqual(calls[3].args, { id: 5 })
  assert.equal(calls[3].ctx.signal, calls[2].ctx.signal)
  assert.notEqual(calls[3].ctx.id, calls[2].ctx.id)
  assert.equal(calls[3].ctx.action, 'lookup')
  const seen = []
  m.subscribe(() => seen.push([result(m), status(m)]))
  calls[3].resolve('Dune')
  assert.equal(await third, true)
  assert.deepEqual(seen, [['Dune', idle]])
  assert.equal(m.cancel('lookup'), false)
  m.dispose()
})
test('cancel and disposal release unresolved chains without leaking into sibling instances', async () => {
  const { calls, sources } = host()
  const one = mount(ir, { sources }),
    two = mount(ir, { sources })
  const a = one.dispatch('lookup', 'Dune'),
    b = two.dispatch('lookup', 'Emma')
  calls[0].resolve(1)
  await tick()
  assert.equal(one.cancel('lookup'), true)
  assert.equal(await a, false)
  assert.equal(calls[2].ctx.signal.aborted, true)
  assert.equal(calls[1].ctx.signal.aborted, false)
  assert.deepEqual(status(one), idle)
  assert.deepEqual(status(two), pending)
  const old = two.getSnapshot()
  two.dispose()
  assert.equal(await b, false)
  assert.equal(calls[1].ctx.signal.aborted, true)
  calls[1].reject(Error('late'))
  calls[2].resolve('late')
  await tick()
  assert.equal(two.getSnapshot(), old)
  assert.equal(result(one), 'Choose a book')
  one.dispose()
})
test('reentrant abort and status listeners cannot steal ownership or start obsolete reads', async () => {
  const { calls, sources } = host()
  const m = mount(ir, { sources })
  let nested
  const first = m.dispatch('lookup', 'old')
  calls[0].ctx.signal.addEventListener('abort', () => {
    nested = m.dispatch('lookup', 'last')
  })
  const middle = m.dispatch('lookup', 'middle')
  assert.deepEqual(await Promise.all([first, middle]), [false, false])
  assert.deepEqual(
    calls.map((c) => c.args.title),
    ['old', 'last']
  )
  assert.deepEqual(status(m), pending)
  m.cancel('lookup')
  assert.equal(await nested, false)
  const off = m.subscribe(() => {
    if (status(m).pending) m.cancel('lookup')
  })
  assert.equal(await m.dispatch('lookup', 'never'), false)
  assert.equal(calls.length, 2)
  off()
  m.dispose()
})
test('invalid provider data and a current failure skip the edit. Retry clears the error', async () => {
  const { calls, sources } = host()
  const m = mount(ir, { sources })
  const a = m.dispatch('lookup', 'A')
  calls[0].resolve('not an Int')
  assert.equal(await a, false)
  assert.match(status(m).error, /Int/)
  const b = m.dispatch('lookup', 'B')
  assert.deepEqual(status(m), pending)
  calls[1].reject(Error('Unavailable'))
  assert.equal(await b, false)
  assert.deepEqual(status(m), { pending: false, error: 'Unavailable' })
  assert.equal(result(m), 'Choose a book')
  m.dispose()
})
test('a history seek retires the live chain and restoring a saved result does no I/O', async () => {
  const { calls, sources } = host()
  const d = createDebugSession({}, ir, { sources })
  const p = d.session.m.dispatch('lookup', 'Emma')
  calls[0].resolve(20)
  await tick()
  calls[1].resolve('Emma')
  await p
  const q = d.session.m.dispatch('lookup', 'Dune')
  assert.equal(d.history.busy, false)
  d.seek(0)
  assert.equal(await q, false)
  assert.equal(calls[2].ctx.signal.aborted, true)
  assert.equal(result(d.session.m), 'Choose a book')
  d.seek(1)
  assert.equal(result(d.session.m), 'Emma')
  assert.equal(calls.length, 3)
  d.dispose()
})
test('a pending storage write still blocks history, while teardown releases an uncooperative host', async () => {
  const p = compile('component A(){single action save(){try await store.write(1)} view{}}')
  let signal
  const d = createDebugSession({}, p, {
    store: {
      write(_, ctx) {
        signal = ctx.signal
        return new Promise(() => {})
      }
    }
  })
  const a = d.session.m.dispatch('save')
  assert.equal(d.session.m.cancel('save'), false)
  assert.equal(await d.session.m.dispatch('save'), false)
  assert.throws(() => d.seek(0), /pending writes/)
  d.dispose()
  assert.equal(await a, false)
  assert.equal(signal.aborted, true)
})
test('independent actions and owned model events survive linking and the client split', async () => {
  const files = {
    'Books.frame': 'export source find(title:String)->Int',
    'App.frame':
      'import {find as locate} from "./Books" model Books(){state n=0 latest action open(title:String){let i=try await locate(title) edit{n=i}}} client component Shelf(){own a=Books() own b=Books() view{Button("Stop",onPress:a.open.cancel)}} server component App(){view{Shelf()}}'
  }
  const { client, server } = splitProgram(compileProject(files, 'App.frame'))
  assert.equal(server.sources.length, 0)
  assert.equal(client.sources.length, 1)
  const { calls, sources } = host()
  const m = mount(client, {
    name: client.components[0].name,
    sources: { [client.sources[0].name]: sources['library.find'] }
  })
  const a = m.dispatch('a$open', 'x'),
    b = m.dispatch('b$open', 'y')
  m.getSnapshot().view[0].args.onPress()
  assert.equal(await a, false)
  calls[1].resolve(3)
  assert.equal(await b, true)
  assert.equal(m.getSnapshot().state.b$n, 3)
  m.dispose()
})
test('the editor suggests reads in later steps and cancel in event slots', () => {
  const names = (part) =>
    complete(source, source.indexOf(part) + part.length, { ir, explicit: true }).items.map((i) => i.name)
  assert.deepEqual(names('let summary = try await library.'), ['find', 'summary'])
  assert.deepEqual(names('lookup.c'), ['cancel'])
  assert.ok(names('!{Re').includes('Read'))
  assert.ok(names('onPress: look').includes('lookup.cancel'))
})
test('signal assertions are typed and offered only for captured open handles', () => {
  const start =
    'import "./Lookup.frame" test "read" {mount Lookup() press "Dune" let slow=take library.find("Dune") '
  const names = (s) => completeTests(s, s.length, { ir, explicit: true }).items.map((x) => x.name)
  assert.deepEqual(names(start + 'expect slow.'), ['aborted'])
  assert.deepEqual(names(start + 'expect slow.aborted == '), ['false', 'true'])
  assert.equal(
    checkTests(start + 'expect slow.aborted == false }', ir).cases[0].steps.at(-1).kind,
    'signal'
  )
  for (const a of [
    'expect missing.aborted == true',
    'resolve slow with 10 expect slow.aborted == false'
  ])
    assert.throws(() => checkTests(start + a + ' }', ir), { code: 'E1305' })
})
test('disposal detaches from both a lazy JavaScript import and a pending function call', async () => {
  for (const stage of ['load', 'invoke']) {
    const p = compile(
      'js fn next()->Int from "opaque" component A(){state n=1 single action go() !{Foreign,Async,Fail,State}{let x=try await next() edit{n=x}} view{}}'
    )
    let settle,
      invocations = 0
    const stalled = new Promise((resolve, reject) => {
      settle = stage === 'invoke' ? reject : resolve
    })
    const invoke = () => {
      invocations++
      return stalled
    }
    if (stage === 'load') p.functions[0].load = () => stalled
    else p.functions[0].implementation = invoke
    const m = mount(p)
    const call = m.dispatch('go')
    m.dispose()
    assert.equal(await call, false)
    settle(stage === 'load' ? { next: invoke } : Error('late error'))
    await tick()
    assert.equal(invocations, stage === 'load' ? 0 : 1)
    assert.equal(m.getSnapshot().state.n, 1)
  }
})
