import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Script } from 'node:vm'
import {
  compile,
  compileProject,
  mount,
  hostRequirements,
  createDebugSession,
  createLivePreview,
  createReactHost
} from '../src/index.mjs'
import { emitHTML, emitReact, emitReactClient } from '../src/web.mjs'

const studio = compile(readFileSync(new URL('../examples/Studio.frame', import.meta.url), 'utf8'))
const snapshot = (m) => m.getSnapshot()
const cases = (s, name) => [...s.active.values()].filter((m) => snapshot(m).name === name)

// A one-commit element walker for the dependency-free test suite. Run child
// effects before the parent's, just as React does on the initial commit.
function renderFixture() {
  let effects
  const react = {
    useState: (init) => [typeof init === 'function' ? init() : init, () => {}],
    useSyncExternalStore: (_, get) => get(),
    useRef: (current) => ({ current }),
    useEffect: (effect) => effects.push(effect),
    useLayoutEffect: (effect) => effects.push(effect),
    Fragment: Symbol(),
    createElement: (type, props, ...kids) => ({
      type,
      props: { ...props, ...(kids.length ? { children: kids.length === 1 ? kids[0] : kids } : {}) }
    })
  }
  function walk(el) {
    if (el == null || typeof el !== 'object') return []
    if (Array.isArray(el)) return el.flatMap(walk)
    if (typeof el.type !== 'function') return [el, ...walk(el.props.children)]
    const queue = (effects = [])
    const rendered = walk(el.type(el.props))
    for (const setup of queue) setup()
    return rendered
  }
  return { react, render: (Component, props) => walk(react.createElement(Component, props)) }
}

test('Studio callbacks and binds keep the supplying instance and rewind together', async () => {
  const d = createDebugSession({}, studio)
  const m = d.session.m
  const controls = () => snapshot(m).view[0].args
  const { tools, footer, children } = controls()
  const { onChange, options } = children.nodes[0].args
  assert.deepEqual(options, ['Ocean', 'Ember', 'Iris'])
  await tools.owner.dispatch(tools.nodes[0].args.onPress)
  footer.owner.bind(footer.nodes[0].args.value.path, 155)
  assert.equal(await onChange('Ember'), true)
  assert.equal(controls().children.nodes[0].args.onChange, onChange)
  await assert.rejects(onChange(1), /String/)
  await assert.rejects(onChange(), /argument count/)
  await assert.rejects(onChange('Iris', 'Ember'), /argument count/)
  const saved = { palette: 'Ember', offset: 3, density: 155 }
  assert.deepEqual(snapshot(m).state, saved)
  assert.deepEqual(
    d.history.steps.map((s) => s.name),
    ['Initial state', 'remix', 'density', 'choose']
  )
  assert.equal(snapshot(d.seek(2).m).state.palette, 'Ocean')
  assert.deepEqual(snapshot(d.seek(3).m).state, saved)
  assert.equal(await onChange('Iris'), false)
  d.dispose()
})

test('typed callback props normalize a data payload, track replacement and support a bound event', async () => {
  const ir = compile(`record Choice{title:String,ink:Color,values:List<Int>}
    react component Picker(onPick:Action<Choice>,onOpen:Action)
    component Child(pick:Action<Choice>,open:Action){
      view {Picker(pick,open) Button("A",onPress:pick(Choice("A",#ffffff,[1])))}
    }`)
  let picked, opened
  const m = mount(ir, {
    props: {
      pick: (x) => {
        picked = x
      },
      open: (...args) => {
        opened = args
      }
    }
  })
  const { onPick, onOpen } = snapshot(m).view[0].args
  const value = { title: 'Iris', ink: '#AAbBFF', values: [1, 4] }
  await onPick(value)
  assert.deepEqual(picked, { ...value, ink: '#aabbff' })
  assert.ok(Object.isFrozen(picked.values))
  await assert.rejects(onPick({ ...value, values: [1, 2.5] }), /Int/)
  await assert.rejects(onPick({ ...value, ink: 'blue' }), /Color/)
  // A host can send fields that this version of the program does not know.
  await onPick({ ...value, unsafe: true })
  assert.deepEqual(picked, { ...value, ink: '#aabbff' })
  await onOpen({ type: 'click' })
  assert.deepEqual(opened, [])
  await snapshot(m).view[1].args.onPress()
  assert.equal(picked.title, 'A')
  m.setProps({ pick: () => false, open: () => {} })
  assert.equal(await onPick(value), false)
  m.dispose()
})

test('React children remain opaque even when they contain circular internals', () => {
  const ir = compile('component Box(children:View, tools:View?){view{slot tools slot children}}')
  assert.throws(() => mount(ir), { code: 'R0002' })
  const child = {}
  child.owner = child
  const m = mount(ir, { props: { children: child } })
  const before = snapshot(m)
  assert.equal(before.view.length, 1)
  assert.equal(before.view[0].slot.value, child)
  m.setProps({ children: child })
  assert.equal(snapshot(m), before)
  const second = {}
  second.owner = second
  m.setProps({ children: second, tools: 0 })
  assert.equal(snapshot(m).view[0].slot.value, 0)
  assert.equal(snapshot(m).view[1].slot.value, second)
  assert.ok(!Object.isFrozen(second))
  m.dispose()
})

test('each use of the same slot has a unique state path, including through another layout', () => {
  const ir =
    compile(`component Counter(){state clicks=0 action inc(){edit{clicks=clicks+1}} view{Button("{clicks}",onPress:inc)}}
  component Twice(children:View){view{slot children slot children}}
  component Wrap(children:View){view{Twice{slot children}}}
  component App(){view{Wrap{Counter}}}`)
  const d = createDebugSession({}, ir)
  const counts = () => cases(d.session, 'Counter').map((m) => snapshot(m).state.clicks)
  assert.deepEqual(counts(), [0, 0])
  cases(d.session, 'Counter')[1].bind('clicks', 3)
  assert.deepEqual(counts(), [0, 3])
  d.seek(0)
  assert.deepEqual(counts(), [0, 0])
  d.seek(1)
  assert.deepEqual(counts(), [0, 3])
  d.dispose()
})

test('React declarations follow imports, aliases, named slots and unselected branches', () => {
  const ir = compileProject(
    {
      'Widgets.frame': 'export react component Mark(label:String) export react component Unused()',
      'App.frame': `import {Mark as Dot, Unused} from "./Widgets"
      component Panel(tools:View?){view{slot tools}}
      component App(){state active=false view{Panel{slot tools{if active {Dot("yes")}}}}}`
    },
    'App.frame'
  )
  assert.deepEqual(
    hostRequirements(ir).map((c) => c.hostName),
    ['Mark']
  )
  assert.throws(() => emitHTML(ir), { code: 'E1008' })
  assert.throws(() => createLivePreview({}, ir, { components: { Dot: () => null } }), { code: 'R1001' })
  assert.throws(() => createLivePreview({}, ir, { components: { Mark: 'div' } }), { code: 'R1001' })
  const session = createLivePreview({}, ir, { components: { Mark: () => null } })
  session.dispose()
  assert.throws(() => mount(ir, { name: hostRequirements(ir)[0].name }), { code: 'R1002' })
})

test('only the full built-in contract works standalone and React code keeps its boundary', () => {
  const missing = compile(
    'react component PaletteTabs(label:String) component App(){view{PaletteTabs("a")}}'
  )
  assert.throws(() => emitHTML(missing), { code: 'E1008' })
  assert.throws(() => emitHTML(compile('component App(children:View){view{slot children}}')), {
    code: 'E0601'
  })
  const unused = compile('react component Other() component App(){view{}}')
  assert.doesNotThrow(() => emitHTML(unused))
  assert.throws(() => emitReact(compile('component App(key:String){view{Text(key)}}')), {
    code: 'E1009'
  })
  const html = emitHTML(studio)
  new Script(html.split('<script type="module">')[1].split('</script>')[0])
  assert.match(html, /frame-palette-tabs/)
  assert.equal(emitReactClient(studio), "'use client'\n" + emitReact(studio))
})

test('a per-root control can render Frame content, named slots and a React child', async () => {
  const { react, render } = renderFixture()
  const ir = compile(`react component Shell(title:String, children:View, tools:View?, onPick:Action<Int>)
    component App(children:View, onPick:Action<Int>){
      view{Shell("Test",onPick){slot tools{Text("tool")} Text("body") slot children}}
    }`)
  const { App } = createReactHost(react, ir, {
    components: {
      Shell: () => {
        throw Error('wrong control')
      }
    }
  })
  let props, got
  const Shell = (p) => {
    props = p
    return [p.tools, p.children]
  }
  const output = render(App, {
    components: { Shell },
    children: react.createElement('strong', {}, 'from React'),
    onPick: (n) => {
      got = n
    }
  })
  assert.equal(props.title, 'Test')
  assert.deepEqual(
    output.filter((x) => ['span', 'strong'].includes(x.type)).map((x) => x.props.children),
    ['tool', 'body', 'from React']
  )
  await props.onPick(42)
  assert.equal(got, 42)
  await assert.rejects(props.onPick('42'), /Int/)
})

test('children hidden by a React wrapper never start reads, visible children resume recorded data without I/O', async () => {
  const { react, render } = renderFixture()
  const ir = compile(`source api.title()->String
    react component Shell(children:View)
    component Child(){state n=0 resource title=api.title().latest() view{Text("{n}")}}
    component App(){view{Shell{Child}}}`)
  const tasks = []
  let calls = 0,
    show = false
  const config = {
    components: { Shell: ({ children }) => (show ? children : null) },
    sources: {
      'api.title': async () => {
        calls++
        return 'read'
      }
    },
    resourceClock: {
      setTimeout(f) {
        tasks.push(f)
        return f
      },
      clearTimeout() {}
    }
  }
  const d = createDebugSession(react, ir, config)
  const draw = () => render(d.session.Render, { instance: d.session.m })
  draw()
  assert.equal(cases(d.session, 'Child').length, 0)
  assert.equal(tasks.length, 0)
  show = true
  draw()
  const child = () => cases(d.session, 'Child')[0]
  assert.equal(tasks.length, 1)
  tasks.shift()()
  await new Promise((r) => setImmediate(r))
  assert.equal(snapshot(child()).resources.title.value.tag, 'Ready')
  child().bind('n', 4)
  const latest = d.history.steps.at(-1).id
  d.seek(0)
  draw()
  assert.equal(snapshot(child()).resources.title.paused, true)
  d.seek(latest)
  draw()
  assert.equal(snapshot(child()).state.n, 4)
  assert.equal(snapshot(child()).resources.title.value.values[0], 'read')
  assert.equal(tasks.length, 0)
  assert.equal(calls, 1)
  const hot = createLivePreview(react, ir, config, d.session)
  render(hot.Render, { instance: hot.m })
  assert.equal(snapshot(cases(hot, 'Child')[0]).state.n, 4)
  hot.dispose()
  d.dispose()
})

test('a slotted control can lose its last style during live prop propagation', () => {
  const { react, render } = renderFixture()
  const source =
    'component Box(children:View){view{slot children}} component App(){view{Box{Text("A",color:#eeeeee)}}}'
  const session = createLivePreview(react, compile(source))
  const box = cases(session, 'Box')[0]
  assert.ok(session.restyle(compile(source.replace(',color:#eeeeee', ''))))
  // The mounted child can render once with prior inputs before the effect
  // which propagates its parent's new props.
  const drawBox = () =>
    render(session.Render, { instance: box, path: 'App/Box' }).find((el) => el.type === 'span')
  assert.equal(drawBox().props.children, 'A')
  box.setProps(snapshot(session.m).view[0].args)
  assert.equal(drawBox().props.className, 'frame-text')
  session.dispose()
})
