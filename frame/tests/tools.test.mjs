import test from 'node:test'
import { Script } from 'node:vm'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { compile, complete, diagnostics, createDebugSession } from '../src/index.mjs'
const example = (name) =>
  readFileSync(new URL('../examples/' + name + '.frame', import.meta.url), 'utf8')
function at(source, opts = {}) {
  const offset = source.indexOf('^')
  assert.ok(offset >= 0)
  return complete(source.replace('^', ''), offset, { explicit: true, ...opts })
}
function sample(name, old, replacement) {
  const src = example(name)
  const ir = compile(src)
  const result = at(src.replace(old, replacement), { ir })
  return { ...result, names: result.items.map((i) => i.name) }
}
function apply(source, result, name) {
  const item = result.items.find((i) => i.name === name)
  const updated = source.slice(0, result.from) + item.text + source.slice(result.to)
  return { updated, selection: item.text.slice(...item.select) }
}

test('view completion chooses a visible action, selects label and inserts valid code', () => {
  const src = 'component A(){action tap(){} view{ Bu }}'
  const c = complete(src, src.indexOf('Bu') + 2)
  assert.equal(c.items[0].name, 'Button')
  const { updated, selection } = apply(src, c, 'Button')
  assert.equal(selection, 'Press')
  assert.match(updated, /onPress: tap/)
  compile(updated)
})
test('completion replaces the rest of an existing name and keeps arguments', () => {
  const src = example('Scratch').replace('Title', 'Ttile')
  const c = complete(src, src.indexOf('Ttile') + 1)
  assert.equal(apply(src, c, 'Title').updated, example('Scratch'))
})
test('autocomplete sees nested fields, child props and keyed row scope', () => {
  assert.deepEqual(sample('Gallery', 'print.title', 'print.^').names.sort(), ['id', 'ink', 'title'])
  assert.deepEqual(sample('Gallery', 'print.id {', 'print.^ {').names.sort(), ['id', 'ink', 'title'])
  assert.deepEqual(sample('Trails', 'draft.ink', 'draft.^').names.sort(), ['ink', 'trails'])
  assert.deepEqual(sample('Trails', 'save.pending', 'save.p^').names, ['pending'])
  const record = at('record B{key:Int} record A{item:B} component Main(a:A){view{ Text("{a.item.^}") }}')
  assert.equal(record.items[0].name, 'key')
})
test('model members are filtered by action slots', () => {
  const c = sample('Models', 'home.score(1)', 'home.^')
  assert.deepEqual(c.names.sort(), ['reset', 'score'])
  assert.deepEqual(c.items.find((i) => i.name === 'score').select, [6, 6])
})
test('parameter help gives named arguments and their signature', () => {
  const c = sample('Counter', 'onPress: increment', 'onP^')
  assert.equal(c.parameter, 'onPress')
  assert.equal(c.items[0].text, 'onPress: ')
  assert.ok(c.signature.includes('enabled: Bool?'))
  const after = sample('Counter', 'onPress: increment', 'onPress: ^')
  assert.deepEqual(after.names.sort(), ['increment', 'reset'])
  assert.deepEqual(sample('Counter', 'enabled: count', 'en^').names, ['enabled'])
})
test('typed binding suggestions omit incompatible state, inputs and derived fields', () => {
  const c = at(
    'component Editor(input:Int=9){state enabled=true state n=1 let twice=n*2 view{Slider("N", bind ^, 1..10)}}'
  )
  assert.deepEqual(
    c.items.map((i) => i.name),
    ['n']
  )
})
test('comments and strings stay silent, interpolation suggests locals', () => {
  assert.equal(at('component C(){ view { // Bu^\n }}').items.length, 0)
  assert.equal(at('component C(){ view { Text("Bu^") }}').items.length, 0)
  assert.equal(sample('Counter', '{twice}', '{twi^}').items[0].detail, 'Int')
})
test('completion tolerates a new file and incomplete expressions', () => {
  assert.equal(at('comp^').items[0].name, 'component')
  assert.equal(at('component A(){ state item: Lis^').items[0].text, 'List<Int>')
  assert.equal(at('component A(){ view { Tex^').items[0].name, 'Text')
  assert.equal(at('component A(){state n=5 action go(){edit{n^').items[0].name, 'n')
  assert.equal(at('component C(){ action save() !{Sto^').items[0].name, 'Storage')
})
test('users can complete constructors and missing match arms', () => {
  const c = sample('Gallery', 'Picked(name) => Text("Selected · {name}")', 'Pic^')
  assert.equal(c.items[0].text, 'Picked(value) => ')
})
test('symbols from a different component stay out of the current scope', () => {
  const c = at('component A(){state secret=3 view{}} component B(){state title="hello" view{Text(ti^)}}')
  assert.deepEqual(
    c.items.filter((x) => x.kind === 'state').map((x) => x.name),
    ['title']
  )
})
test('diagnostics identify distinct errors after length-changing fixes', () => {
  const input = 'component App(){view{\n   Ttle("abc")\n   Txet("ok")\n}}'
  const issues = diagnostics(input)
  assert.deepEqual(
    issues.map((i) => [input.slice(i.at, i.end), i.line, i.column, i.fix.text]),
    [
      ['Ttle', 2, 4, 'Title'],
      ['Txet', 3, 4, 'Text']
    ]
  )
  let fixed = input
  for (const { at, end, fix } of issues.reverse())
    fixed = fixed.slice(0, at) + fix.text + fixed.slice(end)
  assert.deepEqual(diagnostics(fixed), [])
})
test('spelling fix for an interpolated name and for a field edits only that token', () => {
  for (const [file, a, b, key] of [
    ['Counter', '{count}', '{coutn}', 'count'],
    ['Trails', 'draft.ink', 'draft.ikn', 'ink'],
    ['Counter', 'onPress', 'onPres', 'onPress']
  ]) {
    const original = example(file),
      text = original.replace(a, b)
    const [d] = diagnostics(text, { ir: compile(original) })
    assert.equal(d.fix?.text, key)
    assert.equal(text.slice(0, d.at) + d.fix.text + text.slice(d.end), original)
  }
})
test('type errors report the affected initializer, without guessing a replacement', () => {
  const src = 'component C(){ state enabled:Bool = 321 view{} }'
  const [e] = diagnostics(src)
  assert.equal(e.code, 'E0301')
  assert.equal(src.slice(e.at, e.end), '321')
  assert.equal(e.fix, undefined)
})
test('ambiguous misspellings do not get a fix', () => {
  const [d] = diagnostics('component C(){state red=1 state rid=2 let n=rad view{}}')
  assert.equal(d.code, 'E0202')
  assert.equal(d.fix, undefined)
})
test('end of file diagnostics give a safe insertion point', () => {
  const src = 'component C(){view{'
  const [e] = diagnostics(src)
  assert.deepEqual([e.at, e.end, e.fix?.text], [src.length, src.length, '}'])
})
test('malformed edits on every sample do not crash the tools', () => {
  for (const name of [
    'Counter',
    'Trails',
    'Gallery',
    'Components',
    'Models',
    'Exposure',
    'Scratch',
    'Tasks',
    'Search',
    'Styles',
    'Chains',
    'Studio',
    'Server',
    'Rename'
  ]) {
    const src = example(name)
    const ir = compile(src)
    for (let pos = 0; pos < src.length; pos += 17) {
      const prefix = src.slice(0, pos)
      complete(prefix, prefix.length, { ir, explicit: true })
      diagnostics(prefix, { ir })
    }
  }
})

const debug = (name, options) => createDebugSession({}, compile(example(name)), options)
const cards = (d) =>
  [...d.session.active.values()]
    .slice(1)
    .map((m) => [m.getSnapshot().props.print.title, m.getSnapshot().state.density])
test('time travel restores values, recomputes derived data and retires the old instance', async () => {
  const d = debug('Counter')
  const initial = d.session.m
  initial.bind('step', 4)
  await initial.dispatch('increment')
  assert.equal(d.history.steps.length, 3)
  assert.deepEqual(d.history.steps[2].changes, [{ name: 'count', before: 0, after: 4 }])
  d.seek(1)
  assert.equal(d.session.m.getSnapshot().state.step, 4)
  assert.equal(d.session.m.getSnapshot().derived.twice, 0)
  assert.equal(await initial.dispatch('increment'), false)
  d.seek(2)
  assert.equal(d.session.m.getSnapshot().derived.twice, 8)
  assert.equal(d.history.steps.length, 3)
  d.dispose()
  assert.throws(() => d.seek(1), /closed/)
})
test('keyed children and parent actions can rewind and follow two different branches', async () => {
  const d = debug('Gallery')
  const first = [...d.session.active.values()][1]
  first.bind('density', 106)
  await first.dispatch('pick')
  await d.session.m.dispatch('reorder')
  assert.equal(d.history.steps[1].component, 'Card · Tidal')
  d.seek(2)
  assert.deepEqual(cards(d)[0], ['Tidal', 106])
  await d.session.m.dispatch('cycle')
  assert.equal(d.history.branches.length, 2)
  assert.equal(d.history.branch, 1)
  assert.deepEqual(
    d.history.steps.map((e) => e.id),
    [0, 1, 2, 4]
  )
  d.seek(3, 0)
  assert.deepEqual(cards(d), [
    ['Ember', 48],
    ['Orbit', 48],
    ['Tidal', 106]
  ])
  assert.equal(d.session.m.getSnapshot().view[1].args.text, 'Selected · Tidal')
  d.seek(4, 1)
  assert.deepEqual(cards(d), [
    ['Orbit', 48],
    ['Ember', 48],
    ['Tidal', 106]
  ])
  await [...d.session.active.values()][1].dispatch('pick')
  assert.equal(d.session.m.getSnapshot().view[1].args.text, 'Selected · Orbit')
  d.seek(0)
  assert.equal(d.session.m.getSnapshot().state.focus.tag, 'Browsing')
  assert.deepEqual(cards(d)[0], ['Tidal', 48])
})
test('a continuous slider drag coalesces, independent gestures stay separate', () => {
  const d = debug('Counter'),
    m = d.session.m
  const drag = Symbol()
  for (let i = 2; i <= 8; i++) m.bind('step', i, drag)
  assert.deepEqual(d.history.steps[1].changes, [{ name: 'step', before: 1, after: 8 }])
  m.bind('step', 9, Symbol())
  m.bind('step', 9)
  assert.equal(d.history.steps.length, 3)
  d.seek(1)
  assert.equal(d.session.m.getSnapshot().state.step, 8)
})
test('time travel blocks pending work and never replays successful I/O', async () => {
  let finish,
    writes = 0
  const d = debug('Trails', {
    store: {
      write() {
        writes++
        return new Promise((resolve) => {
          finish = resolve
        })
      }
    }
  })
  const p = d.session.m.dispatch('save')
  assert.ok(d.history.busy)
  assert.throws(() => d.seek(0), /pending/)
  d.session.m.bind('draft.ink', '#ff8878')
  finish()
  await p
  assert.equal(d.history.busy, false)
  assert.equal(d.history.steps.length, 3)
  assert.equal(d.history.steps[1].changes[0].name, 'draft.ink')
  const saved = d.session.m.getSnapshot().state.saved
  d.seek(0)
  assert.equal(d.session.m.getSnapshot().state.saved.ink, '#ae9aff')
  d.seek(2)
  assert.equal(d.session.m.getSnapshot().status.save.pending, false)
  assert.deepEqual(d.session.m.getSnapshot().state.saved, saved)
  assert.equal(writes, 1)
})
test('a failed edit does not add a phantom history entry', async () => {
  const d = createDebugSession({}, compile('component A(){state n=1 action fail(){edit{n=1/0}} view{}}'))
  await assert.rejects(d.session.m.dispatch('fail'), /Division/)
  assert.equal(d.history.steps.length, 1)
})
test('retention is global and rejects expired IDs, including after branching', async () => {
  const d = debug('Counter', { limit: 4 })
  const add = () => d.session.m.dispatch('increment')
  await add()
  await add()
  d.seek(1)
  await add()
  await add()
  assert.equal(d.history.size, 4)
  assert.deepEqual(
    d.history.branches.map((x) => x.tip),
    [2, 4]
  )
  assert.throws(() => d.seek(0), RangeError)
  await add()
  await add()
  assert.deepEqual(
    d.history.branches.map((x) => x.tip),
    [6]
  )
  assert.deepEqual(
    d.history.steps.map((x) => x.id),
    [3, 4, 5, 6]
  )
  d.seek(3)
  assert.equal(d.session.m.getSnapshot().state.count, 2)
})
test('removing a keyed instance, then rewinding, brings back its own state', async () => {
  const d = debug('Components')
  const guest = [...d.session.active.values()].at(-1)
  await guest.dispatch('point')
  d.session.m.bind('showGuest', false)
  d.seek(1)
  assert.equal([...d.session.active.values()].at(-1).getSnapshot().state.score, 1)
  d.seek(2)
  assert.equal(d.session.active.size, 3)
})

test('offline playground includes the editor, history and inline resources', async () => {
  const html = readFileSync(new URL('../demo/Playground.html', import.meta.url), 'utf8')
  assert.doesNotMatch(html, /<(?:script|link)\b[^>]*(?:src|href)="(?:http|\.\/)/)
  assert.match(html, /Run race/)
  assert.match(html, /Hold writes/)
  assert.match(html, /server action catalog\.rename/)
  assert.match(html, /History position/)
  assert.match(html, /Frame source/)
  assert.match(html, /Show suggestions/)
  const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  assert.ok(html.includes('<title>Frame ' + version + ' · Playground</title>'))
  assert.ok(html.includes('Frame ' + version + '"'), 'The editor must report the SDK version too')
  assert.match(html, /Format source/)
  assert.match(html, /Format test source/)
  assert.match(html, /transit\.arrival/)
  assert.match(html, /Cancel during a retry delay/)
  assert.match(html, /Open Tidepress/)
  assert.match(html, /Run Tidepress tests/)
  assert.match(html, /Tidepress live preview/)
  assert.match(html, /stub react/)
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/gi)]
  assert.equal(scripts.length, 1)

  new Script(scripts[0][1])
})

test('multi-field transactions record one event per edit block and expose the source location', async () => {
  const src = 'component Main(){state x=0 state y=true action go(){edit{x=2 y=false}} view{}}'
  const d = createDebugSession({}, compile(src))
  await d.session.m.dispatch('go')
  assert.equal(d.history.steps.length, 2)
  const step = d.history.steps[1]
  assert.equal(src.slice(step.at, step.at + 6), 'action')
  assert.deepEqual(
    step.changes.map((x) => x.name),
    ['x', 'y']
  )
  d.seek(0)
  assert.deepEqual(d.session.m.getSnapshot().state, { x: 0, y: true })
})
