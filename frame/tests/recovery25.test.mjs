import test from 'node:test'
import assert from 'node:assert/strict'
import ts from '../vendor/typescript/lib/typescript.js'
import { resolve } from 'node:path'
import {
  compile,
  compileProject,
  complete,
  mount,
  runTests,
  checkTests,
  splitProgram,
  createResourceCache,
  createServerActions,
  createServerRequest,
  createDebugSession
} from '../src/index.mjs'
import { emitReact, emitRSC } from '../src/web.mjs'

const source = `type ReadIssue = Offline | Missing(String)
type WriteIssue = Conflict(String) | Denied
source api.title(id:Int) -> String throws ReadIssue
server action api.rename(id:Int, title:String) -> String throws WriteIssue invalidates api.title
client component Editor() {
  state title = "Original"
  state draft = "Blue"
  resource saved = api.title(2).cacheFor(1min).staleAfter(1s).latest() recover {
    Offline => retry 1 after 100ms else fail "Still offline"
    Missing(label) => "No {label}"
  }
  action save() {
    let next = draft.trim()
    optimistic { title = next }
    let accepted = try await api.rename(2, next) recover {
      Conflict(reason) => fail "{next} conflicts with {reason}"
      Denied => fail "Read only"
    }
    edit { title = accepted }
  }
  view {
    Title(title)
    TextField("Draft", bind draft)
    Button("Save", onPress:save)
    if let message = save.error { ErrorText(message) }
    match saved {
      Loading => Spinner("Loading")
      Ready(value) => Text(value)
      Failed(problem) => ErrorText(problem)
    }
  }
}`
const page = source + ' server component Page(){ view { Editor() } }'
const ir = compile(source)
const graph = splitProgram(compile(page))
const issue = (tag, ...values) => ({ tag, values })
const input = { id: 2, title: 'Blue' }
const tick = () => new Promise((r) => setImmediate(r))
const data = (m) => m.getSnapshot().resources.saved
const ready = (m) => data(m).value.values[0]
function clock() {
  const timers = new Map()
  let now = 0
  return {
    timers,
    now: () => now,
    setTimeout(f, ms) {
      timers.set(f, now + ms)
      return f
    },
    clearTimeout(f) {
      timers.delete(f)
    },
    async advance(ms = 0) {
      now += ms
      for (const [fn, due] of [...timers]) if (due <= now && timers.delete(fn)) fn()
      await tick()
    }
  }
}
function fixture(t, read, write) {
  const time = clock(),
    calls = [],
    events = []
  const cache = createResourceCache({ now: time.now })
  const options = {
    resourceClock: time,
    resourceCache: cache,
    onMutation: (e) => events.push(e),
    sources: {
      'api.title': (args, ctx) => {
        calls.push({ args, ctx })
        return read(args, ctx, calls.length)
      }
    },
    actions: { 'api.rename': write }
  }
  return {
    time,
    cache,
    options,
    calls,
    events,
    mount(program = ir, extra = {}) {
      const m = mount(program, { ...options, ...extra })
      t.after(() => m.dispose())
      return m
    }
  }
}

test('the compiler requires exhaustive recovery and never implicitly retries or confirms a write', () => {
  assert.equal(ir.version, 16)
  for (const [before, after, code] of [
    ['throws ReadIssue', '', 'E2402'],
    ['throws WriteIssue', '', 'E2402'],
    [/ recover \{\s+Offline[^}]+\}"\s+\}/, '', 'E2402'],
    [/ recover \{\s+Conflict[\s\S]+?Read only"\s+\}/, '', 'E2403'],
    ['Missing(label) => "No {label}"', '', 'E0604'],
    ['Denied => fail "Read only"', '', 'E0604'],
    ['Missing(label) => "No {label}"', 'Missing(label) => 0', 'E0301'],
    ['Missing(label) => "No {label}"', 'Missing(label) => title', 'E0202'],
    ['Denied => fail "Read only"', 'Denied => retry 2 after 1s else fail "No"', 'E2501'],
    ['Denied => fail "Read only"', 'Denied => "Saved!"', 'E2502'],
    ['Denied => fail "Read only"', 'Denied => fail 1', 'E0301'],
    ['Denied => fail "Read only"', 'Denied => fail title', 'E0521']
  ]) {
    const bad = source.replace(before, after)
    assert.notEqual(bad, source)
    assert.throws(() => compile(bad), { code }, after)
  }
  assert.throws(
    () =>
      compile(
        'component A(){single action save(){try await store.write(1) recover { Bad=>fail "no" }} view{}}'
      ),
    { code: 'E2402' }
  )
})
test('a shared retry belongs to the flight, follows its clock and stays active for surviving readers', async (t) => {
  const h = fixture(t, (_, ctx) => (ctx.attempt === 1 ? ctx.fail(issue('Offline')) : 'Green'))
  const a = h.mount(),
    b = h.mount()
  await h.time.advance()
  assert.equal(h.calls.length, 1)
  assert.equal(h.time.timers.size, 1)
  a.dispose()
  assert.ok(!h.calls[0].ctx.signal.aborted)
  await h.time.advance(99)
  assert.equal(h.calls.length, 1)
  await h.time.advance(1)
  assert.equal(ready(b), 'Green')
  assert.equal(h.calls.length, 2)
  assert.equal(h.calls[1].ctx.attempt, 2)
  assert.equal(h.calls[0].ctx.signal, h.calls[1].ctx.signal)
  assert.notEqual(h.calls[0].ctx.id, h.calls[1].ctx.id)
  assert.equal(h.cache.size, 1)
  assert.equal(ready(h.mount()), 'Green')
  assert.equal(h.time.timers.size, 0)
})
test('last detach and disposal retire shared and private waits', async (t) => {
  for (const shared of [true, false]) {
    const program = shared ? ir : compile(source.replace('.cacheFor(1min).staleAfter(1s)', ''))
    const h = fixture(t, (_, ctx) => ctx.fail(issue('Offline')))
    const a = h.mount(program),
      b = h.mount(program)
    await h.time.advance()
    assert.equal(h.time.timers.size, shared ? 1 : 2)
    b.dispose()
    assert.equal(h.time.timers.size, 1)
    a.dispose()
    assert.equal(h.time.timers.size, 0)
    assert.ok(h.calls.every((c) => c.ctx.signal.aborted))
    await h.time.advance(500)
    assert.equal(h.calls.length, shared ? 1 : 2)
  }
})
test('recoveries produce local fallbacks, never fresh cache entries, including after hydration', async (t) => {
  const h = fixture(t, (_, ctx, n) => (n === 1 ? ctx.fail(issue('Missing', 'data')) : 'Found'))
  const a = h.mount(),
    b = h.mount()
  await h.time.advance()
  assert.equal(ready(a), 'No data')
  assert.equal(ready(b), 'No data')
  assert.equal(h.calls.length, 1)
  assert.equal(h.cache.size, 0)
  const c = h.mount()
  await h.time.advance()
  assert.equal(ready(c), 'Found')
  assert.equal(ready(a), 'Found')
  assert.equal(ready(b), 'Found')
  assert.equal(h.cache.size, 1)
  const request = createServerRequest(graph, {
    sources: { 'api.title': (_, c) => c.fail(issue('Missing', 'entry')) }
  })
  const snapshot = await request.island('Editor')
  assert.deepEqual(snapshot.resources[0].value, issue('Ready', 'No entry'))
  assert.equal(snapshot.resources[0].fallback, true)
  const cold = fixture(t, () => 'new')
  const m = cold.mount(graph.client, {
    initialResources: JSON.parse(JSON.stringify(snapshot.resources))
  })
  await cold.time.advance()
  assert.equal(ready(m), 'No entry')
  assert.equal(cold.calls.length, 0)
  assert.equal(cold.cache.size, 0)
})
test('a stale refresh failure preserves accepted data and exposes a public refresh error', async (t) => {
  const h = fixture(t, (_, ctx, n) => (n === 1 ? 'Old' : ctx.fail(issue('Offline'))))
  const a = h.mount()
  await h.time.advance()
  await h.time.advance(1001)
  const b = h.mount()
  await h.time.advance()
  assert.equal(data(b).refreshing, true)
  await h.time.advance(100)
  assert.equal(data(b).refreshError, 'Still offline')
  assert.equal(ready(b), 'Old')
  assert.equal(ready(a), 'Old')
  assert.equal(h.calls.length, 3)
})
test('different recovery contracts never share a retry budget or fallback', async (t) => {
  const h = fixture(t, (_, ctx) => ctx.fail(issue('Offline')))
  const a = h.mount(),
    b = h.mount(
      compile(source.replace('retry 1 after 100ms else fail "Still offline"', '"Unavailable"'))
    )
  await h.time.advance()
  assert.equal(h.calls.length, 2)
  assert.equal(ready(b), 'Unavailable')
  await h.time.advance(100)
  assert.equal(data(a).value.tag, 'Failed')
  assert.equal(ready(a), 'Still offline')
  assert.equal(ready(b), 'Unavailable')
})
test('a successful invalidating write supersedes a sleeping retry, rejection causes no invalidation', async (t) => {
  let n = 0
  const h = fixture(
    t,
    (_, ctx, i) => (i === 1 ? ctx.fail(issue('Offline')) : 'New'),
    () => (++n === 1 ? { ok: false, failure: issue('Denied') } : { ok: true, value: 'New' })
  )
  const m = h.mount()
  await h.time.advance()
  assert.equal(await m.dispatch('save'), false)
  assert.equal(m.getSnapshot().status.save.error, 'Read only')
  assert.equal(h.calls.length, 1)
  assert.ok(!h.calls[0].ctx.signal.aborted)
  assert.equal(await m.dispatch('save'), true)
  assert.ok(h.calls[0].ctx.signal.aborted)
  await h.time.advance()
  await h.time.advance(500)
  assert.equal(ready(m), 'New')
  assert.equal(h.calls.length, 2)
  assert.equal(h.calls[1].ctx.attempt, 1)
  assert.equal(m.getSnapshot().status.save.error, null)
})
test('raw throws, invented cases, malformed payloads and malformed success replies stay generic', async (t) => {
  for (const read of [
    () => {
      throw Error('private')
    },
    () => {
      throw issue('Offline')
    },
    (_, c) => c.fail(issue('Missing', 4)),
    (_, c) => c.fail(issue('Other')),
    () => 3
  ]) {
    const h = fixture(t, read)
    const m = h.mount()
    await h.time.advance()
    assert.deepEqual(data(m).value, issue('Failed', 'Request failed'))
    assert.equal(h.time.timers.size, 0)
    assert.equal(h.cache.size, 0)
    assert.equal(h.calls.length, 1)
  }
})
test('a typed refusal restores the confirmed value once, preserves draft and never replays in history', async (t) => {
  const sends = []
  const host = createServerActions(graph.client, {
    authorize: (_, session) => session.canEdit,
    actions: {
      'api.rename': (args, api) => {
        sends.push(args)
        return api.fail(issue('Conflict', 'another title'))
      }
    }
  })
  const h = fixture(
    t,
    () => 'Old',
    (args) => host('api.rename', args, { canEdit: true })
  )
  const d = createDebugSession({}, graph.client, h.options)
  t.after(() => d.dispose())
  const m = d.session.m
  await h.time.advance()
  const p = m.dispatch('save')
  assert.equal(m.getSnapshot().state.title, 'Blue')
  assert.equal(await p, false)
  assert.deepEqual(m.getSnapshot().state, { title: 'Original', draft: 'Blue' })
  assert.equal(m.getSnapshot().status.save.error, 'Blue conflicts with another title')
  assert.deepEqual(
    h.events.map((e) => e.phase),
    ['optimistic', 'rolledBack']
  )
  const last = d.history.steps.at(-1).id
  d.seek(0)
  d.seek(last)
  assert.equal(d.session.m.getSnapshot().status.save.error, 'Blue conflicts with another title')
  assert.equal(sends.length, 1)
  assert.equal(h.calls.length, 1)
})
test('authorization precedes the handler and malformed failures never cross the server boundary', async () => {
  let calls = 0,
    stale
  const send = (fn) =>
    createServerActions(graph.client, {
      authorize: (_, session) => session === true,
      actions: {
        'api.rename': (args, api) => {
          calls++
          return fn(args, api)
        }
      }
    })
  const good = send((_, api) => {
    stale = api.fail
    return api.fail(issue('Denied'))
  })
  assert.deepEqual(await good('api.rename', input, false), { ok: false, error: 'Not authorized' })
  assert.deepEqual(await good('api.rename', { ...input, extra: 1 }, true), {
    ok: false,
    error: 'Invalid action input'
  })
  assert.equal(calls, 0)
  assert.deepEqual(await good('api.rename', input, true), { ok: false, failure: issue('Denied') })
  for (const fn of [
    () => stale(issue('Denied')),
    () => {
      throw issue('Denied')
    },
    () => {
      throw Error('private')
    },
    (_, api) => api.fail(issue('Conflict', 1)),
    (_, api) => api.fail(issue('Other')),
    () => 123
  ]) {
    assert.deepEqual(await send(fn)('api.rename', input, true), { ok: false, error: 'Action failed' })
  }
})
test('the client validates every failure independently, never treats a bad envelope as a confirmation', async (t) => {
  for (const write of [
    () => ({ ok: false, failure: issue('Conflict', 42) }),
    () => ({ ok: false, failure: issue('Lost') }),
    () => {
      throw Error('internal')
    }
  ]) {
    const h = fixture(t, () => 'Old', write)
    const m = h.mount()
    assert.equal(await m.dispatch('save'), false)
    assert.equal(m.getSnapshot().status.save.error, 'Action failed')
    assert.equal(m.getSnapshot().state.title, 'Original')
    assert.deepEqual(
      h.events.map((e) => e.phase),
      ['optimistic', 'rolledBack']
    )
  }
})
test('typed Frame test handles drive delayed reads and an older rejection cannot erase a newer write', async () => {
  const text = `import "./App.frame" test "overlap" {
    mount Editor()
    let first = take api.title(2)
    reject first with Offline
    advance 99ms
    expect calls api.title == 1
    advance 1ms
    let again = take api.title(2)
    reject again with Missing("data")
    expect Text("No data")
    press "Save"
    let a = take api.rename(2, "Blue")
    enter "Green" into "Draft"
    press "Save"
    let b = take api.rename(2, "Green")
    resolve b with "Green"
    let refresh = take api.title(2)
    resolve refresh with "Green"
    reject a with Conflict("newer value")
    expect Title("Green")
    expect save.error == none
    expect calls api.rename == 2
    expect calls api.title == 3
 }`
  const result = await runTests(text, ir)
  assert.equal(result.failed, 0, result.results[0].error?.message)
  assert.throws(() => checkTests(text.replace('Conflict("newer value")', 'Denied(42)'), ir))
})
test('linked aliases preserve the public error schema in the server and client subsets', async (t) => {
  const files = {
    'Domain.frame':
      'export type Err = Unavailable(String) | Forbidden export source fetch()->String throws Err export server action save()->String throws Err',
    'App.frame':
      'import {Err,fetch as load,save as submit} from "./Domain" client component A(){resource row=load().latest() recover { Unavailable(v)=>v Forbidden=>fail "No" } action run(){try await submit() recover { Unavailable(v)=>fail v Forbidden=>fail "Denied" }} view{}} server component Page(){view{A()}}'
  }
  const linked = compileProject(files, 'App.frame')
  const { client } = splitProgram(linked)
  const read = client.sources.find((s) => !s.mutation).name,
    write = client.sources.find((s) => s.mutation).name
  const m = mount(client, {
    sources: { [read]: (_, c) => c.fail(issue('Unavailable', 'Local')) },
    actions: { [write]: () => ({ ok: false, failure: issue('Forbidden') }) }
  })
  t.after(() => m.dispose())
  await new Promise((r) => setTimeout(r, 1))
  assert.equal(m.getSnapshot().resources.row.value.values[0], 'Local')
  assert.equal(await m.dispatch('run'), false)
  assert.equal(m.getSnapshot().status.run.error, 'Denied')
})
test('editor completion includes all cases, subexpressions and only fail for mutations', () => {
  const suggestions = (s) => complete(s, s.length, { ir, explicit: true }).items
  for (const marker of ['latest() recover {', 'api.rename(2, next) recover {']) {
    const pos = source.indexOf(marker) + marker.indexOf('recover')
    const before = source.slice(0, pos)
    const generated = suggestions(before).find((i) => i.name === 'recover')
    assert.ok(generated)
    assert.doesNotThrow(() =>
      compile(
        before +
          generated.text +
          source.slice(source.indexOf(marker.startsWith('latest') ? '\n  action' : '\n    edit', pos))
      )
    )
    const names = (s) => suggestions(before + s).map((i) => i.name)
    if (marker.startsWith('latest')) {
      assert.ok(names('recover { Offline => ').includes('retry'))
      assert.ok(names('recover { Missing(label) => ').includes('label'))
    } else assert.deepEqual(names('recover { Denied => '), ['fail'])
  }
})

test('server prefetch supports retries and scrubs provider exceptions and refusal details before hydration', async () => {
  const seen = []
  const req = createServerRequest(graph, {
    sources: {
      'api.title': (_, ctx) => {
        seen.push(ctx.attempt)
        if (ctx.attempt === 1) return ctx.fail(issue('Offline'))
        return 'Resolved'
      }
    }
  })
  const [a, b] = await Promise.all([req.island('Editor'), req.island('Editor')])
  assert.deepEqual(a, b)
  assert.deepEqual(a.resources[0].value, issue('Ready', 'Resolved'))
  assert.deepEqual(seen, [1, 2])
  for (const provider of [
    () => {
      throw Error('internal')
    },
    () => {
      throw issue('Missing', 'internal')
    },
    (_, c) => c.fail(issue('Missing', 1))
  ]) {
    const row = await createServerRequest(graph, { sources: { 'api.title': provider } }).island('Editor')
    assert.deepEqual(row.resources[0].value, issue('Failed', 'Request failed'))
    assert.ok(!JSON.stringify(row).includes('internal'))
  }
})
test('cancelling a server render during the retry delay stops the shared request', async () => {
  const signal = new AbortController(),
    time = clock()
  let calls = 0
  const req = createServerRequest(graph, {
    signal: signal.signal,
    resourceClock: time,
    sources: {
      'api.title': (_, ctx) => {
        calls++
        return ctx.fail(issue('Offline'))
      }
    }
  })
  const pending = req.island('Editor')
  await tick()
  assert.equal(time.timers.size, 1)
  signal.abort()
  await assert.rejects(pending)
  assert.equal(time.timers.size, 0)
  await time.advance(1000)
  assert.equal(calls, 1)
})
test('the generated React and RSC type surfaces require matching host permissions, payloads, and transport replies', () => {
  const outputs = emitRSC(compile(page))
  assert.match(emitReact(ir), /readRecoverable/)
  assert.doesNotMatch(outputs['Frame.client.mjs'], /function createServerActions/)
  assert.match(outputs['Frame.server.mjs'], /function createServerActions/)
  const root = resolve('.')
  const virtual = new Map(
    ['Frame.client.d.mts', 'Frame.server.d.mts'].map((n) => [resolve(root, n), outputs[n]])
  )
  const sample = resolve(root, 'FrameRecovery25.mts')
  virtual.set(
    sample,
    `
   import {bindActions,type ActionHost, type Sources} from './Frame.server.mjs'
   import type {Actions, ActionReply, ActionFailures} from './Frame.client.mjs'
   type User = {canEdit:boolean}
   const host: ActionHost<User> = {
     authorize:(request,user)=>user.canEdit && request.args.id===2,
     actions:{'api.rename':({title},{context,fail})=>{
       // @ts-expect-error Conflict needs a String
       if (title==='bad') return fail({tag:'Conflict',values:[1]})
       // @ts-expect-error Offline is a read problem
       if (title==='offline') return fail({tag:'Offline',values:[]})
       if(!context.canEdit)return fail({tag:'Denied',values:[]})
       return title || fail({tag:'Conflict',values:['existing']})
     }}
   }
   const send=bindActions(host)
   const reply:Promise<ActionReply<string,ActionFailures['api.rename']>>=send('api.rename',{id:2,title:'Blue'},{canEdit:true})
   // @ts-expect-error session is mandatory
   send('api.rename',{id:2,title:'Blue'})
   const client:Actions={'api.rename':(args)=>send('api.rename',args,{canEdit:true})}
   const invalid:Actions={
     // @ts-expect-error transport and declaration disagree
     'api.rename':()=>({ok:false,failure:{tag:'Conflict',values:[false]}})
   }
   const sources:Sources={'api.title':({id},{attempt,fail})=>{
     if(attempt===1) return fail({tag:'Offline',values:[]})
     // @ts-expect-error a mutation case cannot report a read failure
     if(id<0) return fail({tag:'Denied',values:[]})
     return 'Ready'
   }}
 `
  )
  const options = {
    strict: true,
    noEmit: true,
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext,
    skipLibCheck: true,
    types: []
  }
  const host = ts.createCompilerHost(options)
  const exists = host.fileExists,
    read = host.readFile
  host.fileExists = (p) => virtual.has(resolve(p)) || exists(p)
  host.readFile = (p) => virtual.get(resolve(p)) ?? read(p)
  const program = ts.createProgram([sample], options, host)
  assert.deepEqual(
    ts.getPreEmitDiagnostics(program).map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n')),
    []
  )
})

test('views can announce stale refreshes, retry without losing data, and clear the message on success', async (t) => {
  const status = source.replace(
    'match saved {',
    `
   if saved.refreshing { Spinner("Refreshing…") }
   if let notice = saved.refreshError {
     ErrorText(notice)
     Button("Retry refresh", onPress:saved.retry)
   }
   match saved {`
  )
  const program = compile(status)
  const cursor = status.indexOf('saved.refreshError') + 'saved.'.length
  assert.ok(
    complete(status, cursor, { ir: program, explicit: true }).items.some(
      (i) => i.name === 'refreshError'
    )
  )
  const h = fixture(t, (_, ctx, n) => (n === 1 ? 'Old' : n < 4 ? ctx.fail(issue('Offline')) : 'Updated'))
  h.mount(program)
  await h.time.advance()
  await h.time.advance(1000)
  const m = h.mount(program)
  const visible = (text) => m.getSnapshot().view.some((v) => [v.args.text, v.args.label].includes(text))
  assert.ok(visible('Refreshing…') && visible('Old'))
  await h.time.advance()
  await h.time.advance(100)
  assert.ok(
    !visible('Refreshing…') && visible('Still offline') && visible('Retry refresh') && visible('Old')
  )
  m.getSnapshot()
    .view.find((v) => v.args.label === 'Retry refresh')
    .args.onPress()
  assert.ok(visible('Refreshing…') && !visible('Still offline') && visible('Old'))
  await h.time.advance()
  assert.ok(
    visible('Updated') &&
      !visible('Refreshing…') &&
      !visible('Retry refresh') &&
      !visible('Still offline')
  )
})
