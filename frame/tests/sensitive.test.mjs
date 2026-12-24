import test from 'node:test'
import assert from 'node:assert/strict'
import { compile, createDebugSession } from '../src/index.mjs'
import { maskValue, sensitiveNames } from '../src/sensitive.mjs'

const secret = 'hunter2-Tr0ub4dor'
const names = (source) =>
  Object.fromEntries(
    [...sensitiveNames(compile(source))].map(([name, set]) => [name, [...set].sort().join()])
  )

test('only fields that can hold password text are hidden', () => {
  assert.deepEqual(
    names(`component A() {
  state email = "" state password = "" state attempts = 0
  let filled = password != "" let size = password.length()
  let hint = if filled { "ok" } else { "short" }
  view { TextField("Email", bind email, kind: "email") TextField("Password", bind password, kind: "password") Text(hint) }
}`),
    { A: 'password,size' }
  )
})

test('hidden text is followed through children, callbacks, models and records', () => {
  const found = names(`record Form { user: String, pass: String }
model Login() { state code = "" }
component Secret(value: Binding<String>) { view { TextField("Secret", bind value, kind: "password") } }
component Echo(text: String, onDone: Action<String>) { state draft = text view { Text(draft) Button("Use", onPress: onDone(text)) } }
component A() {
  own login = Login()
  state form = Form("", "")
  state plain = "" state copy = "" state other = ""
  let loud = plain.upper()
  action keep(x: String) { let y = x if y != "" { edit { copy = y } } }
  action touch() { edit { other = "x" } }
  view { Secret(bind login.code) Secret(bind form.pass) Secret(bind plain) Echo(loud, onDone: keep) Button("Touch", onPress: touch) Text(other) }
}`)
  assert.equal(found.Secret, 'value')
  assert.equal(found.Echo, 'draft,text')
  assert.equal(found.A, 'copy,form,login$code,loud,plain,x,y')
})

test('a password bound to a loop row hides its list', () => {
  const found = names(`record Key { id: Int, value: String }
component A() { state keys = [Key(1, "")] state n = 0 view { for k in keys key k.id { TextField("Key", bind k.value, kind: "password") } Text("{n}") } }`)
  assert.equal(found.A, 'k,keys')
})

test('masks keep the shape without giving away a length', () => {
  assert.equal(maskValue('ab'), maskValue(secret))
  assert.equal(maskValue(''), '')
  assert.deepEqual(maskValue({ tag: 'Found', values: ['x', null, true, 42] }), {
    tag: 'Found',
    values: ['••••••', null, true, '••••••']
  })
})

test('history and inspection never show password text, and rewinding still restores it', async () => {
  const ir = compile(`model Login() { state code = "" }
component Echo(text: String) { state draft = text action bump() { edit { draft = draft + "!" } } view { Text(draft) } }
component A() {
  own login = Login()
  state password = "" state copy = "" state count = 0
  let loud = password.upper()
  action save() { edit { copy = password count += 1 } }
  view { TextField("Password", bind password, kind: "password") TextField("Code", bind login.code, kind: "password") Text("{count}") Button("Save", onPress: save) }
}`)
  const debug = createDebugSession({}, ir)
  const visible = () => JSON.stringify([debug.history, debug.inspect()])
  debug.session.m.bind('password', secret)
  debug.session.m.bind('login$code', secret)
  await debug.session.m.dispatch('save')
  const text = visible()
  assert.ok(!text.includes(secret) && !text.includes(secret.toUpperCase()), text)
  const [, typed, , saved] = debug.history.steps
  assert.deepEqual(typed.changes, [{ name: 'password', before: '', after: '••••••' }])
  // Ordinary values stay readable.
  assert.deepEqual(
    saved.changes.find((x) => x.name === 'count'),
    { name: 'count', before: 0, after: 1 }
  )
  assert.equal(debug.inspect()[0].state.count, 1)
  debug.seek(typed.id)
  assert.equal(debug.session.m.getSnapshot().state.password, secret)
  assert.equal(debug.session.m.getSnapshot().state.copy, '')
  assert.ok(!visible().includes(secret))
  debug.dispose()
})

test('host replies, refusal payloads and mutation metadata are masked throughout debug displays', async () => {
  const ir = compile(`type Refusal = Denied(String)
server action api.save(secret: String) -> String throws Refusal
server action api.other() -> String
client component A() {
  state password = "" state response = "" state plain = ""
  let message = save.error ?? ""
  action save() {
    let captured = password
    let received = try await api.save(captured) recover { Denied(reason) => fail "{reason} {captured}" }
    edit { response = received }
  }
  action other() { let publicReply = try await api.other() edit { plain = publicReply } }
  view { TextField("Password", bind password, kind: "password") Button("Save", onPress: save) }
}`)
  let accept = true
  const debug = createDebugSession({}, ir, {
    actions: {
      'api.save': async ({ secret }) =>
        accept
          ? { ok: true, value: secret.toUpperCase() }
          : { ok: false, failure: { tag: 'Denied', values: [secret.toUpperCase()] } },
      'api.other': async () => ({ ok: true, value: 'public' })
    }
  })
  const live = () => debug.session.m.getSnapshot()
  const visible = () => JSON.stringify([
    debug.history, debug.inspect(), debug.inspectSnapshot(live())
  ])
  debug.session.m.bind('password', secret)
  await debug.session.m.dispatch('save')
  assert.equal(live().state.response, secret.toUpperCase())
  assert.equal(debug.inspect()[0].state.response, '••••••')
  assert.ok(!visible().includes(secret) && !visible().includes(secret.toUpperCase()))
  // A separate call with no sensitive input still has readable results.
  await debug.session.m.dispatch('other')
  assert.equal(debug.inspect()[0].state.plain, 'public')
  accept = false
  await debug.session.m.dispatch('save')
  assert.match(live().status.save.error, /hunter2/)
  assert.equal(debug.history.steps.at(-1).mutation.error, '••••••')
  assert.equal(debug.inspect()[0].derived.message, '••••••')
  assert.equal(debug.inspectSnapshot(live()).status.save.error, '••••••')
  assert.deepEqual(debug.maskHostValue({ query: secret }), { query: '••••••' })
  assert.ok(!visible().includes(secret) && !visible().includes(secret.toUpperCase()))
  debug.dispose()
})

test('password-derived resource and interruptible read results are hidden, without changing the host', async () => {
  const ir = compile(`source api.find(query: String) -> String
client component A() {
  state password = "" state result = ""
  resource found = api.find(password)
  let echo = match found { Loading => "" Failed(e) => e Ready(v) => v }
  latest action search() { let reply = try await api.find(password) edit { result = reply } }
  view { TextField("Password", bind password, kind: "password") Text(echo) }
}`)
  const debug = createDebugSession({}, ir, { sources: { 'api.find': async ({ query }) => query } })
  const m = debug.session.m
  const stop = m.subscribe(() => {})
  m.bind('password', secret)
  await m.dispatch('search')
  await new Promise((done) => setTimeout(done, 20))
  const s = m.getSnapshot()
  assert.equal(s.state.result, secret)
  assert.equal(s.derived.echo, secret)
  const displayed = debug.inspectSnapshot(s)
  assert.equal(displayed.state.result, '••••••')
  assert.equal(displayed.derived.echo, '••••••')
  assert.ok(!JSON.stringify([debug.history, debug.inspect(), displayed]).includes(secret))
  stop()
  debug.dispose()
})
