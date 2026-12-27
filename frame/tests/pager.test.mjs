import test from 'node:test'
import assert from 'node:assert/strict'
import { compile, mount } from '../src/index.mjs'
import { drawPager, pagerParts } from '../src/controls.mjs'
import { emitReact } from '../src/web.mjs'

const source = (extra = '') => `component Orders(items: List<Int>) {
    state page = 1
    view {
        for n in pageOf(items, page, 3) key n { Text("{n}") }
        Text("{pageCount(items, 3)} pages")
        Pager("Orders", bind page, pages: pageCount(items, 3)${extra})
    }
}`
const texts = (m) =>
  m
    .getSnapshot()
    .view.filter((v) => v.kind === 'Text')
    .map((v) => v.args.text)

test('pageOf gives one page, counted from 1, and holds a page past either end', () => {
  const items = [1, 2, 3, 4, 5, 6, 7]
  const m = mount(compile(source()), { props: { items } })
  assert.deepEqual(texts(m), ['1', '2', '3', '3 pages'])
  const pager = () => m.getSnapshot().view.at(-1)
  m.bind(pager().args.value.path, 3)
  assert.deepEqual(texts(m), ['7', '3 pages'])
  m.bind(pager().args.value.path, 9)
  assert.deepEqual(texts(m), ['7', '3 pages'])
  m.bind(pager().args.value.path, -2)
  assert.deepEqual(texts(m), ['1', '2', '3', '3 pages'])
  m.dispose()
  // An empty list is one empty page.
  const empty = mount(compile(source()), { props: { items: [] } })
  assert.deepEqual(texts(empty), ['1 pages'])
  empty.dispose()
})

test('the checker types the page functions and the pager', () => {
  const code = (text) => {
    try {
      compile(text)
      return 'ok'
    } catch (error) {
      return error.code
    }
  }
  assert.equal(code(source(', previous: "Föregående", next: "Nästa", status: "Sida {page}"')), 'ok')
  assert.equal(code(source().replace('state page = 1', 'state page = "1"')), 'E0301')
  assert.equal(code(source().replace('pages: pageCount(items, 3)', 'pages: "3"')), 'E0301')
  // A program's own Pager or pageOf keeps its meaning.
  assert.equal(
    code(`fn pageOf(n: Int) -> Int = n + 1
component Pager(n: Int) { view { Text("{pageOf(n)}") } }
component App() { view { Pager(n: 1) } }`),
    'ok'
  )
})

const h = (type, props, ...children) => ({ type, props: props ?? {}, children: children.flat(9) })
test('a pager is named navigation with the page between two buttons', () => {
  const written = []
  const draw = (value, pages, more = {}) =>
    drawPager(
      h,
      { label: 'Orders', value: { value }, pages, ...more },
      { className: 'frame-pager' },
      (n) => written.push(n)
    )
  const nav = draw(2, 5)
  assert.deepEqual(
    [nav.type, nav.props['aria-label'], nav.props.className],
    ['nav', 'Orders', 'frame-pager']
  )
  const [previous, status, next] = nav.children
  assert.deepEqual(
    [previous.children[0], status.children[0], next.children[0]],
    ['Previous', 'Page 2 of 5', 'Next']
  )
  assert.equal(status.props.role, 'status')
  previous.props.onClick()
  next.props.onClick()
  assert.deepEqual(written, [1, 3])

  // At an end the button stays reachable, says it is unavailable and does nothing.
  const first = draw(1, 5).children[0]
  assert.equal(first.props['aria-disabled'], 'true')
  assert.equal(first.props.onClick, undefined)
  assert.equal(draw(5, 5).children[2].props['aria-disabled'], 'true')
  assert.equal(draw(1, 0).children[1].children[0], 'Page 1 of 1')

  const words = pagerParts({
    value: { value: 9 },
    pages: 4,
    previous: 'Bakåt',
    next: 'Framåt',
    status: 'Sida 4'
  })
  assert.deepEqual(words, { page: 4, pages: 4, previous: 'Bakåt', next: 'Framåt', status: 'Sida 4' })
})

test('a module with a pager carries the code that draws it', () => {
  assert.match(emitReact(compile(source())), /drawPager/)
})
