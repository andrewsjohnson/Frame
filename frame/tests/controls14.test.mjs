import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { compile, compileProject, createServerPage, mount, splitProgram } from '../src/index.mjs'
import { emitDeclarations } from '../src/declarations.mjs'
import { emitDevHTML, emitReact, emitRSC } from '../src/web.mjs'
import { complete } from '../src/editor.mjs'
import { formatFrame } from '../src/format.mjs'
import { webAddress } from '../src/controls.mjs'

const people = `record Person { id: Int, name: String }
type Status = Open | InProgress | Closed(String)
fn show(s: Status) -> String = match s { Open => "Open" InProgress => "In progress" Closed(why) => why }
`
const app = (fields, view, before = '') =>
  `${people}${before}component App(ps: List<Person> = [Person(4, "Ada"), Person(9, "Lin")], url: String = "/") { ${fields} view { ${view} } }`
const nodes = (fields, view, props) => mount(compile(app(fields, view)), { props }).getSnapshot().view
const problem = (fields, view, before) => {
  const source = app(fields, view, before)
  try {
    compile(source)
  } catch (e) {
    return [e.code, e.message]
  }
}

test('a Select keeps the type of its options', () => {
  const ir = compile(
    app(
      'state size = "M" state n = 2 state id = 9 state status = Open',
      `Select("Size", bind size, ["S", "M"])
       Select("N", bind n, [1, 2, 3])
       Select("Owner", bind id, ps, key: p => p.id, text: p => p.name)
       Select("Status", bind status, [Open, InProgress, Closed("Late")], text: show)`
    )
  )
  const m = mount(ir)
  const view = () => m.getSnapshot().view
  assert.deepEqual(
    view().map((n) => n.args.choices.map((c) => c.text)),
    [
      ['S', 'M'],
      ['1', '2', '3'],
      ['Ada', 'Lin'],
      ['Open', 'In progress', 'Late']
    ]
  )
  assert.deepEqual(
    view().map((n) => n.args.selected),
    [1, 1, 1, 0]
  )
  // Hosts get data only. No option function or whole record leaves the program.
  assert.deepEqual(Object.keys(view()[2].args).sort(), [
    'choices',
    'clearable',
    'label',
    'selected',
    'value'
  ])
  for (const n of view()) m.bind(n.args.value.path, n.args.choices[0].value)
  m.bind(view()[3].args.value.path, view()[3].args.choices[2].value)
  assert.deepEqual(m.getSnapshot().state, {
    size: 'S',
    n: 1,
    id: 4,
    status: { tag: 'Closed', values: ['Late'] }
  })
  assert.equal(view()[3].args.selected, 2)
})

test('an optional field can be empty, and an unknown value is not shown as chosen', () => {
  const [owner, size] = nodes(
    'state owner: Int? = none state size = "XL"',
    'Select("Owner", bind owner, ps, key: p => p.id, text: p => p.name) Select("Size", bind size, ["S"])'
  )
  assert.deepEqual([owner.args.selected, owner.args.clearable], [-1, true])
  assert.deepEqual([size.args.selected, size.args.clearable], [-1, false])
  assert.throws(
    () => nodes('state s = "a"', 'Select("S", bind s, ["a", "a"])'),
    (e) => e.code === 'R0603' && /Two options of S/.test(e.message)
  )
})

test('a Select is checked against what it binds', () => {
  const select = (rest, fields = 'state s = "a" state n = 1 state o: String? = none') =>
    problem(fields, `Select("X", ${rest})`)
  assert.equal(select('bind o, ["a"]'), undefined)
  assert.equal(select('bind n, ps, key: p => p.id, text: p => p.name'), undefined)
  assert.deepEqual(select('bind n, ["a"]'), ['E0418', 'Select binds Int, but its options are String'])
  assert.deepEqual(select('bind n, ps, text: p => p.name'), [
    'E0418',
    'Select binds Int, but its options are Person'
  ])
  assert.deepEqual(
    select('bind s, ps, key: p => p.id, text: p => p.name')[1],
    'Expected String, found Int'
  )
  assert.deepEqual(select('bind n, ps, key: p => p.id'), [
    'E0418',
    'Select needs text for Person options'
  ])
  assert.equal(select('s, ["a"]')[0], 'E0301')
  assert.equal(select('bind s, ["a"], text: x => 1')[1], 'Expected String, found Int')
})

test('addresses that could run code never reach the page', () => {
  for (const bad of [
    'javascript:x',
    'JavaScript:x',
    ' java\nscript:x',
    '\u0001javascript:x',
    'vbscript:x',
    'data:text/html,x',
    'file:///etc'
  ])
    assert.equal(webAddress(bad), null, bad)
  for (const good of [
    '/a',
    'a?b=c:d',
    '#a:b',
    './a:b',
    '//host/a',
    'https://a.b',
    'MAILTO:a@b.c',
    'tel:+1',
    'sms:1',
    ''
  ])
    assert.equal(webAddress(good), good)
  assert.equal(webAddress('data:image/png;base64,AA', true), 'data:image/png;base64,AA')
  assert.equal(webAddress('data:text/html,x', true), null)
  assert.equal(webAddress('mailto:a@b.c', true), null)
  // A fixed address is a compile error. A computed one is blocked as it renders.
  assert.equal(problem('', 'Link("x", to: "javascript:alert(1)")')[0], 'E0417')
  assert.equal(problem('', 'Link("x", to: "data:{url}")')[0], 'E0417')
  assert.equal(problem('', 'Image("data:text/html,x", alt: "")')[0], 'E0417')
  assert.equal(problem('', 'Link("x", to: "{url}/a")'), undefined)
  const [link, image] = nodes('', 'Link("x", to: url) Image(url, alt: "")', { url: 'javascript:x' })
  assert.deepEqual([link.args.to, image.args.src], [null, null])
})

test('a picture needs a description and a link holds inline content', () => {
  assert.deepEqual(problem('', 'Image("/a.png")'), ['E0302', 'Missing alt in Image'])
  assert.equal(
    problem('', 'Link(to: "/") { Image("/a.png", alt: "Home") Row { Text("Home") } }'),
    undefined
  )
  for (const inner of ['Link("a", to: "/")', 'TextField("a", bind s)', 'Select("a", bind s, ["a"])'])
    assert.deepEqual(problem('state s = "a"', `Link(to: "/") { ${inner} }`), [
      'E1004',
      'Use inline content inside Link'
    ])
  assert.deepEqual(problem('', 'Link("a", to: "/") { Text("b") }')[0], 'E1002')
})

test('a program keeps its own component or type of the same name', () => {
  const own =
    'component Link(label: String) { view { Text("mine {label}") } }\nrecord Image { id: Int }\n'
  const view = mount(
    compile(app('state i = Image(1)', 'Link("a") Image("/x.png", alt: "x")', own))
  ).getSnapshot().view
  assert.deepEqual(
    view.map((n) => [n.kind, n.component]),
    [
      ['Link', true],
      ['Image', false]
    ]
  )
  const linked = compileProject(
    {
      'App.frame':
        'import { Select } from "./Select"\nstyle photo: Image { radius: 8px }\ncomponent App() { view { Select("a") Image("/x.png", alt: "x", style: photo) Link("b", to: "/") } }',
      'Select.frame': 'export component Select(label: String) { view { Text(label) } }'
    },
    'App.frame'
  )
  assert.deepEqual(
    mount(linked)
      .getSnapshot()
      .view.map((n) => n.component),
    [true, false, false]
  )
})

// Enough of React to read the elements that Frame creates.
const React = {
  createElement: (type, props, ...children) => ({
    type,
    props: props ?? {},
    children: children.flat(9)
  }),
  Fragment: 'fragment',
  Suspense: 'suspense'
}
const find = (node, type) =>
  !node || typeof node !== 'object'
    ? []
    : [...(node.type === type ? [node] : []), ...node.children.flatMap((c) => find(c, type))]

test('server pages render links and pictures, with a router when one is given', () => {
  const ir = compile(`server component Page(next: String = "/next") {
    view {
        Link("Here", to: "/here", current: true)
        Link(to: "https://example.com", newTab: true) { Image("/a.png", alt: "Example") Row { Text("site") } }
        Link("Blocked", to: next)
        Image("/hero.jpg", alt: "Hero", eager: true, contain: true)
    }
}`)
  const Router = () => {}
  const page = (options, inputs) => createServerPage(React, splitProgram(ir), null, options)(inputs)
  const [here, site, blocked] = find(page({}, { next: 'javascript:x' }), 'a')
  assert.deepEqual([here.props.href, here.props['aria-current']], ['/here', 'page'])
  assert.deepEqual([site.props.target, site.props.rel], ['_blank', 'noopener noreferrer'])
  assert.deepEqual([find(site, 'img')[0].props.alt, find(site, 'div').length], ['Example', 0])
  assert.deepEqual([blocked.props.href, blocked.props['aria-disabled']], [undefined, true])
  const hero = find(page({}, {}), 'img')[1].props
  assert.deepEqual(
    [hero.src, hero.alt, hero.loading, hero['data-fit']],
    ['/hero.jpg', 'Hero', 'eager', 'contain']
  )
  const routed = page({ Link: Router }, { next: 'javascript:x' })
  assert.deepEqual([find(routed, Router).length, find(routed, 'a').length], [2, 1])
  // Choosing needs the browser.
  assert.throws(
    () => compile('server component Page() { state s = "a" view { Select("S", bind s, ["a"]) } }'),
    /client component|server component/i
  )
})

test('only programs that use a control carry its code', async () => {
  const plain = compile(
    'component A() { state n = 1 view { Text("{n}") Counter() } } component Counter() { view { Text("x") } }'
  )
  assert.doesNotMatch(emitReact(plain), /function (webAddress|drawSelect)/)
  const page = emitRSC(
    compile(
      'component Pick() { state n = 1 view { Text("{n}") } } server component Page() { view { Link("a", to: "/") Pick() } }'
    )
  )
  assert.match(page['Frame.server.mjs'], /function drawLink/)
  assert.doesNotMatch(page['Frame.client.mjs'], /function drawLink/)
  assert.match(emitDevHTML(), /function drawSelect/)
  // Run the generated server code to be sure that nothing is missing.
  const code = page['Frame.server.mjs']
    .replace(/^import .*$/gm, '')
    .replace(/^export default .*$/gm, '')
    .replace(/^export function configure[\s\S]*?^}$/m, '')
  const built = await import(
    'data:text/javascript,' +
      encodeURIComponent(
        'const DefaultIsland = null\n' + code + '\nexport { createServerPage, program }'
      )
  )
  const html = built.createServerPage(React, built.program, () => null, {})({})
  assert.equal(find(html, 'a')[0].props.href, '/')
})

test('generated code, types and tools include the controls', () => {
  const guide = readFileSync(new URL('../examples/Guide.frame', import.meta.url), 'utf8')
  const ir = compile(guide)
  assert.equal(formatFrame(guide), guide)
  assert.match(emitReact(ir), /function webAddress/)
  assert.match(emitDeclarations(ir), /Link\?: React\.ElementType/)
  const server = compile('server component Page() { view { Link("a", to: "/") } }')
  assert.match(emitRSC(server)['Frame.server.d.mts'], /Link\?: React\.ElementType/)
  const text = 'component A() { state size = "S" view { Sel } }'
  const { items } = complete(text, text.indexOf('Sel ') + 3)
  assert.match(items.find((x) => x.name === 'Select').text, /bind size/)
})
