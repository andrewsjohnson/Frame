import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { compile, mount, FrameError } from '../src/index.mjs'
const example = (id) => readFileSync(new URL('../examples/' + id + '.frame', import.meta.url), 'utf8')
const root = (body) => 'component Root() { ' + body + ' view {} }'
const make = (src, options) => mount(compile(src), options)

for (const id of ['Counter', 'Trails', 'Components', 'Exposure', 'Scratch']) {
  test(id + ' runs after typed IR round trip', () => {
    const ir = compile(example(id))
    const instance = mount(JSON.parse(JSON.stringify(ir)))
    assert.ok(instance.getSnapshot().view.length > 0)
    instance.dispose()
  })
}
test('precedence, short circuit, signed integer behavior and interpolation', () => {
  const m = make(`fn scale(n: Int, step: Int) -> Int { n * step }
  component Example(){
    let n=scale(step:4,n:2+3) - 5*2
    let a=false && 1/0 == 1
    let b=2147483647 + 1
    let c=-7 / 2
    view { Column(gap:12px) { Text("Result {n+1}, {a}, {b}, {c}") } }
  }`)
  const node = m.getSnapshot().view[0]
  assert.equal(node.args.gap, 12)
  assert.equal(node.children[0].args.text, 'Result 11, false, -2147483648, -3')
})
test('a required input can seed state once and later change independently', () => {
  const m = make('component A(n:Int){state x=n view{Text("{n} {x}")}}', { props: { n: 4 } })
  m.setProps({ n: 8 })
  assert.equal(m.getSnapshot().view[0].args.text, '8 4')
  assert.throws(() => m.setProps({ n: '8' }), TypeError)
})
test('identity changes with an explicit key and visibility follows state', async () => {
  const m = make(example('Components'))
  const a = m.getSnapshot().view
  m.bind('showGuest', false)
  assert.equal(m.getSnapshot().view[1].key, a[1].key)
  assert.equal(m.getSnapshot().view.length, a.length - 1)
  await m.dispatch('next')
  assert.notEqual(m.getSnapshot().view[1].key, a[1].key)
})
test('edits are sequential internally and publish once', async () => {
  const m = make(root('state x=0 action add(){edit{x+=1 x+=1 x+=1}}'))
  let seen = []
  const stop = m.subscribe(() => seen.push(m.getSnapshot().state.x))
  await m.dispatch('add')
  stop()
  await m.dispatch('add')
  assert.deepEqual(seen, [3])
  assert.equal(m.getSnapshot().state.x, 6)
})
test('outside edit, reads refer to the action-start snapshot', async () => {
  const m = make(root('state x=3 state y=0 action go(){edit{x=10} let before=x edit{y=before}}'))
  await m.dispatch('go')
  assert.deepEqual(m.getSnapshot().state, { x: 10, y: 3 })
})
test('failed edit cannot publish a partial change', async () => {
  const m = make(root('state x=5 action fail(){edit{x+=2 x=22/0}}'))
  const before = m.getSnapshot()
  await assert.rejects(m.dispatch('fail'), /Division by zero/)
  assert.equal(m.getSnapshot(), before)
})
test('stable state survives a recompile and a type change resets just that field', async () => {
  const a = make(root('state n=4 state x=2'))
  a.bind('n', 9)
  const b = make(root('state x=false state n=3 state added=8'), { previous: a.getSnapshot() })
  assert.deepEqual(b.getSnapshot().state, { n: 9, x: false, added: 8 })
})
test('reactivity records dependencies actually read on each branch', () => {
  const m = make(root('state live=false state n=0 let good=live && n > 0'))
  m.bind('n', 5)
  assert.deepEqual(m.getSnapshot().metrics.good, { runs: 1, reads: ['live'] })
  m.bind('live', true)
  assert.equal(m.getSnapshot().derived.good, true)
  assert.deepEqual(m.getSnapshot().metrics.good, { runs: 2, reads: ['live', 'n'] })
})
test('a changed nested field only invalidates its consumers', () => {
  let calls = 0
  const m = make(example('Trails'), {
    builtins: {
      trace: (n) => {
        calls++
        return { n }
      }
    }
  })
  const original = m.getSnapshot()
  m.bind('draft.ink', '#ff8800')
  assert.equal(calls, 1)
  assert.equal(m.getSnapshot().derived.paths, original.derived.paths)
  assert.equal(original.state.draft.ink, '#67e8cb')
  m.bind('draft.trails', 100)
  assert.equal(calls, 2)
  assert.throws(() => m.bind('draft.trails', '100'), TypeError)
  assert.throws(() => m.bind('draft.trails.invalid', 1))
})
test('single flight, edit during save, failure and retry', async () => {
  let resolve, reject
  const writes = []
  const m = make(example('Trails'), {
    store: {
      write(x) {
        writes.push(x)
        return new Promise((yes, no) => {
          resolve = yes
          reject = no
        })
      }
    }
  })
  const s = m.getSnapshot
  const first = m.dispatch('save')
  assert.equal(s().status.save.pending, true)
  assert.equal(await m.dispatch('save'), false)
  m.bind('draft.ink', '#ff8878')
  assert.equal(writes.length, 1)
  assert.equal(writes[0].ink, '#67e8cb')
  resolve()
  assert.equal(await first, true)
  assert.equal(s().state.saved.ink, '#67e8cb')
  assert.equal(s().state.draft.ink, '#ff8878')
  assert.equal(s().derived.dirty, true)
  const second = m.dispatch('save')
  reject(Error('Disk full'))
  assert.equal(await second, false)
  assert.equal(s().status.save.pending, false)
  assert.equal(s().view.at(-1).args.text, 'Disk full')
  assert.equal(s().state.saved.ink, '#67e8cb')
  const last = m.dispatch('save')
  resolve()
  await last
  assert.equal(s().derived.dirty, false)
  assert.equal(s().status.save.error, null)
  assert.equal(s().metrics.paths.runs, 1)
})
test('a late completion after disposal cannot publish state', async () => {
  let complete, signal
  const m = make(example('Trails'), {
    store: {
      write(x, opts) {
        signal = opts.signal
        return new Promise((r) => (complete = r))
      }
    }
  })
  const save = m.dispatch('save'),
    before = m.getSnapshot()
  m.dispose()
  assert.equal(signal.aborted, true)
  complete()
  assert.equal(await save, false)
  assert.equal(before, m.getSnapshot())
})
test('diagnostics locate an expression inside a string', () => {
  const source = 'component Root(){\n  view { Text("Hi {missing}") }\n}'
  assert.throws(
    () => compile(source),
    (e) =>
      e.code === 'E0202' &&
      e.location(source).column === 20 &&
      e.location(source).line === 2 &&
      e.format(source).includes('^')
  )
})
const errors = [
  ['type error', 'E0301', root('state n:Int=false')],
  ['units', 'E0301', root('let w=12px + 1')],
  ['missing argument', 'E0302', 'component Main(){view{Button("Go")}}'],
  ['wrong binding', 'E0301', 'component Main(){state n=true view{Slider("X",bind n,1..4)}}'],
  ['bind to a let', 'E0402', 'component Main(){let n=2 view{Slider("X",bind n,1..4)}}'],
  ['write to a prop', 'E0403', 'component A(a:Int=1){action go(){edit{a=3}} view{}}'],
  ['duplicate field', 'E0201', root('state n=1 let n=true')],
  ['unknown name', 'E0202', root('let n=x')],
  ['unrecognized view', 'E0210', 'component X(){view{Foo()}}'],
  ['render effect', 'E0412', root('let n=store.write(1)')],
  ['edit effect', 'E0412', root('state n=0 action go(){edit{n=store.write(1)}}')],
  [
    'unsafe resumed read',
    'E0521',
    root('state n=0 single action go(){try await store.write(n) let after=n}')
  ],
  ['overlapping async action', 'E0501', root('action go(){try await store.write(1)}')],
  ['function recursion', 'E0211', 'fn again(x:Int) -> Int = again(x) ' + root('')],
  ['component recursion', 'E0211', 'component Loop(){view{Loop()}}'],
  ['cyclic record', 'E0211', 'record A{a:A} ' + root('')],
  ['unfinished expression', 'E0100', root('let a=3 +')],
  ['assignment outside edit', 'E0401', root('state n=0 action go(){n=1}')]
]
for (const [label, code, source] of errors)
  test('rejects ' + label, () => {
    assert.throws(
      () => compile(source),
      (e) => e instanceof FrameError && e.code === code
    )
  })

test('child buttons can forward typed actions to the parent', async () => {
  const ir = compile(example('Components'))
  const m = mount(ir)
  const bar = m.getSnapshot().view[0]
  const child = mount(ir, { name: bar.kind, props: bar.args })
  const action = child.getSnapshot().view[0].children[1].args.onPress
  await child.dispatch(action)
  assert.equal(m.getSnapshot().state.round, 2)
})
test('an external React host can supply a callback', async () => {
  const ir = compile('component Foo(done:Action){view{ Button("OK",onPress:done) }}')
  let called = false
  const m = mount(ir, {
    props: {
      done() {
        called = true
      }
    }
  })
  await m.dispatch('done')
  assert.ok(called)
})
test('first design example compiles including typed gaps', async () => {
  const ir = compile(`component Counter(initial: Int = 0) {
    state count = initial
    action increment() { edit { count += 1 } }
    view {
      Column(gap: 12px) {
        Text("Count is {count}")
        Button("Increment", onPress: increment)
      }
    }
  }`)
  const m = mount(ir)
  await m.dispatch('increment')
  assert.equal(m.getSnapshot().view[0].children[0].args.text, 'Count is 1')
})
