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
