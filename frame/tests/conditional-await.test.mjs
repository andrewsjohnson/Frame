import test from 'node:test'
import assert from 'node:assert/strict'
import { compile, createDebugSession, mount } from '../src/index.mjs'
import { localPlan } from '../src/local-plan.mjs'
import { formatFrame } from '../src/format.mjs'

const tick = () => new Promise((done) => setImmediate(done))
const program = (action, kind = 'action') => `type Refusal = Taken(String) | Denied
server action api.create(title: String) -> String throws Refusal
server action api.update(id: Int, title: String) -> String throws Refusal
source api.find(text: String) -> Int
client component A() {
  state title = "one"
  state saved = ""
  state log = ""
  state n = 0
  ${kind} go(id: Int) {
${action}
  }
  view { Text(saved) Text(log) }
}`
const create =
  'let reply = try await api.create(title) recover { Taken(by) => fail "Taken by {by}" Denied => fail "No" }'
const update =
  'let reply = try await api.update(id, title) recover { Taken(by) => fail "Taken by {by}" Denied => fail "No" }'

// Requests wait until a test answers them, so every order can be checked.
function open(action, kind) {
  const calls = []
  const wait = (name) => (args, context) =>
    new Promise((resolve, reject) => calls.push({ name, args, context, resolve, reject }))
  const events = []
  const m = mount(compile(program(action, kind)), {
    actions: { 'api.create': wait('create'), 'api.update': wait('update') },
    sources: { 'api.find': ({ text }, context) => wait('find')({ text }, context) },
    onMutation: (e) => events.push(e.phase)
  })
  return {
    m,
    calls,
    events,
    get state() {
      return m.getSnapshot().state
    },
    get status() {
      return m.getSnapshot().status.go
    }
  }
}
const yes = (value) => ({ ok: true, value })
const no = (tag, ...values) => ({ ok: false, failure: { tag, values } })
const failure = (action, kind) => {
  try {
    compile(program(action, kind))
  } catch (e) {
    return e.code + ' ' + e.message + ' | ' + e.hint
  }
  return 'ok'
}

test('each branch can send its own write and later steps settle with it', async () => {
  const app =
    open(`if id == 0 { ${create} edit { saved = "new " + reply } } else { ${update} edit { saved = reply } }
edit { log = log + "done;" }`)
  for (const [id, name, saved] of [
    [0, 'create', 'new A'],
    [4, 'update', 'A']
  ]) {
    const before = app.state.log
    const sent = app.m.dispatch('go', id)
    await tick()
    const call = app.calls.pop()
    assert.equal(call.name, name)
    assert.equal(app.status.pending, true)
    // Nothing after the write is visible until it is confirmed.
    assert.equal(app.state.log, before)
    call.resolve(yes('A'))
    assert.equal(await sent, true)
    assert.equal(app.state.saved, saved)
    assert.equal(app.state.log, before + 'done;')
    assert.deepEqual(app.status, { pending: false, error: null })
  }
  app.m.dispose()
})

test('a path without a write runs its edits at once and clears an old error', async () => {
  const app = open(`if id != 0 { ${update} edit { saved = reply } }
edit { log = log + "x" }`)
  const failed = app.m.dispatch('go', 1)
  await tick()
  app.calls.pop().resolve(no('Taken', 'Lin'))
  assert.equal(await failed, false)
  assert.deepEqual(app.status, { pending: false, error: 'Taken by Lin' })
  // A refused write stops the steps after it.
  assert.equal(app.state.log, '')
  const local = app.m.dispatch('go', 0)
  assert.equal(app.state.log, 'x')
  assert.equal(await local, true)
  assert.deepEqual(app.status, { pending: false, error: null })
  assert.equal(app.calls.length, 0)
  app.m.dispose()
})

test('conditions after a write can read its reply', async () => {
  const app = open(`${update}
let size = reply.length()
if size > 3 { edit { saved = reply log = "long" } } else if size == 0 { return } else { edit { saved = "short" } }
edit { n = size }`)
  for (const [value, expected] of [
    ['long title', ['long title', 'long', 10]],
    ['ab', ['short', 'long', 2]],
    ['', ['short', 'long', 2]]
  ]) {
    const sent = app.m.dispatch('go', 1)
    await tick()
    app.calls.pop().resolve(yes(value))
    // A return after the write skips edits, but the write still succeeded.
    assert.equal(await sent, true)
    assert.deepEqual([app.state.saved, app.state.log, app.state.n], expected)
  }
  app.m.dispose()
})

test('nested branches keep their own names and resume the outer steps', async () => {
  const app = open(`let start = title
if id > 0 {
  let label = "a"
  if id > 1 {
    let label2 = label + "b"
    optimistic { title = "sending" }
    ${update}
    edit { title = reply + label2 + start }
  }
  edit { log = log + label }
}
edit { n = id }`)
  const deep = app.m.dispatch('go', 2)
  await tick()
  assert.equal(app.state.title, 'sending')
  assert.equal(app.calls[0].args.title, 'one')
  app.calls.pop().resolve(yes('R'))
  await deep
  assert.deepEqual([app.state.title, app.state.log, app.state.n], ['Rabone', 'a', 2])
  assert.equal(await app.m.dispatch('go', 1), true)
  assert.deepEqual([app.state.log, app.state.n], ['aa', 1])
  assert.equal(await app.m.dispatch('go', 0), true)
  assert.deepEqual([app.state.log, app.state.n], ['aa', 0])
  app.m.dispose()
})

test('a refusal rolls back only its own branch while another write is open', async () => {
  const app =
    open(`if id == 0 { optimistic { title = title + "+c" } ${create} } else { optimistic { title = title + "+u" } ${update} edit { saved = reply } }
edit { log = log + "{id}" }`)
  const first = app.m.dispatch('go', 0)
  const second = app.m.dispatch('go', 1)
  await tick()
  assert.equal(app.state.title, 'one+c+u')
  app.calls[1].resolve(yes('U'))
  await second
  assert.deepEqual([app.state.title, app.state.saved, app.state.log], ['one+c+u', 'U', '1'])
  assert.equal(app.status.pending, true)
  app.calls[0].resolve(no('Denied'))
  assert.equal(await first, false)
  assert.deepEqual([app.state.title, app.state.saved, app.state.log], ['one+u', 'U', '1'])
  assert.deepEqual(app.events, ['optimistic', 'optimistic', 'confirmed', 'rolledBack'])
  app.m.dispose()
})

test('a field edited only on an untaken branch is left alone', async () => {
  const app = open(`${update}
if reply == "set" { edit { log = "set" } }`)
  // One request, then two overlapping ones answered in either order.
  const one = app.m.dispatch('go', 1)
  await tick()
  app.calls.pop().resolve(yes('skip'))
  assert.equal(await one, true)
  assert.equal(app.state.log, '')
  for (const order of [
    [0, 1],
    [1, 0]
  ]) {
    const sent = [app.m.dispatch('go', 1), app.m.dispatch('go', 2)]
    await tick()
    const calls = app.calls.splice(0)
    calls[order[0]].resolve(yes('skip'))
    await tick()
    assert.equal(typeof app.state.log, 'string')
    calls[order[1]].resolve(yes('set'))
    await Promise.all(sent)
    assert.equal(app.state.log, 'set')
    app.m.bind('log', '')
  }
  app.m.dispose()
})

test('several final edits to one proposal stay replayable', async () => {
  const app = open(`optimistic { title = title + "." }
${update}
edit { title = title + reply }
if id > 1 { edit { title = title + "!" } }`)
  const first = app.m.dispatch('go', 1),
    second = app.m.dispatch('go', 2)
  await tick()
  app.calls[1].resolve(yes('B'))
  await second
  assert.equal(app.state.title, 'one..B!')
  app.calls[0].resolve(no('Denied'))
  await first
  // The first proposal disappears from inside the confirmed second one.
  assert.equal(app.state.title, 'one.B!')
  app.m.dispose()
})

test('single actions, unmounting and history follow writes inside branches', async () => {
  const body = `if id > 0 { ${update} edit { saved = reply } }
edit { log = "end" }`
  const app = open(body, 'single action')
  const sent = app.m.dispatch('go', 1)
  assert.equal(await app.m.dispatch('go', 1), false)
  assert.equal(await app.m.dispatch('go', 0), false)
  await tick()
  const { signal } = app.calls[0].context
  assert.equal(signal.aborted, false)
  app.m.dispose()
  assert.equal(signal.aborted, true)
  assert.equal(await sent, false)

  const debug = createDebugSession({}, compile(program(body)), {
    actions: { 'api.create': async () => yes(''), 'api.update': async () => no('Denied') }
  })
  await debug.session.m.dispatch('go', 1)
  const failed = debug.history.steps.at(-1)
  assert.equal(debug.session.m.getSnapshot().status.go.error, 'No')
  debug.seek(0)
  assert.equal(debug.session.m.getSnapshot().status.go.error, null)
  // A public failure from a nested write is restored like any other.
  debug.seek(failed.id)
  assert.equal(debug.session.m.getSnapshot().status.go.error, 'No')
  debug.dispose()
})

test('latest actions can read inside branches and edit once they finish', async () => {
  const app = open(
    `if id == 0 { edit { n = 0 log = "cleared" } return }
if id > 1 {
  let deep = try await api.find("deep")
  edit { n = deep }
} else {
  let near = try await api.find("near")
  if near > 5 { return }
  edit { n = near }
}
edit { log = log + "|" }`,
    'latest action'
  )
  const seen = []
  app.m.subscribe(() => seen.push([app.state.n, app.state.log, app.status.pending]))
  const stale = app.m.dispatch('go', 2)
  await tick()
  const fresh = app.m.dispatch('go', 1)
  await tick()
  assert.equal(app.calls[0].context.signal.aborted, true)
  app.calls[0].resolve(9)
  app.calls[1].resolve(3)
  assert.equal(await stale, false)
  assert.equal(await fresh, true)
  // Both edits and the finished status arrive together.
  assert.deepEqual(seen.at(-1), [3, '|', false])
  assert.ok(!seen.some(([n, log]) => n === 3 && log === ''))
  const skipped = app.m.dispatch('go', 1)
  await tick()
  app.calls[2].resolve(8)
  assert.equal(await skipped, false)
  assert.deepEqual([app.state.n, app.status.pending], [3, false])
  assert.equal(await app.m.dispatch('go', 0), false)
  assert.deepEqual([app.state.n, app.state.log], [0, 'cleared'])
  const cancelled = app.m.dispatch('go', 2)
  await tick()
  assert.equal(app.m.cancel('go'), true)
  assert.equal(await cancelled, false)
  assert.equal(app.state.n, 0)
  app.m.dispose()
})

test('storage writes inside branches run in order', async () => {
  const source = `component A() {
  state n = 0
  state log = ""
  single action go(x: Int) {
    if x > 0 { try await store.write("first") if x > 1 { try await store.write("second") } }
    edit { log = log + "{x}" n += 1 }
  }
  view { Text(log) }
}`
  const written = []
  const m = mount(compile(source), { store: { write: async (v) => written.push(v) } })
  for (const x of [0, 1, 2]) assert.equal(await m.dispatch('go', x), true)
  assert.deepEqual(written, ['first', 'first', 'second'])
  assert.deepEqual(m.getSnapshot().state, { n: 3, log: '012' })
  m.dispose()
  assert.throws(() => compile(source.replace('single action', 'action')), /single action/)
})

test('every path is checked for a second write or an early edit', () => {
  for (const ok of [
    `if id == 0 { ${create} } else { ${update} }`,
    `if id == 0 { ${create} return }\n${update}`,
    `if id == 0 { edit { n += 1 } return }\n${update}`
  ])
    assert.equal(failure(ok), 'ok', ok)
  assert.match(failure(`if id == 0 { ${create} }\n${update}`), /^E1205 .*Another write has already run/)
  assert.match(
    failure(`if id == 0 { edit { n = 1 } }\n${update}`),
    /^E1205 .*edit runs before this write/
  )
  assert.match(
    failure(`if id == 0 { optimistic { n = 1 } }\n${update}`),
    /^E1205 .*directly after optimistic/
  )
  assert.match(failure(`if id == 0 { ${update} }\nedit { n += 1 }`), /^E1206/)
  assert.match(failure(`if id == 0 { ${update} }\nif title == "" { edit { n = 1 } }`), /^E0521/)
  assert.match(failure(`if id == 0 { ${update} }\nedit { log = reply }`), /^E0202/)
  assert.match(
    failure(
      'if id == 0 { edit { n = 1 } }\nlet r = try await api.find(title)\nedit { n = r }',
      'latest action'
    ),
    /^E2202 .*Another read can follow/
  )
  // A returned branch does not make later reads ambiguous.
  assert.equal(failure(`if id == 0 { ${update} return }\nif title == "" { edit { n += 1 } }`), 'ok')
})

test('local renderers keep straight writes and hand branches to the general one', () => {
  const plan = (body) =>
    localPlan(
      compile(`server action api.save(title: String) -> String
client component A() {
  state title = "" state saved = ""
  single action go() { ${body} }
  view { Text(saved) TextField("Title", bind title) Button("Go", onPress: go, enabled: !go.pending) }
}`)
    )
  const write = 'let reply = try await api.save(title)'
  assert.ok(plan(`${write} edit { saved = reply }`))
  assert.equal(plan(`if title != "" { ${write} edit { saved = reply } }\nedit { title = "" }`), null)
  // This name depends on the reply, so it cannot be captured before sending.
  assert.equal(plan(`${write} let shown = reply + "!" edit { saved = shown }`), null)
})

test('formatting a branch with a write is stable', () => {
  const once = formatFrame(
    program(`if id == 0 { ${create} edit { saved = reply } } else { ${update} }\nedit { log = "x" }`)
  )
  assert.equal(formatFrame(once), once)
  compile(once)
})

test('a branch returning on every path rejects unreachable continuation', () => {
  for (const body of [
    'if id == 0 { return } else { return }',
    `if id == 0 { ${create} return } else { ${update} return }`
  ]) {
    assert.match(failure(body + '\nedit { n = unknown }'), /^E0415/)
    assert.match(failure(body + '\nedit { n = "bad" }'), /^E0415/)
    assert.equal(failure(body), 'ok')
  }
})
