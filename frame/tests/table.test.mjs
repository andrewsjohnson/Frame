import test from 'node:test'
import assert from 'node:assert/strict'
import { compile, createServerPage, mount, splitProgram } from '../src/index.mjs'
import { drawTable, drawTableRow } from '../src/controls.mjs'
import { runTests } from '../src/testing.mjs'
import { emitReact } from '../src/web.mjs'

const page = (body, args = '') => `record Rx { id: Int, drug: String, dose: String }
component Sheet(items: List<Rx>, wide: Bool = true) {
    state taken = 0
    action take() { edit { taken += 1 } }
    view {
        Table("Prescriptions", headers: ["Drug", "Dose"]${args}) {
${body}
        }
        Text("Taken {taken}")
    }
}`
const loop = 'for p in items key p.id { TableRow { Text(p.drug) Text(p.dose) } }'
const items = [
  { id: 1, drug: 'Amoxicillin', dose: '500 mg' },
  { id: 2, drug: 'Ibuprofen', dose: '200 mg' }
]
const code = (source) => {
  try {
    compile(source)
    return 'ok'
  } catch (error) {
    return error.code + ' ' + error.message
  }
}

test('a table is rows, written directly or through a loop or a branch', () => {
  assert.equal(code(page(loop)), 'ok')
  assert.equal(code(page(loop, ', rowHeader: true, showLabel: true')), 'ok')
  assert.equal(
    code(
      page(
        'TableRow { Text("Total") Text("{count(items)}") }\n' +
          'if wide { TableRow { Text("a") Text("b") } } else { TableRow { Text("c") Text("d") } }'
      )
    ),
    'ok'
  )
  // A cell can hold a layout, with anything inside it.
  assert.equal(
    code(page('TableRow { Text("a") Column { if wide { Text("b") } Button("Take", onPress: take) } }')),
    'ok'
  )
})

test('each mistake in a table’s shape has its own message', () => {
  assert.equal(
    code(page('TableRow { Text("only one") }')),
    'E0417 A row has one cell for each of the 2 headers, and this one has 1'
  )
  assert.equal(
    code(page('Text("not a row")')),
    'E0417 A Table holds TableRow, written directly or in a loop or a branch'
  )
  assert.match(
    code(page('TableRow { Text("a") if wide { Text("b") } }')),
    /^E0417 Each child of a TableRow is one cell/
  )
  assert.equal(
    code('component A() { view { TableRow { Text("x") } } }'),
    'E0417 A TableRow is written inside a Table'
  )
  for (const headers of ['[]', 'names'])
    assert.match(
      code(`component A(names: List<String>) { view { Table("T", headers: ${headers}) { } } }`),
      /^E0417 Write the headers as a list/
    )
  assert.match(code(page(loop, ', rowHeader: wide')), /^E0417 rowHeader is written as true or false/)
  assert.match(code('component A() { view { Table("T") { } } }'), /^E0302|^E0303|^E0417/)
})

test('a program’s own Table or TableRow still wins', () => {
  assert.equal(
    code(`component Table(title: String) { view { Text(title) } }
component TableRow(n: Int) { view { Text("{n}") } }
component A() { view { Table(title: "Mine") TableRow(n: 2) } }`),
    'ok'
  )
})

const show = (node) =>
  node.kind +
  (Object.keys(node.args).length ? JSON.stringify(node.args) : '') +
  (node.children?.length ? '[' + node.children.map(show).join(' ') + ']' : '')
test('the running program hands a renderer the table, its rows and their cells', () => {
  const m = mount(compile(page(loop, ', rowHeader: true')), { props: { items } })
  assert.equal(
    show(m.getSnapshot().view[0]),
    'Table{"label":"Prescriptions","headers":["Drug","Dose"],"rowHeader":true}' +
      '[TableRow{"header":true}[Text{"text":"Amoxicillin"} Text{"text":"500 mg"}] ' +
      'TableRow{"header":true}[Text{"text":"Ibuprofen"} Text{"text":"200 mg"}]]'
  )
  m.dispose()
  const plain = mount(compile(page(loop)), { props: { items } })
  assert.deepEqual(plain.getSnapshot().view[0].children[0].args, {})
  plain.dispose()
})

const h = (type, props, ...children) => ({
  type,
  props: props ?? {},
  children: children.flat(9).filter((x) => x != null)
})
const text = (node) => (typeof node === 'string' ? node : node.children.map(text).join(''))
test('the markup is a real table with a name, column headers and a body', () => {
  const node = (args, children) => ({ kind: 'Table', args, children })
  const row = (header) => ({
    kind: 'TableRow',
    args: header ? { header: true } : {},
    children: ['a', 'b']
  })
  const drawRow = (v) => drawTableRow(h, v, { className: 'r' }, 'k', (cell) => cell)
  const hidden = drawTable(
    h,
    node({ label: 'Rx', headers: ['Drug', 'Dose'] }, [row(false)]),
    { className: 't' },
    'k',
    drawRow
  )
  assert.equal(hidden.type, 'table')
  assert.equal(hidden.props['aria-label'], 'Rx')
  assert.deepEqual(
    hidden.children.map((child) => child.type),
    ['thead', 'tbody']
  )
  const heads = hidden.children[0].children[0].children
  assert.deepEqual(
    heads.map((cell) => [cell.type, cell.props.scope, text(cell)]),
    [
      ['th', 'col', 'Drug'],
      ['th', 'col', 'Dose']
    ]
  )
  assert.deepEqual(
    hidden.children[1].children[0].children.map((cell) => cell.type),
    ['td', 'td']
  )

  const shown = drawTable(
    h,
    node({ label: 'Rx', headers: ['Drug', 'Dose'], showLabel: true }, [row(true)]),
    {},
    'k',
    drawRow
  )
  assert.equal(shown.props['aria-label'], undefined)
  assert.deepEqual([shown.children[0].type, text(shown.children[0])], ['caption', 'Rx'])
  const cells = shown.children[2].children[0].children
  assert.deepEqual(
    cells.map((cell) => [cell.type, cell.props.scope]),
    [
      ['th', 'row'],
      ['td', undefined]
    ]
  )
})

test('a server page writes the same table', () => {
  const ir = compile(`server component Page(drugs: List<String>) {
    view {
        Table("Prescriptions", headers: ["Drug", "Dose"], showLabel: true, rowHeader: true) {
            for drug in drugs key drug { TableRow { Text(drug) Text("1 a day") } }
        }
    }
}`)
  const draw = createServerPage(
    { createElement: h, Fragment: 'f', Suspense: 's' },
    splitProgram(ir),
    null,
    {}
  )
  const find = (node, type, found = []) => {
    if (!node || typeof node !== 'object') return found
    if (Array.isArray(node)) node.forEach((x) => find(x, type, found))
    else {
      if (node.type === type) found.push(node)
      find(node.children, type, found)
    }
    return found
  }
  const out = draw({ drugs: ['Amoxicillin', 'Zinc'] })
  assert.equal(find(out, 'table').length, 1)
  assert.equal(text(find(out, 'caption')[0]), 'Prescriptions')
  assert.deepEqual(
    find(out, 'th').map((cell) => cell.props.scope + ' ' + text(cell)),
    ['col Drug', 'col Dose', 'row Amoxicillin', 'row Zinc']
  )
  assert.equal(find(out, 'td').length, 2)
})

test('a test finds a table by its name, reads its cells and presses inside it', async () => {
  const source = page(
    'for p in items key p.id { TableRow { Text(p.drug) Button("Take {p.drug}", onPress: take) } }'
  )
  const result = await runTests(
    'import "./Sheet.frame"\ntest "demo" {\n' +
      'mount Sheet(items: [Rx(id: 1, drug: "Amoxicillin", dose: "500 mg")])\n' +
      'expect Table("Prescriptions")\nexpect Text("Amoxicillin")\n' +
      'press "Take Amoxicillin"\nexpect Text("Taken 1")\n}',
    compile(source)
  )
  assert.equal(result.failed, 0, result.results[0].error?.message)
})

test('only a program with a table carries the code that draws one', () => {
  assert.match(emitReact(compile(page(loop))), /function drawTable\(/)
  const without = emitReact(
    compile('component A() { state n = 0 view { Palette("Ink", bind ink) } state ink = #000000 }')
  )
  assert.doesNotMatch(without, /function drawTable\(/)
})
