import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  compile,
  createDebugSession,
  createLivePreview,
  mount,
  emitCSS,
  sameBehavior,
  styleRows,
  styleReplacement,
  addStyle,
  styleAttributes,
  complete,
  diagnostics,
  createReactHost
} from '../src/index.mjs'
import { emitReact, emitHTML, emitDevHTML } from '../src/web.mjs'
import { emitC } from '../src/native.mjs'
const file = (n) => readFileSync(new URL('../examples/' + n + '.frame', import.meta.url), 'utf8')
const demo = file('Styles'),
  search = file('Search')
const app = (view, extra = '') =>
  extra + ' component A(){ state ink=#ff0044 state n=0 action add(){edit{n+=1}} view{' + view + '} }'
const button = (opts, extra) => app('Button("Go",onPress:add,' + opts + ')', extra)
const cssFor = (n, k) => n.appearance.items.find((x) => x.name === k && !x.when)?.css
const tree = (m) => m.getSnapshot().view
const wait = () => new Promise((r) => setImmediate(r))

test('style function, static declarations and first-class style composition', () => {
  const code = button(
    'style:[primary,dynamic(ink),override], paddingY:18px',
    `
    style override: Button { paddingLeft:2px color:#eeccbb }
    style primary: Button {padding:10px color:#ccaa33 when hover{color:#ffffff}}
    fn dynamic(c:Color) -> Style<Button> = style {color:c background:c}
  `
  )
  const ir = compile(code)
  assert.equal(ir.version, 5)
  const m = mount(JSON.parse(JSON.stringify(ir)))
  let v = tree(m)[0]
  assert.deepEqual(
    ['Top', 'Right', 'Bottom', 'Left'].map((x) => cssFor(v, 'padding' + x)),
    ['18px', '10px', '18px', '2px']
  )
  assert.equal(cssFor(v, 'color'), '#eeccbb')
  assert.equal(v.appearance.items.filter((x) => x.name === 'color').length, 2)
  const attrs = styleAttributes(ir.design, v.appearance)
  assert.deepEqual(Object.values(attrs.style), ['#ff0044'])
  const before = emitCSS(ir)
  m.bind('ink', '#339944')
  v = tree(m)[0]
  assert.equal(cssFor(v, 'background'), '#339944')
  assert.equal(styleAttributes(ir.design, v.appearance).className, attrs.className)
  assert.equal(emitCSS(ir), before)
  assert.ok(!before.includes('#339944'))
  m.dispose()
})
test('finite variant match selects a precompiled class and no runtime variable', async () => {
  const code = `type Intent = Primary | Danger
    fn button(intent: Intent) -> Style<Button> =
      style { background: match intent { Primary=> colors.brand Danger=> colors.destructive } }
    component Test(){
      state choice=Primary
      action swap(){edit{choice=Danger}}
      view{Button("Go",onPress:swap,style:button(choice))}
    }`
  const a = compile(code),
    m = mount(a)
  const attrs = () => styleAttributes(a.design, tree(m)[0].appearance)
  const first = attrs()
  assert.match(cssFor(tree(m)[0], 'background'), /colors-brand/)
  await m.dispatch('swap')
  assert.match(cssFor(tree(m)[0], 'background'), /destructive/)
  assert.notEqual(first.className, attrs().className)
  assert.deepEqual(attrs().style, {})
  assert.throws(() => compile(code.replace('Danger=> colors.destructive', '')), { code: 'E0604' })
  m.dispose()
})
test('reused atoms, theme inheritance and dark overrides emit once', () => {
  const ir = compile(
    app(
      'Column(theme: Ocean){Text("hi",color:colors.primary) Text("bye",color:colors.primary)}',
      'theme Base{ colors{ primary=#78aabb } dark{ colors.primary=#ffdd55 }} theme Ocean{ colors{ primary=#045583 } }'
    )
  )
  assert.equal(ir.design.rules.length, 2)
  const css = emitCSS(ir)
  assert.equal(css.match(/color:var\(--frame-colors-primary\)/g).length, 1)
  assert.match(css, /--frame-colors-primary:#ffdd55/)
  assert.match(css, /prefers-color-scheme:dark/)
  assert.match(css, /-t-Ocean/)
  const m = mount(ir)
  assert.equal(tree(m)[0].skin, 'Ocean')
  m.dispose()
})
test('Grid, motion, focus and web-only values compile to constrained CSS', () => {
  const source = app(
    'Grid(style: tiles){Button("Go",onPress:add,style:press)}',
    `style tiles: Grid{
      columns: 4 gap: space.md
      when container.width < 700px {columns: 2}
      when container.width < 400px {columns: 1}
      web {backdropFilter: blur(10px) mixBlendMode: multiply}
    }
    style press: Button {
      transition:150ms easeOut animation: fadeIn 200ms
      when focusVisible {outline:ring.focus}
      when disabled {opacity:0.5}
      when pressed {scale:0.97}
      when reducedMotion {transition:none}
    }`
  )
  const ir = compile(source)
  for (const rule of [
    '@container (width < 400px)',
    '@container (width < 700px)',
    'repeat(4',
    'container-type:inline-size',
    ':disabled',
    'opacity:0.5',
    'scale:0.97',
    'blur(10px)',
    'mix-blend-mode:multiply',
    '@keyframes frame-fadeIn',
    'prefers-reduced-motion:reduce',
    ':focus-visible',
    '150ms ease-out'
  ])
    assert.ok(emitCSS(ir).includes(rule), rule)
  assert.throws(() => emitC(ir), { code: 'N0101' })
})
test('Style-only reload retains history, active requests, source locations and successful data', async () => {
  const reads = []
  const code = search.replace('300ms', '0ms')
  const d = createDebugSession({}, compile(code), {
    sources: {
      'api.search': ({ query }, { signal }) =>
        new Promise((resolve) => reads.push({ resolve, signal, query }))
    }
  })
  const m = d.session.m
  m.bind('query', 'ember')
  await new Promise((r) => setTimeout(r, 15))
  assert.equal(reads.length, 1)
  const prior = d.history.steps.at(-1)
  const edited = code.replace('14px', '128px').replace('#20252f', '#2c2c2c')
  assert.ok(d.restyle(compile(edited)))
  assert.equal(d.session.m, m)
  assert.equal(reads[0].signal.aborted, false)
  assert.equal(m.getSnapshot().state.query, 'ember')
  assert.equal(d.history.steps.length, 2)
  assert.equal(d.history.steps.at(-1).at, edited.indexOf('state query'))
  reads[0].resolve([{ id: 1, title: 'Hi', palette: 'Fire', ink: '#ff4444', trails: 80 }])
  await wait()
  const tile = tree(m).find((v) => v.kind === 'Column')
  assert.equal(cssFor(tile, 'radius'), '128px')
  const paths = tile.children[1].args.paths
  assert.ok(d.restyle(compile(edited.replace('128px', '4px'))))
  assert.equal(tree(m).find((v) => v.kind === 'Column').children[1].args.paths, paths)
  const tip = d.history.steps.at(-1).id
  d.seek(prior.id)
  assert.equal(d.session.m.getSnapshot().resources.results.paused, true)
  d.seek(tip)
  assert.equal(
    cssFor(
      tree(d.session.m).find((v) => v.kind === 'Column'),
      'radius'
    ),
    '4px'
  )
  assert.equal(reads.length, 1)
  assert.equal(d.restyle(compile(edited.replace('debounce(0ms)', 'debounce(180ms)'))), false)
  d.dispose()
})
test('nonvisual edits take normal reload and an invalid style read cannot partially publish', () => {
  const a = compile(app('Text("Hi",color:ink)'))
  assert.equal(sameBehavior(a, compile(app('Text("Bye",color:ink)'))), false)
  assert.equal(sameBehavior(a, compile(app('Text("Hi",color:#3366ff)'))), true)
  const d = createLivePreview({}, a),
    s = d.m.getSnapshot()
  assert.throws(() => d.restyle(compile(app('Text("Hi",color:ink,opacity:1/n)'))), /zero/)
  assert.equal(d.m.getSnapshot(), s)
  assert.equal(d.restyle(compile(app('Text("Hi")'))), true)
  assert.equal(tree(d.m)[0].appearance, null)
  d.dispose()
})
test('restyling a derived style updates current and subsequent renders', async () => {
  const code = `fn paint(ink:Color)->Style<Text> = style{color:ink radius:7px}
  component A(){ state ink=#2368bc let s=paint(ink) view{ Text("OK",style:s) } }`
  const d = createLivePreview({}, compile(code))
  assert.ok(d.restyle(compile(code.replace('7px', '13px'))))
  d.m.bind('ink', '#eeddbb')
  assert.equal(cssFor(tree(d.m)[0], 'radius'), '13px')
  assert.equal(cssFor(tree(d.m)[0], 'color'), '#eeddbb')
  d.dispose()
})
test('inspector follows exact match arms, token definitions, literal spans and computed values', () => {
  const source = demo.replace('22px', '22px // shared\n')
  const ir = compile(source),
    d = createDebugSession({}, ir)
  const v = tree([...d.session.active.values()][1])[0]
  const rows = styleRows(v, source, ir)
  const p = rows.find((r) => r.origin === 'padding')
  assert.equal(p.raw, 'space.card')
  assert.equal(
    styleReplacement(source, p, 'space.xs'),
    source.replace('Roomy   => space.card', 'Roomy   => space.xs')
  )
  assert.equal(styleReplacement(source, p.definition, '26px'), source.replace('22px', '26px'))
  assert.equal(
    styleReplacement(
      source,
      rows.find((r) => r.origin === 'gap'),
      '20px'
    ),
    source.replace('gap: 14px', 'gap: 20px')
  )
  assert.throws(() =>
    styleReplacement(
      source,
      rows.find((r) => r.origin === 'border'),
      '#ffaa88'
    )
  )
  assert.throws(() => styleReplacement('x' + source, p, 'space.lg'))
  assert.equal(
    styleRows(v, source, ir, undefined, 'dark').find((r) => r.origin === 'background').definition.raw,
    '#202630'
  )
  d.dispose()
})
test('inline additions preserve comments, parentheses and trailing commas', () => {
  for (const view of ['Column{}', 'Column(){}', 'Column(gap:4px,){}', 'Column(gap: 8px // hi\n){}']) {
    const s = app(view),
      m = mount(compile(s))
    const next = addStyle(s, tree(m)[0], 'padding', '9px')
    assert.match(next, /padding: 9px/)
    compile(next)
    m.dispose()
  }
})
test('style-aware completion covers properties, state names, tokens and class values', () => {
  const ir = compile(demo)
  for (const [find, prefix, expected] of [
    ['radius: 9px', 'rad', 'radius'],
    ['background: colors.primary', 'background: colors.pr', 'primary'],
    ['when pressed', 'when pre', 'pressed'],
    ['style: button', 'style: bu', 'button'],
    ['space.card', 'space.ca', 'card']
  ]) {
    const off = demo.indexOf(find)
    const src = demo.slice(0, off) + prefix + demo.slice(off + find.length)
    const r = complete(src, off + prefix.length, { ir, explicit: true })
    assert.ok(
      r.items.some((x) => x.name === expected),
      expected
    )
  }
})
test('React host passes classes and style to the root and declared parts and retains event semantics', async () => {
  const ir = compile(button('part: save,background:ink'))
  const React = {
    createElement: (tag, props, ...children) => ({ tag, props, children }),
    useSyncExternalStore: (_, get) => get(),
    useState: (f) => [f()],
    useEffect() {},
    useRef: () => ({})
  }
  const { App } = createReactHost(React, ir)
  const appNode = App({
    className: 'rounded',
    style: { color: 'blue' },
    partProps: {
      save: {
        className: 'css-a',
        style: { '--x': 7 },
        onClick: () => {
          throw Error()
        }
      }
    }
  })
  const owner = appNode.tag(appNode.props)
  const root = owner.tag(owner.props)
  assert.match(root.props.className, /rounded/)
  assert.equal(root.props.style.color, 'blue')
  const b = root.children[1][0]
  assert.match(b.props.className, /css-a/)
  assert.equal(b.props.style['--x'], 7)
  assert.equal(Object.keys(b.props.style).length, 2)
  b.props.onClick()
  assert.equal(owner.props.instance.getSnapshot().state.n, 1)
  owner.props.instance.dispose()
})
test('exported targets include styles, the live development server has style patching', () => {
  const ir = compile(demo)
  assert.match(emitReact(ir), /export const cssText/)
  assert.match(emitHTML(ir), /frame-card|--frame-space-card/)
  assert.ok(emitDevHTML().includes('live?.restyle(ir)'))
})
for (const [name, code, source] of [
  ['wrong target', 'E0802', button('style: headline', 'style headline: Title {fontSize:16px}')],
  ['misspelled property', 'E0801', button('style: style {paddding:2px}')],
  ['missing token', 'E0804', button('color:colors.missing')],
  ['non-length padding', 'E0802', button('padding:2')],
  ['invalid grid settings', 'E0801', button('columns:3')],
  ['out of range opacity', 'E0802', button('opacity:1.5')],
  ['zero columns', 'E0802', app('Grid(columns:0){}')],
  ['unrecognized easing', 'E0805', button('transition:120ms squeeze')],
  ['not a state', 'E0803', button('style: style { when hot {color:#234567} }')],
  ['non-length breakpoint', 'E0803', button('style:style {when container.width < 10 {scale:1}}')],
  ['invalid token definition', 'E0804', app('Text("x")', 'theme A {space {sm=#ffffff}}')],
  ['token mismatch', 'E0802', button('padding:colors.primary')],
  ['web escape outside block', 'E0801', button('mixBlendMode:multiply')],
  ['style as state', 'E0100', 'style main: Text{color:#ffeeaa} component A(){state bad=main view{}}'],
  ['untrusted css string', 'E0802', button('color:"var(--x)"')],
  ['malformed border', 'E0802', button('border:stroke(false,ink)')]
])
  test('checker rejects ' + name, () => {
    assert.throws(() => compile(source), { code })
    assert.equal(diagnostics(source)[0].code, code)
  })

test('a computed length points to the full expression and cannot be overwritten as a literal', () => {
  const source = app('Text("Hi", padding: 10px + 6px)')
  const ir = compile(source),
    m = mount(ir)
  const [row] = styleRows(tree(m)[0], source, ir)
  assert.equal(row.raw, '10px + 6px')
  assert.equal(row.literal, false)
  assert.throws(() => styleReplacement(source, row, '24px'))
  m.dispose()
})

test('shared fields in nested themes point to the nearest override with the requested token', () => {
  const source = app(
    'Column(theme:Ocean){Row(theme:Space){Text("test",color:colors.primary)}}',
    'theme Base {colors {primary=#112233}} theme Ocean{colors{primary=#aaddff} dark{colors.primary=#ccccdd}} theme Space{space{sm=4px}}'
  )
  const ir = compile(source),
    m = mount(ir)
  const node = tree(m)[0].children[0].children[0]
  const [row] = styleRows(node, source, ir, ['Space', 'Ocean', 'Base'], 'dark')
  assert.equal(row.definition.theme, 'Ocean')
  assert.equal(styleReplacement(source, row.definition, '#abcdff'), source.replace('#ccccdd', '#abcdff'))
  m.dispose()
})
