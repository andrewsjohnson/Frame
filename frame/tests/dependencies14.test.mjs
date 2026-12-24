import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  compile,
  compileProject,
  complete,
  componentCatalog,
  createResourceCache,
  formatFrame,
  mount,
  splitProgram
} from '../src/index.mjs'
import { favoritesHost } from '../examples/favorites/host.mjs'
import { buildFavorites } from '../examples/favorites/build.mjs'

const source = readFileSync(new URL('../examples/favorites/Favorites.frame', import.meta.url), 'utf8')
const ir = splitProgram(compile(source)).client
const key = 'dex.detail(id: choice.id)'
const tick = () => new Promise((done) => setImmediate(done))
const detail = (m) => m.getSnapshot().resources.detail.value.values[0]
const shelf = (m) => m.getSnapshot().resources.saved.value.values[0]
const props = (id, refuse = false) => ({ id, name: 'Entry ' + id, refuse })

function fixture(t, host = favoritesHost(() => {}), program = ir) {
  const resourceCache = createResourceCache()
  const scheduled = new Set()
  const resourceClock = {
    setTimeout(fn, ms) {
      assert.equal(ms, 0)
      scheduled.add(fn)
      queueMicrotask(() => {
        if (scheduled.delete(fn)) fn()
      })
      return fn
    },
    clearTimeout(fn) {
      scheduled.delete(fn)
    }
  }
  function open(name, inputs, extra) {
    const m = mount(program, { ...host, resourceCache, resourceClock, name, props: inputs, ...extra })
    t.after(() => m.dispose())
    return m
  }
  return {
    resourceCache,
    open,
    card: (id, extra) => open('Species', props(id), extra),
    list: () => open('Favorites', {})
  }
}

test('checked dependencies survive formatting, IR serialization, client splitting and the offline builder', () => {
  for (const program of [
    ir,
    compile(formatFrame(source)),
    JSON.parse(JSON.stringify(compile(source.replace('id: choice.id', 'choice.id'))))
  ]) {
    assert.equal(program.version, 17)
    const save = program.sources.find((s) => s.mutation)
    assert.deepEqual(save.invalidates, ['dex.detail', 'dex.favorites'])
    assert.deepEqual(save.invalidationKeys, [[['id', ['choice', 'id']]], null])
    assert.equal(save.invalidationSites, undefined)
    const contract = componentCatalog(program).contracts.find((c) => c.kind === 'write')
    assert.deepEqual(contract.invalidationKeys, { 'dex.detail': { id: 'choice.id' } })
  }
  const old = compile(source.replace(key, 'dex.detail'))
  assert.equal(old.sources.find((s) => s.mutation).invalidationKeys, undefined)
  assert.ok(old.version < 17)
  const html = buildFavorites()
  assert.match(html, /Pokémon favorites/)
  assert.doesNotMatch(html, /<script[^>]+src=/i)
})

test('keys require a complete, typed, public read and scalar paths from the write input', () => {
  for (const [replace, code] of [
    ['dex.detail()', 'E0302'],
    ['dex.detail(foo: choice.id)', 'E0302'],
    ['dex.detail(choice.id, id: choice.id)', 'E0302'],
    ['dex.detail(choice.starred)', 'E0301'],
    ['dex.detail(choice.missing)', 'E0204'],
    ['dex.detail(choice)', 'E1202'],
    ['dex.detail(local)', 'E1202'],
    ['dex.detail(choice.id + 1)', 'E1202'],
    ['dex.detail(25)', 'E1202'],
    ['dex.detail(choice.id), dex.detail', 'E1202'],
    ['dex.save(choice)', 'E1202']
  ])
    assert.throws(() => compile(source.replace(key, replace)), { code }, replace)
  assert.throws(() => compile(source.replace('source dex.detail', 'server source dex.detail')), {
    code: 'E1202'
  })
})

test('module aliases resolve to one host contract, incompatible dependency declarations conflict', () => {
  const files = {
    'Read.frame': 'export source dex.detail(id:Int)->Bool',
    'Save.frame':
      'import { dex.detail as fetch } from "./Read" export server action dex.save(id:Int, other:Int)->Bool invalidates fetch(id:)',
    'App.frame': 'import { dex.save } from "./Save" component App(){ view{} }'
  }
  const save = compileProject(files, 'App.frame').sources.find((s) => s.mutation)
  assert.deepEqual(save.invalidates, ['dex.detail'])
  assert.deepEqual(save.invalidationKeys, [[['id', ['id']]]])
  files['App.frame'] = 'import { dex.save as saveAgain } from "./Again" ' + files['App.frame']
  files['Again.frame'] = files['Save.frame'].replace('fetch(id:)', 'fetch(id: other)')
  assert.throws(() => compileProject(files, 'App.frame'), { code: 'E0907' })
})

test('editor skips already targeted reads on either side of a new dependency', () => {
  const prefix =
    'source a(id:Int, star:Bool)->Int\nsource b()->Int\nserver action save(id:Int, star:Bool)->Bool invalidates '
  for (const s of ['a(id, star), ^', '^, a(id, star)']) {
    const marked = prefix + s
    const results = complete(marked.replace('^', ''), marked.indexOf('^'), { explicit: true })
    assert.deepEqual(
      results.items.map((i) => i.name),
      ['b']
    )
  }
})

test('key completion offers paths from the action, excluding expressions and incompatible fields', () => {
  const start = source.slice(0, source.indexOf('choice.id'))
  function suggestions(path) {
    const text = start + path
    return complete(text, text.length, { explicit: true }).items.map((i) => i.text)
  }
  assert.deepEqual(suggestions(''), ['choice.'])
  assert.deepEqual(suggestions('choice.'), ['id'])
})

test('one star refreshes one detail, its peer and the list while refusing a change rolls back', async (t) => {
  const waits = []
  const h = fixture(
    t,
    favoritesHost(() => new Promise((resolve) => waits.push(resolve)))
  )
  const selected = h.card(25),
    peer = h.card(25),
    other = h.card(1),
    list = h.list()
  const account = h.card(
    25,
    favoritesHost(() => {})
  )
  await tick()
  const initial = detail(other),
    separate = detail(account)
  assert.deepEqual(detail(selected), { starred: false, reads: 1 })
  const accepted = selected.dispatch('toggle')
  assert.equal(selected.getSnapshot().state.starred, true)
  assert.equal(selected.getConfirmedState().starred, false)
  assert.deepEqual(shelf(list), { names: [], reads: 1 })
  waits.shift()()
  assert.equal(await accepted, true)
  await tick()
  assert.deepEqual(shelf(list), { names: ['Pikachu'], reads: 2 })
  assert.deepEqual(detail(selected), { starred: true, reads: 2 })
  assert.deepEqual(detail(peer), detail(selected))
  assert.equal(detail(other), initial)
  assert.equal(detail(account), separate)
  selected.setProps(props(25, true))
  const rejected = selected.dispatch('toggle')
  assert.equal(selected.getSnapshot().state.starred, false)
  waits.shift()()
  assert.equal(await rejected, false)
  await tick()
  assert.equal(selected.getSnapshot().state.starred, true)
  assert.match(selected.getSnapshot().status.toggle.error, /restored/)
  assert.deepEqual(shelf(list), { names: ['Pikachu'], reads: 2 })
  assert.deepEqual(detail(selected), { starred: true, reads: 2 })
  assert.equal(detail(other), initial)
})

test('a superseded success refreshes the captured ID, a late refusal cannot revert a newer success', async (t) => {
  const saves = []
  const host = favoritesHost()
  host.actions['dex.save'] = (args) => new Promise((resolve) => saves.push({ ...args, resolve }))
  const h = fixture(t, host)
  const writer = h.card(25),
    first = h.card(25),
    second = h.card(1),
    unrelated = h.card(133),
    list = h.list()
  await tick()
  const p1 = writer.dispatch('toggle')
  writer.setProps(props(1))
  const p2 = writer.dispatch('toggle')
  assert.deepEqual(
    saves.map(({ choice }) => choice.id),
    [25, 1]
  )
  saves[1].resolve({ ok: true, value: false })
  assert.equal(await p2, true)
  await tick()
  assert.deepEqual([detail(first).reads, detail(second).reads, shelf(list).reads], [1, 2, 2])
  saves[0].resolve({ ok: true, value: true })
  assert.equal(await p1, true)
  await tick()
  assert.equal(writer.getSnapshot().state.starred, false)
  assert.deepEqual([detail(first).reads, detail(second).reads, shelf(list).reads], [2, 2, 3])

  const p3 = writer.dispatch('toggle'),
    p4 = writer.dispatch('toggle')
  saves[3].resolve({ ok: true, value: true })
  assert.equal(await p4, true)
  saves[2].resolve({ ok: false, failure: { tag: 'Rejected', values: [] } })
  assert.equal(await p3, false)
  await tick()
  assert.equal(writer.getSnapshot().state.starred, true)
  assert.deepEqual(writer.getSnapshot().status.toggle, { pending: false, error: null })
  assert.deepEqual(
    [detail(first).reads, detail(second).reads, detail(unrelated).reads, shelf(list).reads],
    [2, 3, 1, 4]
  )
})

test('a targeted read is retired even if its provider ignores abort, other reads continue', async (t) => {
  const requests = []
  const host = favoritesHost(() => {})
  host.sources['dex.detail'] = ({ id }, { signal }) =>
    new Promise((resolve) => requests.push({ id, signal, resolve }))
  const h = fixture(t, host)
  const selected = h.card(25),
    other = h.card(1)
  await tick()
  assert.equal(await selected.dispatch('toggle'), true)
  await tick()
  assert.deepEqual(
    requests.map((r) => [r.id, r.signal.aborted]),
    [
      [25, true],
      [1, false],
      [25, false]
    ]
  )
  requests[2].resolve({ starred: true, reads: 2 })
  requests[1].resolve({ starred: false, reads: 1 })
  await tick()
  requests[0].resolve({ starred: false, reads: 1 })
  await tick()
  assert.deepEqual(detail(selected), { starred: true, reads: 2 })
  assert.deepEqual(detail(other), { starred: false, reads: 1 })
  const cached = h.card(25)
  await tick()
  assert.deepEqual(detail(cached), { starred: true, reads: 2 })
  assert.equal(requests.length, 3)
})

test('an inactive entry expires and a pending render cannot prime old data after a save', async (t) => {
  const waits = []
  const h = fixture(
    t,
    favoritesHost(() => new Promise((resolve) => waits.push(resolve)))
  )
  const writer = h.card(25),
    other = h.card(1)
  await tick()
  const pending = writer.dispatch('toggle')
  writer.setProps(props(1))
  await tick()
  const hit = h.card(25, { deferResources: true })
  const seed = {
    source: 'dex.detail',
    args: { id: 25 },
    contract: ir.components.find((c) => c.name === 'Species').fields.find((f) => f.name === 'detail')
      .contract,
    value: { tag: 'Ready', values: [{ starred: false, reads: 10 }] }
  }
  const server = h.card(25, { deferResources: true, initialResources: [seed] })
  const unaffected = h.card(1, { deferResources: true })
  assert.equal(detail(server).reads, 10)
  waits.shift()()
  assert.equal(await pending, true)
  await tick()
  assert.equal(h.resourceCache.size, 1)
  hit.activate()
  server.activate()
  unaffected.activate()
  assert.ok(hit.getSnapshot().resources.detail.refreshing)
  assert.ok(server.getSnapshot().resources.detail.refreshing)
  assert.equal(unaffected.getSnapshot().resources.detail.refreshing, false)
  await tick()
  assert.deepEqual(detail(server), { starred: true, reads: 2 })
  assert.deepEqual(detail(hit), detail(server))
  assert.deepEqual(detail(unaffected), detail(other))
  assert.equal(detail(other).reads, 1)
})

test('all labels are compared by value, including false and punctuated strings, for cached and local reads', async (t) => {
  const text = `
    source api.detail(id:Int, lang:String, selected:Bool)->Int
    server action api.save(id:Int, language:String, flag:Bool)->Bool
        invalidates api.detail(lang: language, selected: flag, id:)
    client component Reader(id:Int, lang:String, selected:Bool) {
      resource detail = api.detail(id, lang, selected).cacheFor(5min).staleAfter(1min).latest()
      action save(){ try await api.save(id, lang, selected) }
      view {}
    }`
  for (const policy of ['', '.cacheFor(5min).staleAfter(1min)']) {
    const program = compile(text.replace('.cacheFor(5min).staleAfter(1min)', policy))
    assert.deepEqual(program.sources[1].invalidationKeys, [
      [
        ['id', ['id']],
        ['lang', ['language']],
        ['selected', ['flag']]
      ]
    ])
    let n = 0
    const host = {
      sources: { 'api.detail': () => ++n },
      actions: { 'api.save': () => ({ ok: true, value: false }) }
    }
    const h = fixture(t, host, program)
    const input = { id: 1, lang: 'x,"[]👒', selected: false }
    const readers = [{}, { selected: true }, { id: 11 }, { lang: input.lang + 'a' }].map((patch) =>
      h.open('Reader', { ...input, ...patch })
    )
    await tick()
    assert.equal(n, 4)
    assert.equal(await readers[0].dispatch('save'), true)
    await tick()
    assert.equal(n, 5)
    assert.deepEqual(readers.map(detail), [5, 2, 3, 4])
  }
})

test('navigating while a save is pending refreshes only the original detail and list with Direct requested', async (t) => {
  const routed = source.replace(
    '    state refuse = false',
    `
    state refuse = false
    state screen: Screen = Browse
    state selected = 1
    destination screen(selected) recover Invalid
    action starSelected() {
        let request = Choice(id: selected, starred: true, refuse:)
        let accepted = try await dex.save(request) recover {
            Rejected => fail "Save refused."
        }
    }
  `
  )
  const { destinationCodec } = await import('../src/navigation.mjs')
  const { emitReact } = await import('../src/web.mjs')
  const program = splitProgram(compile('type Screen = Browse | Invalid\n' + routed)).client
  const emitted = emitReact(program, { direct: true })
  assert.match(emitted, /function destinationCodec\(/)
  assert.doesNotMatch(emitted, /function DirectFrame\(/)
  const codec = destinationCodec(program)
  const waits = []
  const h = fixture(
    t,
    favoritesHost(() => new Promise((done) => waits.push(done))),
    program
  )
  const list = h.list(),
    original = h.card(25),
    other = h.card(133)
  await tick()
  list.restoreDestination(codec.read('#/browse?selected=25'))
  const pending = list.dispatch('starSelected')
  list.restoreDestination(codec.read('#/browse?selected=133'))
  waits.shift()()
  assert.equal(await pending, true)
  await tick()
  assert.deepEqual(detail(original), { starred: true, reads: 2 })
  assert.deepEqual(detail(other), { starred: false, reads: 1 })
  assert.deepEqual(shelf(list), { names: ['Pikachu'], reads: 2 })
  assert.equal(list.getSnapshot().state.selected, 133)
})
