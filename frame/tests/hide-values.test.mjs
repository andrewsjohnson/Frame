import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { compile, createDebugSession } from '../src/index.mjs'
import { createViteComponent, updateFrameModule } from '../src/vite-client.mjs'
import frame from '../vite/index.mjs'

// Nothing here is typed into a secret field. It arrives from a server, sits in
// state, or is passed to a child, which is what the ordinary rule leaves shown.
const ward = (
  label = 'noted'
) => `record Patient { id: Int, name: String, diabetic: Bool, allergy: String?, tags: List<String> }
source clinic.patients(ward: String) -> List<Patient>
server action clinic.rename(id: Int, name: String) -> Patient
component Bed(patient: Patient) {
    state seen = false
    action look() { edit { seen = true } }
    view { Button(patient.name, onPress: look) }
}
component Ward(unit: String = "Maple wing") {
    state featured = Patient(id: 31, name: "Cy Vale", diabetic: true, allergy: none, tags: ["night"])
    state picked: Int? = none
    state note = ""
    state rows: List<Patient> = [Patient(id: 44, name: "Di Roe", diabetic: false, allergy: none, tags: [])]
    resource patients = clinic.patients(unit)
    let label = "{note} ${label}"
    action pick(id: Int) {
        edit { picked = id }
    }
    action rename(id: Int, name: String) {
        let done = try await clinic.rename(id, name)
        edit { featured = done }
    }
    view {
        TextField("Note", bind note)
        Text(label)
        Bed(patient: featured)
        for row in rows key row.id { TextField("Name", bind row.name) }
        match patients {
            Loading => Spinner("Loading")
            Failed(message) => ErrorText(message)
            Ready(items) => { for p in items key p.id { Button(p.name, onPress: pick(p.id)) } }
        }
    }
}`
const people = [
  { id: 7, name: 'Ada Marsh', diabetic: true, allergy: 'penicillin', tags: ['ward 3'] },
  { id: 9, name: 'Bo Lind', diabetic: false, allergy: null, tags: [] }
]
// Every value in play. None may reach a display while values are hidden.
// A step's own flags, such as pending, are not values and stay as they are.
const secrets = [
  'Ada Marsh',
  'Bo Lind',
  'penicillin',
  'ward 3',
  'Cy Vale',
  'night',
  'Di Roe',
  'Dee Rowe',
  'Maple wing',
  'call the family',
  'No such patient',
  'Renamed',
  '"picked":7',
  '"picked": 7',
  '"diabetic"',
  '"seen":true',
  '"seen": true',
  '[44]'
]
const hosts = {
  sources: { 'clinic.patients': async () => people },
  actions: {
    'clinic.rename': async () => {
      throw Error('No such patient Renamed')
    }
  }
}
const wait = () => new Promise((done) => setTimeout(done, 15))
async function session(options) {
  const ir = compile(ward())
  const debug = createDebugSession({}, ir, { ...hosts, ...options })
  const m = debug.session.m
  await wait()
  m.bind('note', 'call the family')
  await m.dispatch('pick', 7)
  await m.dispatch('rename', 31, 'Renamed').catch(() => {})
  const child = [...debug.session.active].find(([path]) => path !== ir.entry)[1]
  await child.dispatch('look')
  await wait()
  return { ir, debug, m, child }
}
// Everything a tool can put on screen from one session.
const shown = ({ debug, m, child }) =>
  JSON.stringify([
    debug.inspectSnapshot(m.getSnapshot()),
    debug.inspectSnapshot(child.getSnapshot()),
    debug.inspect(),
    debug.history,
    debug.maskHostValue({ sent: people }),
    debug.maskHostValue('Ada Marsh')
  ])

test('an ordinary session shows values that were never typed', async () => {
  const run = await session()
  const text = shown(run)
  for (const value of ['Ada Marsh', 'penicillin', 'Cy Vale', 'call the family', 'Maple wing'])
    assert.ok(text.includes(value), value)
  assert.equal(run.debug.hideValues, false)
  run.debug.dispose()
})

test('hideValues hides every value, and keeps names, types and steps', async () => {
  const run = await session({ hideValues: true })
  const text = shown(run)
  for (const value of secrets) assert.ok(!text.includes(value), value)
  const { debug, m, child } = run
  const root = debug.inspectSnapshot(m.getSnapshot())
  assert.deepEqual(root.types, m.getSnapshot().types)
  assert.deepEqual(root.props, { unit: '••••••' })
  assert.deepEqual(root.state, {
    featured: '••••••',
    picked: '••••••',
    note: '••••••',
    rows: '••••••'
  })
  // A read still says where it stands. Its arguments and its reply do not show.
  assert.deepEqual(root.derived, { patients: { tag: 'Ready', values: ['••••••'] }, label: '••••••' })
  assert.deepEqual(root.resources.patients.args, { ward: '••••••' })
  assert.deepEqual(root.resources.patients.value, { tag: 'Ready', values: ['••••••'] })
  assert.equal(root.resources.patients.refreshing, false)
  assert.deepEqual(root.status.pick, { pending: false, error: null })
  assert.deepEqual(root.status.rename, { pending: false, error: '••••••' })
  assert.deepEqual(debug.inspectSnapshot(child.getSnapshot()).props, { patient: '••••••' })
  assert.deepEqual(debug.inspectSnapshot(child.getSnapshot()).state, { seen: '••••••' })

  const steps = debug.history.steps
  assert.deepEqual(
    steps.map((step) => [step.kind, step.component, step.name]),
    [
      ['initial', 'Ward', 'Initial state'],
      ['resource', 'Ward', 'patients · Ready'],
      ['bind', 'Ward', 'note'],
      ['action', 'Ward', 'pick'],
      ['mutation', 'Ward', 'rename #1 · Sent'],
      ['mutation', 'Ward', 'rename #1 · Rejected'],
      // The label of a child drops the hint read from its inputs.
      ['action', 'Bed', 'look']
    ]
  )
  assert.deepEqual(steps[3].changes, [{ name: 'picked', before: '••••••', after: '••••••' }])
  assert.equal(steps[5].mutation.error, '••••••')
  assert.equal(steps[5].mutation.phase, 'rejected')
  assert.equal(typeof steps[3].at, 'number')
  assert.equal(debug.maskHostValue(null), '••••••')
  // Rewinding still restores the real values. Only their display is hidden.
  debug.seek(steps[2].id)
  assert.equal(debug.session.m.getSnapshot().state.note, 'call the family')
  assert.equal(debug.session.m.getSnapshot().state.picked, null)
  debug.dispose()
})

test('a row key is a value, and is hidden with the rest of the name', async () => {
  const ir = compile(ward())
  const shows = async (hideValues) => {
    const debug = createDebugSession({}, ir, { ...hosts, hideValues })
    const m = debug.session.m
    // The field inside the keyed loop. Its binding carries the row's key.
    const field = m.getSnapshot().view.find((node) => node.id.startsWith('for#'))
    m.bind(field.args.value.path, 'Dee Rowe')
    await wait()
    const step = debug.history.steps.find((item) => item.kind === 'bind')
    debug.dispose()
    return [step.name, step.changes]
  }
  assert.deepEqual(await shows(false), [
    'rows[44].name',
    [{ name: 'rows[44].name', before: 'Di Roe', after: 'Dee Rowe' }]
  ])
  assert.deepEqual(await shows(true), [
    'rows[••••••]',
    [{ name: 'rows[••••••]', before: '••••••', after: '••••••' }]
  ])
})

test('the setting can be switched, and steps already recorded follow it', async () => {
  let told = 0
  const run = await session({ onHistory: () => told++ })
  const { debug } = run
  const open = shown(run)
  const before = told
  debug.hideValues = true
  assert.equal(told, before + 1)
  assert.equal(debug.hideValues, true)
  for (const value of secrets) assert.ok(!shown(run).includes(value), value)
  debug.hideValues = true
  assert.equal(told, before + 1)
  debug.hideValues = false
  assert.equal(shown(run), open)
  assert.throws(() => (debug.hideValues = 'no'), /hideValues must be true or false/)
  assert.equal(debug.hideValues, false)
  debug.dispose()
})

test('a setting that is not true or false is refused, so a slip cannot show values', () => {
  const ir = compile(ward())
  for (const hideValues of ['true', 'false', 1, 0, {}])
    assert.throws(
      () => createDebugSession({}, ir, { ...hosts, hideValues }),
      /hideValues must be true or false/
    )
  assert.throws(() => frame({ hideValues: 'false' }), /hideValues must be true or false/)
  createDebugSession({}, ir, { ...hosts, hideValues: undefined }).dispose()
})

test('the typed-secret rule is unchanged when values are shown', async () => {
  const ir = compile(`component Login() {
    state email = ""
    state secret = ""
    view {
        TextField("Email", bind email)
        TextField("Password", bind secret, kind: "password")
    }
}`)
  const debug = createDebugSession({}, ir)
  debug.session.m.bind('email', 'ada@example.com')
  debug.session.m.bind('secret', 'hunter2')
  const state = () => debug.inspectSnapshot(debug.session.m.getSnapshot()).state
  assert.deepEqual(state(), { email: 'ada@example.com', secret: '••••••' })
  debug.hideValues = true
  assert.deepEqual(state(), { email: '••••••', secret: '••••••' })
  debug.hideValues = false
  assert.deepEqual(state(), { email: 'ada@example.com', secret: '••••••' })
  assert.ok(!JSON.stringify(debug.history).includes('hunter2'))
  debug.dispose()
})

test('the Vite plugin passes the setting to the page, where the host cannot undo it', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'frame-hide-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const file = join(root, 'App.frame')
  writeFileSync(file, ward())
  const build = (options) => {
    const plugin = frame({ types: false, ...options })
    plugin.configResolved({ command: 'serve', root, build: { sourcemap: false } })
    const context = {
      addWatchFile() {},
      error(message) {
        throw Error(message)
      }
    }
    return plugin.transform.call(context, ward(), file, { ssr: false }).code
  }
  // Written after the host's own options, so configure() cannot turn it off.
  assert.match(build({ hideValues: true }), /\.\.\.options,hideValues:true\},true\)/)
  assert.match(build({}), /\.\.\.options\},true\)/)
  assert.match(build({ hideValues: false }), /\.\.\.options\},true\)/)
})

// A document with just enough in it for the in-page inspector.
function fakeDocument() {
  class Node {
    constructor(tag) {
      Object.assign(this, { tag, children: [], attributes: {}, textContent: '', hidden: false })
    }
    setAttribute(name, value) {
      this.attributes[name] = value
      if (name === 'hidden') this.hidden = true
    }
    append(...items) {
      this.children.push(...items)
    }
    attachShadow() {
      return (this.shadow = new Node('#shadow'))
    }
    replaceChildren() {
      this.children = []
    }
    get options() {
      return this.children.map((o) => ({ value: o.attributes.value, textContent: o.textContent }))
    }
    addEventListener() {}
    remove() {
      this.removed = true
    }
  }
  const body = new Node('body')
  return { createElement: (tag) => new Node(tag), body }
}
function mountInPage(document, live, options) {
  const effects = []
  const React = {
    useReducer: () => [0, () => {}],
    useState: (start) => [(React.kept ??= start())],
    useLayoutEffect: (run) => effects.push(run),
    createElement: () => null
  }
  const Frame = createViteComponent(React, live, options, true)
  Frame({})
  const undo = effects.map((run) => run())
  const panel = document.body.children.at(-1).shadow
  const box = panel.children.find((node) => node.tag === 'section')
  const find = (tag) => box.children.find((node) => node.tag === tag)
  return {
    box,
    hide: find('label').children[0],
    text: () => find('output').textContent + '\n' + find('pre').textContent,
    open: () => panel.children.find((node) => node.tag === 'button').onclick(),
    close: () => undo.forEach((stop) => stop?.())
  }
}

test('the in-page inspector has a switch, which survives a hot update', async (t) => {
  const saved = globalThis.document
  globalThis.document = fakeDocument()
  t.after(() => (globalThis.document = saved))
  const live = updateFrameModule(undefined, compile(ward()))
  const page = mountInPage(globalThis.document, live, hosts)
  await wait()
  page.open()
  assert.match(page.text(), /Ada Marsh/)
  assert.match(page.text(), /Cy Vale/)
  assert.equal(page.hide.checked, false)
  assert.equal(page.hide.disabled, false)
  assert.equal(page.box.children.find((node) => node.tag === 'label').children[1], 'Hide values')

  page.hide.checked = true
  page.hide.onchange()
  for (const value of secrets) assert.ok(!page.text().includes(value), value)
  assert.match(page.text(), /"featured": "••••••"/)
  assert.match(page.text(), /patients · Ready|Initial state/)

  // A logic edit starts a new session. It must start hidden.
  live.program = compile(ward('written down'))
  for (const listener of live.listeners) listener()
  await wait()
  assert.equal(page.hide.checked, true)
  for (const value of secrets) assert.ok(!page.text().includes(value), value)

  page.hide.checked = false
  page.hide.onchange()
  assert.match(page.text(), /Cy Vale/)
  page.close()
})

test('a page told to hide values cannot be switched back from the inspector', async (t) => {
  const saved = globalThis.document
  globalThis.document = fakeDocument()
  t.after(() => (globalThis.document = saved))
  const live = updateFrameModule(undefined, compile(ward()))
  const page = mountInPage(globalThis.document, live, { ...hosts, hideValues: true })
  await wait()
  page.open()
  assert.equal(page.hide.checked, true)
  assert.equal(page.hide.disabled, true)
  for (const value of secrets) assert.ok(!page.text().includes(value), value)
  page.hide.checked = false
  page.hide.onchange()
  assert.equal(page.hide.checked, true)
  for (const value of secrets) assert.ok(!page.text().includes(value), value)
  page.close()
})
