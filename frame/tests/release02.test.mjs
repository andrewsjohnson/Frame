import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, mkdtempSync, rmSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { once } from 'node:events'
import { Script } from 'node:vm'
import { execFileSync } from 'node:child_process'
import { compile, mount, createLivePreview, emitWasm, scalarSource, FrameError } from '../src/index.mjs'
import { serve } from '../src/dev.mjs'
import { emitHTML } from '../src/web.mjs'
import { emitC } from '../src/native.mjs'

const example = (n) => readFileSync(new URL('../examples/' + n + '.frame', import.meta.url), 'utf8')
const model = (body, view = '') => 'component App(){' + body + ' view{' + view + '}}'
const option = 'type Choice<T> = Nothing | Some(T) '
const app = (src, options) => mount(compile(src), options)
const preview = (source, prior, options) => createLivePreview({}, compile(source), options, prior)
const cards = (live) =>
  [...live.active.values()].slice(1).map((m) => {
    const { props, state } = m.getSnapshot()
    return [props.print.title, state.density]
  })

test('keyed cards survive a reorder, preserve changed state and accept new defaults', async () => {
  const src = example('Gallery')
  const a = preview(src)
  const tidal = [...a.active.values()][1]
  tidal.bind('density', 87)
  await tidal.dispatch('pick')
  await a.m.dispatch('reorder')
  const b = preview(src.replace('= 48', '= 42').replace('n * 3', 'n * 4'), a)
  a.dispose()
  assert.deepEqual(cards(b), [
    ['Ember', 42],
    ['Orbit', 42],
    ['Tidal', 87]
  ])
  assert.equal(b.m.getSnapshot().view[1].args.text, 'Selected · Tidal')
  assert.equal([...b.active.values()].at(-1).getSnapshot().derived.lines.count, 348)
  await [...b.active.values()][1].dispatch('pick')
  assert.equal(b.m.getSnapshot().view[1].args.text, 'Selected · Ember')
  b.dispose()
})
test('an unrelated new title keeps keyed children at their live sites', () => {
  const src = example('Gallery')
  const a = preview(src)
  ;[...a.active.values()][1].bind('density', 87)
  const b = preview(src.replace('for print in', 'Title("Works") for print in'), a)
  assert.deepEqual(cards(b)[0], ['Tidal', 87])
  a.dispose()
  b.dispose()
})
test('a failed compile or child mount leaves the last preview usable', async () => {
  const source = example('Gallery')
  const a = preview(source)
  const before = a.m.getSnapshot()
  assert.throws(() => preview(source.replace('n * 3', 'n * '), a), FrameError)
  assert.throws(() => preview(source.replace('n * 3', 'n * 0'), a), /1 or more paths/)
  assert.equal(a.m.getSnapshot(), before)
  await a.m.dispatch('cycle')
  assert.equal(a.m.getSnapshot().state.prints[0].title, 'Orbit')
  const b = preview(source, a)
  assert.equal(cards(b)[0][0], 'Orbit')
  a.dispose()
  b.dispose()
})
test('changing a component key or a field type resets only that state', async () => {
  const src = example('Components')
  const a = preview(src)
  await [...a.active.values()][2].dispatch('point')
  const b = preview(src.replace('Add point', 'Score'), a)
  assert.equal([...b.active.values()][2].getSnapshot().state.score, 1)
  const c = preview(src.replace('key round', 'key 11'), b)
  assert.equal([...c.active.values()][2].getSnapshot().state.score, 0)
  const x = preview(model('state n=3 state b=true'))
  x.m.bind('n', 11)
  x.m.bind('b', false)
  const y = preview(model('state n="new" state b=true'), x)
  assert.deepEqual(y.m.getSnapshot().state, { n: 'new', b: false })
})
test('reloading cancels the old pending write and drops transient status', async () => {
  let signal, finish
  const a = preview(example('Trails'), null, {
    store: {
      write(_, options) {
        signal = options.signal
        return new Promise((resolve) => {
          finish = resolve
        })
      }
    }
  })
  const write = a.m.dispatch('save')
  const b = preview(example('Trails'), a)
  a.dispose()
  assert.ok(signal.aborted)
  finish()
  assert.equal(await write, false)
  assert.equal(b.m.getSnapshot().status.save.pending, false)
  assert.equal(b.m.getSnapshot().derived.dirty, true)
})

test('generic unions and exhaustive match remain reactive across branches', async () => {
  const a = app(
    option +
      model(
        `
    state item:Choice<Int>=Nothing
    state base=3
    let total=match item {Nothing=>0 Some(x)=>x + base}
    action set(x:Int) !{State} {edit{item=Some(x)}}
  `,
        'match item {Nothing=>Text("Empty") Some(x)=>{Title("{x}") Text("{total}")}}'
      )
  )
  a.bind('base', 7)
  assert.deepEqual(a.getSnapshot().metrics.total, { runs: 1, reads: ['item'] })
  await a.dispatch('set', 4)
  assert.deepEqual(a.getSnapshot().metrics.total, { runs: 2, reads: ['item', 'base'] })
  assert.equal(a.getSnapshot().derived.total, 11)
  assert.equal(a.getSnapshot().view[1].args.text, '11')
  a.bind('base', 10)
  assert.equal(a.getSnapshot().derived.total, 14)
  await assert.rejects(a.dispatch('set', true), /Expected a Int/)
  await assert.rejects(a.dispatch('set'), /argument count/)
  assert.throws(() => a.bind('item', { tag: 'Some', values: [false] }), TypeError)
})
test('payload types, nested generic functions and immutable lists', async () => {
  const m = app(
    option +
      `
    type Pair = Both(Int, String) | Empty
    fn twice<T>(x:T)->List<T>=[x,x]
    fn wrap<T>(x:T)->Choice<List<T>>=Some(twice(x))
    fn unwrap<T>(x:Choice<T>,fallback:T)->T=match x{Nothing=>fallback Some(y)=>y}
  ` +
      model(`
    state items:List<Int>=[]
    state pair=Both(7,"wow")
    let s=match pair { Both(n,t)=>"{t} {n}" Empty=>"Empty" }
    let nested=unwrap(wrap(items),[])
    let size=count(items)
    action add(n:Int){edit{items=append(items,n)}}
    action drop(n:Int){edit{items=remove(items,n)}}
  `)
  )
  const b = m.getSnapshot()
  assert.equal(b.derived.s, 'wow 7')
  assert.deepEqual(b.derived.nested, [[], []])
  assert.ok(Object.isFrozen(b.state.items))
  for (const n of [7, 2, 7]) await m.dispatch('add', n)
  assert.deepEqual(m.getSnapshot().derived.nested, [
    [7, 2, 7],
    [7, 2, 7]
  ])
  assert.equal(m.getSnapshot().derived.size, 3)
  await m.dispatch('drop', 7)
  assert.deepEqual(m.getSnapshot().state.items, [2])
  assert.deepEqual(b.state.items, [])
})
test('duplicate keys abort the entire edit', async () => {
  const m = app(
    model(
      'state xs=[1,2] state n=0 action go(){edit{n=1 xs=append(xs,1)}}',
      'for x in xs key x {Text("{x}")}'
    )
  )
  const before = m.getSnapshot()
  await assert.rejects(m.dispatch('go'), { code: 'R0602' })
  assert.equal(m.getSnapshot(), before)
})
test('nested list keys distinguish paths even if a string contains separators', async () => {
  const m = app(
    model('state xs=["a/1","1:/","a"]', 'for x in xs key x{for y in xs key y{Text("{x} {y}")}}')
  )
  const ids = m.getSnapshot().view.map((v) => v.id)
  assert.equal(new Set(ids).size, 9)
  m.bind('xs', ['a', '1:/', 'a/1'])
  assert.deepEqual(
    m.getSnapshot().view.map((v) => v.id),
    ids.reverse()
  )
})
test('a bound event captures the item, then edits current state on demand', async () => {
  const m = app(
    model(
      'state n=0 state xs=[1,2] action add(v:Int){edit{n+=v}}',
      'for x in xs key x {Button("Add",onPress:add(x))}'
    )
  )
  const f = m.getSnapshot().view[1].args.onPress
  m.bind('xs', [2, 1])
  m.bind('n', 9)
  await f()
  assert.equal(m.getSnapshot().state.n, 11)
})
test('model instances receive distinct initial inputs, state and events', async () => {
  const m = app(example('Models'))
  const click = async (i, j) => {
    const press = m.getSnapshot().view[i].children[j].args.onPress
    if (typeof press === 'string') await m.dispatch(press)
    else await press()
  }
  await click(2, 1)
  assert.equal(m.getSnapshot().view[0].args.text, 'Home leads by 1')
  await click(4, 0)
  assert.equal(m.getSnapshot().view[0].args.text, 'Tied')
  await click(2, 2)
  assert.equal(m.getSnapshot().view[0].args.text, 'Guest leads by 3')
})
test('owned models support bindings and derived values', async () => {
  const src = `model Level(n:Int){state value=n let scaled=value*2 action increment(){edit{value+=1}}}
    component Control(initial:Int=4){own level=Level(initial) let current=level.scaled
    view{Slider("Gain",bind level.value,0..10) Text("{current}") Button("Add",onPress:level.increment)}}`
  const m = app(src)
  assert.equal(m.getSnapshot().derived.current, 8)
  m.bind(m.getSnapshot().view[0].args.value.path, 7)
  await m.dispatch(m.getSnapshot().view[2].args.onPress)
  assert.equal(m.getSnapshot().view[1].args.text, '16')
})
test('effects are inferred or checked against explicit upper bounds', () => {
  const src = compile(example('Trails'))
  assert.deepEqual(src.components[0].actions[0].effects, ['Storage', 'Async', 'Fail', 'State'])
  compile(model('single action sync() !{Storage,Async,Fail} {try await store.write(1)}'))
})
for (const [label, code, src] of [
  ['missing case', 'E0604', option + model('state v=Some(2) let n=match v {Some(x)=>x}')],
  ['missing view case', 'E0604', option + model('state v=Some(2)', 'match v {Some(x)=>Text("{x}")}')],
  ['wrong payload arity', 'E0603', option + model('state v=Some(2) let n=match v {Nothing=>0 Some=>2}')],
  ['repeated case', 'E0603', option + model('state v=Some(2) let n=match v {Nothing=>0 Nothing=>1}')],
  [
    'inconsistent arms',
    'E0301',
    option + model('state v=Some(2) let n=match v {Nothing=>false Some(x)=>x}')
  ],
  ['unbound type parameter', 'E0305', option + model('state v=Nothing')],
  ['generic mismatch', 'E0301', model('state a:List<Int>=[1,true]')],
  ['wrong arity', 'E0305', model('state a:List=[1]')],
  ['malformed generic', 'E0305', model('state a:Int<String>=1')],
  ['type recursion', 'E0211', 'record A{n:List<A>} ' + model('')],
  ['empty list needs context', 'E0305', model('state a=[]')],
  ['missing key', 'E0602', model('state xs=[1]', 'for x in xs {Text("{x}")}')],
  ['invalid key', 'E0602', model('state xs=[true]', 'for x in xs key x {Text("x")}')],
  ['effect leak', 'E0413', model('state n=0 action go() !{} {edit{n=1}}')],
  ['unchecked failure', 'E0413', model('single action go() !{Storage,Async}{try await store.write(1)}')],
  ['bad action args', 'E0301', model('action set(n:Int){}', 'Button("Go",onPress:set(true))')],
  ['missing action args', 'E0302', model('action set(n:Int){}', 'Button("Go",onPress:set)')],
  ['unknown model', 'E0202', model('own test=What()')],
  ['bad model default', 'E0301', 'model M(n:Bool=0){} ' + model('')],
  ['bad model input', 'E0301', 'model M(n:Int){} ' + model('own t=M(true)')],
  ['wrong slot type', 'E0301', option + model('state f:Choice<String>=Some(1)')]
])
  test('reject ' + label, () => assert.throws(() => compile(src), { code }))

test('Frame Seed rebuild verifies the fixed point and compiler bytes', () => {
  const out = execFileSync(process.execPath, ['tools/rebuild-seed.mjs', '--check'], {
    cwd: new URL('..', import.meta.url),
    encoding: 'utf8'
  })
  assert.match(out, /Scalar compiler verified/)
})
test('WebAssembly link handles calls, named arguments, overflow and interpreter fallback', () => {
  const src = `fn sub(a:Int,b:Int)->Int {return a-b}
   fn scale(x:Int)->Int = sub(b:17,a:x)*-32
   fn half(x:Int)->Int = x/2
   component Main(n:Int=5){let value=scale(n) let h=half(n) view{}}`
  const ir = compile(src)
  const bytes = emitWasm(ir)
  const mod = new WebAssembly.Module(bytes)
  assert.deepEqual(WebAssembly.Module.imports(mod), [])
  const fns = new WebAssembly.Instance(mod).exports
  assert.deepEqual(Object.keys(fns), ['sub', 'scale'])
  assert.equal(scalarSource(ir).names.includes('half'), false)
  const compiled = mount(ir),
    interpreted = mount(ir, { wasm: false })
  assert.deepEqual(compiled.getSnapshot().wasm, ['sub', 'scale'])
  assert.deepEqual(interpreted.getSnapshot().wasm, [])
  for (const n of [0, 1, 10, -65536, 2147483647, -2147483648, 132333]) {
    for (const m of [compiled, interpreted]) m.setProps({ n })
    assert.deepEqual(compiled.getSnapshot().derived, interpreted.getSnapshot().derived)
    assert.equal(fns.scale(n), Math.imul(n - 17, -32))
  }
  assert.throws(() => emitWasm(compile(model(''))), { code: 'W0101' })
})
test('new web features are rejected cleanly by the native target', () => {
  for (const src of [
    example('Models'),
    example('Gallery'),
    model('', 'for x in [1] key x {Text("one")}')
  ])
    assert.throws(() => emitC(compile(src)), { code: 'N0101' })
  new Script(
    emitHTML(compile(example('Gallery')))
      .split('<script type="module">')[1]
      .split('</script>')[0]
  )
})

test(
  'dev server streams valid builds, diagnostics and recovery across atomic file saves',
  { timeout: 9000 },
  async (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'frame-dev-'))
    const file = join(dir, 'Live.frame')
    const original = example('Counter')
    writeFileSync(file, original)
    const server = serve(file, 0)
    await once(server, 'listening')
    t.after(() => {
      server.stop()
      rmSync(dir, { recursive: true, force: true })
    })
    const base = 'http://127.0.0.1:' + server.address().port
    const html = await (await fetch(base)).text()
    assert.match(html, /EventSource/)
    new Script(html.split('<script type="module">')[1].split('</script>')[0])
    assert.equal((await fetch(base + '/README.md')).status, 404)
    assert.equal(
      (await fetch(base + '/events', { headers: { Origin: 'https://example.org' } })).status,
      403
    )
    const response = await fetch(base + '/events')
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
    let buffer = ''
    async function next() {
      while (!buffer.includes('\n\n')) buffer += (await reader.read()).value
      const j = buffer.indexOf('\n\n')
      const event = JSON.parse(buffer.slice(6, j))
      buffer = buffer.slice(j + 2)
      return event
    }
    const a = createLivePreview({}, (await next()).ir)
    await a.m.dispatch('increment')
    writeFileSync(file, 'component Main(){')
    assert.match((await next()).error, /Live.frame:1:/)
    await a.m.dispatch('increment')
    const tmp = join(dir, 'save.tmp')
    writeFileSync(tmp, original.replace('n * 2', 'n * 3'))
    renameSync(tmp, file)
    const b = createLivePreview({}, (await next()).ir, {}, a)
    assert.equal(b.m.getSnapshot().derived.twice, 6)
    await reader.cancel()
  }
)
