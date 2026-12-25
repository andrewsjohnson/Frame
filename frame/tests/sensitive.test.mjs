import test from 'node:test'
import assert from 'node:assert/strict'
import { emitReact } from '../src/web.mjs'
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

// Each program moves secret text somewhere else in a different way. The text
// must reach that place while running, and no debugging display may show it.
const canary = 'Zq9-canary-Xk7'
const forms = [
  canary,
  canary.toUpperCase(),
  canary.toLowerCase(),
  canary.slice(0, 6),
  String(canary.length * 1000 + 7)
]
const cases = {
  fn: [`fn shout(s: String) -> String = s.upper()
component A() { state password = "" let x = shout(password) let y = "pw {password}" let n = password.length() * 1000 + 7
 view { TextField("P", bind password, kind: "password") Text(x) } }`, []],
  record: [`record User { name: String, pass: String }
component A() { state password = "" state user = User("a", "") state users: List<User> = [] state log: List<String> = []
 action save() { edit { user = User("a", password) users = users.append(User("b", password)) log = log.append(password) } }
 action patch() { edit { user.pass = password } }
 view { TextField("P", bind password, kind: "password") Button("s", onPress: save) } }`, ['save', 'patch']],
  param: [`component A() { state password = "" state kept = "" state other = ""
 action keep(v: String) { edit { kept = v } }
 action two(v: String) { let w = v.upper() edit { other = w } }
 view { TextField("P", bind password, kind: "password") Button("s", onPress: keep(password)) Button("t", onPress: two(password)) } }`, [['keep', canary], ['two', canary]]],
  child: [`component Kid(title: String, onSend: Action<String>) { state seen = "" let big = title.upper()
 action go() { edit { seen = title } }
 view { Text(big) Button("go", onPress: go) Button("send", onPress: onSend(title)) } }
component A() { state password = "" state got = ""
 action take(v: String) { edit { got = v } }
 view { TextField("P", bind password, kind: "password") Kid(title: password, onSend: take) } }`, [['take', canary]]],
  model: [`model Vault() { state code = "" state copy = "" let loud = code.upper() action stash(v: String) { edit { copy = v } } action dup() { edit { copy = code } } }
component A() { own vault = Vault() own spare = Vault() state password = "" let seen = vault.code let also = vault.loud
 view { TextField("C", bind vault.code, kind: "password") TextField("P", bind password, kind: "password") Button("d", onPress: vault.dup) Button("s", onPress: spare.stash(password)) } }`, ['vault$dup', ['spare$stash', canary]]],
  branch: [`component A() { state password = "" state a = "" state b = "" state c: String? = none state d = ""
 action go() { if password.length() > 3 { let t = password edit { a = t } } else { edit { a = "short" } }
   if let v = c { edit { d = v } }
   edit { b = if password == "x" { "X" } else { password } c = password } }
 view { TextField("P", bind password, kind: "password") Button("g", onPress: go) } }`, ['go', 'go']],
  lists: [`component A() { state password = "" state items = ["a", "b"] state picked: List<String> = [] state idx = 0
 let hits = items.filter(i => i.contains(password)) let mapped = items.map(i => i + password) let sorted = items.sortBy(i => i + password)
 let joined = mapped.join(",")
 action pick() { edit { picked = items.map(i => password + i) } }
 view { TextField("P", bind password, kind: "password") Button("p", onPress: pick) for m in mapped key m { Text(m) } } }`, ['pick']],
  rows: [`record Key { id: Int, value: String, note: String }
component A() { state keys = [Key(1, "", "n")] state copy: List<Key> = [] state names: List<String> = []
 action snap() { edit { copy = keys names = keys.map(k => k.value) } }
 view { for k in keys key k.id { TextField("Key", bind k.value, kind: "password") } Button("s", onPress: snap) for c in copy key c.value { Text(c.note) } } }`, ['snap']],
  match: [`type Cred = Empty | Pass(String)
fn wrap(s: String) -> Cred = if s == "" { Empty } else { Pass(s) }
component A() { state password = "" state out = "" state cred: Cred = Empty
 let c = wrap(password) let shown = match c { Empty => "" Pass(p) => p }
 action go() { edit { cred = wrap(password) } }
 action read() { edit { out = match cred { Empty => "" Pass(p) => p } } }
 view { TextField("P", bind password, kind: "password") Button("g", onPress: go) Button("r", onPress: read) } }`, ['go', 'read']],
  optimistic: [`server action api.save(v: String) -> String
client component A() { state password = "" state saved = "" state shadow = ""
 single action save() { let sent = password try await store.write(sent) edit { saved = sent } }
 action send() { let r = try await api.save(password) edit { shadow = r } }
 view { TextField("P", bind password, kind: "password") Button("s", onPress: save) } }`, ['save', 'send']],
  optim2: [`server action api.rename(id: Int, title: String) -> String
client component A() { state password = "" state title = "" state seen = ""
 action go() { let next = password optimistic { title = next } let accepted = try await api.rename(2, next) edit { title = accepted seen = accepted } }
 view { TextField("P", bind password, kind: "password") Button("g", onPress: go) } }`, ['go']],
  keycanary: [`record Tok { id: String, n: Int }
component A() { state password = "" state toks: List<Tok> = []
 action add() { edit { toks = toks.append(Tok(password, 1)) } }
 view { TextField("P", bind password, kind: "password") Button("a", onPress: add) for t in toks key t.id { Slider("n", bind t.n, 0..9) } } }`, ['add', 'ROW']],
  grand: [`component Leaf(onDone: Action<String>) { state pin = "" view { TextField("Pin", bind pin, kind: "password") Button("d", onPress: onDone(pin)) } }
component Mid(onDone: Action<String>) { state last = "" action relay(v: String) { edit { last = v } } view { Leaf(onDone: onDone) Leaf(onDone: relay) } }
component A() { state got = "" action take(v: String) { edit { got = v } } view { Mid(onDone: take) Text("x") } }`, [['take', canary], 'FILL']],
  rowkid: [`record Key { id: Int, value: String }
component Secret(value: Binding<String>, label: String) { view { TextField(label, bind value, kind: "password") } }
component A() { state keys = [Key(1, "")] state flat = "" action snap() { edit { flat = keys.map(k => k.value).join(",") } }
 view { for k in keys key k.id { Secret(value: bind k.value, label: "K") } Button("s", onPress: snap) } }`, ['FILL', 'snap']],
  lambda: [`component A() { state password = "" state out = "" let f = (s: String) => s + password let z = f("a")
 action go() { let h = (s: String) => s + password edit { out = h("b") } }
 view { TextField("P", bind password, kind: "password") Button("g", onPress: go) } }`, ['go']],
  autofill: [`component A() { state card = "" state otp = "" state pw2 = "" let masked = card.upper()
 view { TextField("Card", bind card, autofill: "cc-number") TextField("Code", bind otp, autofill: "one-time-code") TextField("New", bind pw2, autofill: "new-password") } }`, []],
  twofields: [`component Inner(value: Binding<String>) { state mirror = "" action m() { edit { mirror = value } } view { TextField("x", bind value) Button("m", onPress: m) } }
component A() { state password = "" view { TextField("P", bind password, kind: "password") Inner(value: bind password) } }`, []],
}

const eachNode = (node, visit) => {
  if (!node || typeof node !== 'object') return
  visit(node)
  for (const child of Array.isArray(node) ? node : Object.values(node)) eachNode(child, visit)
}
for (const [name, [source, events]] of Object.entries(cases))
  test('secret text stays hidden as it moves: ' + name, async () => {
    const ir = compile(source)
    const debug = createDebugSession({}, ir, {
      actions: new Proxy({}, { get: () => async (args) => ({ ok: true, value: Object.values(args)[0] }) }),
      store: { read: () => undefined, write: async () => {} }
    })
    const stop = debug.session.m.subscribe(() => {})
    // Fill every secret field, then every one that a child shows afterwards.
    const fill = (kind, value) => {
      for (const instance of debug.session.active.values())
        eachNode(instance.getSnapshot().view, (node) => {
          if (node.kind === kind && node.args?.value?.path) instance.bind(node.args.value.path, value)
        })
    }
    fill('TextField', canary)
    for (const event of events) {
      if (event === 'ROW') fill('Slider', 5)
      else if (event === 'FILL') fill('TextField', canary)
      else await debug.session.m.dispatch(...[event].flat())
    }
    await new Promise((done) => setTimeout(done, 20))
    const live = [...debug.session.active.values()].map((instance) => instance.getSnapshot())
    const real = JSON.stringify(live.map(({ state, derived }) => [state, derived]))
    assert.ok(forms.some((form) => real.includes(form)), 'the text never arrived: ' + real)
    const shown = JSON.stringify([
      debug.history,
      debug.inspect(),
      live.map((snapshot) => debug.inspectSnapshot(snapshot))
    ])
    for (const form of forms) assert.ok(!shown.includes(form), form + ' in ' + shown)
    stop()
    debug.dispose()
  })

test('fields for credentials, sign-in codes and cards are secret, and other fields are not', () => {
  const field = (rest) =>
    names(`component A() { state v = "" state other = "" view { TextField("V", bind v${rest}) TextField("O", bind other) } }`).A
  for (const hint of ['new-password', 'one-time-code', 'cc-number', 'section-pay billing CC-CSC', 'cc-exp'])
    assert.equal(field(`, autofill: "${hint}"`), 'v', hint)
  for (const rest of ['', ', kind: "email"', ', autofill: "name"', ', autofill: "cc-name"', ', kind: "tel"'])
    assert.equal(field(rest), '', rest)
  // A hint that is worked out while running could be any of them.
  assert.equal(
    names('component A(hint: String) { state v = "" view { TextField("V", bind v, autofill: hint) } }').A,
    'v'
  )
})

test('a field marked sensitive is secret, whatever kind of field it is', () => {
  const field = (rest) =>
    names(`component A(flag: Bool = true) { state v = "" state other = "" view { TextField("V", bind v${rest}) TextField("O", bind other) } }`).A
  for (const rest of [', sensitive: true', ', sensitive: true, kind: "email"', ', sensitive: true, lines: 3'])
    assert.equal(field(rest), 'v', rest)
  assert.equal(field(', sensitive: false'), '')
  // The mark can hide more, never less.
  assert.equal(field(', sensitive: false, kind: "password"'), 'v')
  // The tools decide from the program alone, so the mark cannot be computed.
  const broken = (rest) => {
    try {
      field(rest)
      return 'ok'
    } catch (error) {
      return error.code
    }
  }
  assert.equal(broken(', sensitive: flag'), 'E0416')
  assert.equal(broken(', sensitive: "yes"'), 'E0301')
})

test('text from a field marked sensitive stays out of history and the inspector', async () => {
  const ir = compile(`record Patient { id: String, note: String }
component A() {
  state member = ""
  state note = ""
  state saved: List<Patient> = []
  let label = "ID {member.upper()}"
  action keep() { edit { saved = saved.append(Patient(member, note)) } }
  view {
    TextField("Member ID", bind member, sensitive: true)
    TextField("Note", bind note)
    Button("Keep", onPress: keep)
    Text(label)
  }
}`)
  const debug = createDebugSession({}, ir, {})
  const m = debug.session.m
  const stop = m.subscribe(() => {})
  m.bind('member', canary)
  m.bind('note', 'follow up Tuesday')
  await m.dispatch('keep')
  const real = JSON.stringify(m.getSnapshot().state)
  assert.ok(real.includes(canary))
  const shown = JSON.stringify([debug.history, debug.inspect(), debug.inspectSnapshot(m.getSnapshot())])
  for (const form of forms) assert.ok(!shown.includes(form), form)
  // A field that was not marked, and holds no secret text, stays readable.
  assert.match(shown, /follow up Tuesday/)
  // On the page the mark changes nothing. Only a password field hides what is typed.
  const drawn = m.getSnapshot().view[0].args
  assert.equal(drawn.value.value, canary)
  assert.equal(drawn.kind, undefined)
  stop()
  debug.dispose()
})

test('marking a field adds nothing to what a production page loads', () => {
  const page = (rest) =>
    emitReact(compile(`component Form(){state s="" view{TextField("Name",bind s${rest}) Text(s)}}`))
  const plain = page('')
  const marked = page(',sensitive:true')
  assert.doesNotMatch(marked, /function createTextInput\(/)
  assert.ok(marked.length - plain.length < 200, String(marked.length - plain.length))
})
