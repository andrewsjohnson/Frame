import test from 'node:test'
import assert from 'node:assert/strict'
import { compile, createServerPage, mount, splitProgram } from '../src/index.mjs'
import { drawTable, drawTableRow } from '../src/controls.mjs'
import { localPlan } from '../src/local-plan.mjs'
import { frameLayout } from '../src/design.mjs'

const page = (
  columns,
  rows = 'for o in items key o.id { TableRow { Text(o.drug) Text("{o.qty}") Text("x") } }',
  args = ''
) =>
  `record Order { id: Int, drug: String, qty: Int }
component Sheet(items: List<Order>, word: String = "Drug") {
    state taken = 0
    action take() { edit { taken += 1 } }
    view {
        Table("Orders"${args}) {
${columns}
${rows}
        }
        Button("Take {taken}", onPress: take)
    }
}`
const three =
  'TableColumn("{word}", pin: "start", width: 160px)\nTableColumn("Qty", numeric: true)\nTableColumn("Note", align: "center")'
const items = [
  { id: 1, drug: 'Amoxicillin', qty: 2 },
  { id: 2, drug: 'Zinc', qty: 30 }
]
const code = (source) => {
  try {
    compile(source)
    return 'ok'
  } catch (error) {
    return error.code + ' ' + error.message
  }
}

test('columns are described before the rows, and their names become the headers', () => {
  const m = mount(compile(page(three)), { props: { items, word: 'Medicine' } })
  const table = m.getSnapshot().view[0]
  assert.deepEqual(table.args.headers, ['Medicine', 'Qty', 'Note'])
  assert.deepEqual(table.args.cols, [
    { pin: 'start', width: 160, offset: 0, edge: true },
    { numeric: true },
    { align: 'center' }
  ])
  assert.equal(table.args.scrolls, true)
  // Each row carries the same description, and no column is a child.
  assert.equal(table.children.length, 2)
  assert.equal(table.children[0].args.cols, table.args.cols)
  m.dispose()
})

test('each mistake in a column has its own message', () => {
  const E = 'E0417 '
  assert.equal(
    code(page(three, undefined, ', headers: ["a", "b", "c"]')),
    E + 'Name the columns with headers: or with TableColumn, not with both'
  )
  assert.equal(
    code(page('TableColumn("A")\nTableRow { Text("a") }\nTableColumn("B")', '')),
    E + 'Write every TableColumn before the rows'
  )
  assert.equal(
    code(page('TableColumn("A", align: "right")', 'TableRow { Text("a") }')),
    E + 'align is written as "start", "center" or "end"'
  )
  assert.equal(
    code(page('TableColumn("A", pin: "left")', 'TableRow { Text("a") }')),
    E + 'pin on a column is written as "start" or "end"'
  )
  assert.equal(
    code(page('TableColumn("A", width: 0px)', 'TableRow { Text("a") }')),
    E + 'width is written as a length, such as 120px'
  )
  assert.equal(
    code(page('TableColumn("A", sort: true)', 'TableRow { Text("a") }')),
    E + 'A TableColumn takes a name, align:, numeric:, pin:, width:, sortable: and sortKey:'
  )
  assert.equal(
    code(page('TableColumn("A")\nTableColumn("B", pin: "start")', 'TableRow { Text("a") Text("b") }')),
    E + 'Columns pinned to the start come first'
  )
  assert.equal(
    code(page('TableColumn("A", pin: "end")\nTableColumn("B")', 'TableRow { Text("a") Text("b") }')),
    E + 'Columns pinned to the end come last'
  )
  assert.equal(
    code(
      page(
        'TableColumn("A", pin: "start")\nTableColumn("B", pin: "start")',
        'TableRow { Text("a") Text("b") }'
      )
    ),
    E + 'Give width: to the pinned column before this one, so this one knows where to stay'
  )
  assert.equal(
    code(page('TableColumn("A")', 'TableRow { Text("a") Text("b") }')),
    E + 'A row has one cell for each of the 1 headers, and this one has 2'
  )
  assert.equal(
    code('component A() { view { TableColumn("A") } }'),
    E + 'A TableColumn is written inside a Table, before its rows'
  )
  assert.equal(
    code(page('TableColumn("A")', 'TableRow(pin: "left") { Text("a") }')),
    E + 'pin on a row is written as "top" or "bottom"'
  )
  assert.equal(
    code(page('TableColumn("A")', 'for o in items key o.id { TableRow(pin: "top") { Text("a") } }')),
    E + 'A pinned row is written directly in the Table, outside a loop or a branch'
  )
})

test('pinned columns on each side know where to stay', () => {
  const ir = compile(
    page(
      'TableColumn("A", pin: "start", width: 100px)\nTableColumn("B", pin: "start", width: 50px)\nTableColumn("C", pin: "start")\n' +
        'TableColumn("D")\nTableColumn("E", pin: "end")\nTableColumn("F", pin: "end", width: 40px)',
      'TableRow { Text("a") Text("b") Text("c") Text("d") Text("e") Text("f") }'
    )
  )
  const m = mount(ir, { props: { items } })
  assert.deepEqual(
    m.getSnapshot().view[0].args.cols.map((col) => [col.pin, col.offset, col.edge]),
    [
      ['start', 0, undefined],
      ['start', 100, undefined],
      ['start', 150, true],
      [undefined, undefined, undefined],
      ['end', 40, true],
      ['end', 0, undefined]
    ]
  )
  m.dispose()
})

const h = (type, props, ...children) => ({
  type,
  props: props ?? {},
  children: children.flat(9).filter((x) => x != null)
})
const cols = [
  { pin: 'start', width: 160, offset: 0, edge: true },
  { numeric: true },
  { align: 'center' }
]
const row = (args) => ({ kind: 'TableRow', args: { cols, ...args }, children: ['a', 'b', 'c'] })
const drawRow = (v) => drawTableRow(h, v, {}, 'k', (cell) => cell)
test('cells carry their column’s alignment, figures and place', () => {
  const tr = drawRow(row({ header: true }))
  assert.deepEqual(
    tr.children.map((cell) => [
      cell.type,
      cell.props['data-align'],
      cell.props['data-numeric'],
      cell.props['data-pin']
    ]),
    [
      ['th', undefined, undefined, 'start'],
      ['td', 'end', 'true', undefined],
      ['td', 'center', undefined, undefined]
    ]
  )
  assert.deepEqual(tr.children[0].props.style, {
    width: '160px',
    minWidth: '160px',
    maxWidth: '160px',
    boxSizing: 'border-box',
    insetInlineStart: '0px'
  })
  assert.equal(tr.children[0].props['data-pin-edge'], 'start')
  assert.equal(tr.children[1].props.style, undefined)
})

test('a table that scrolls is a named region the keyboard reaches, and pinned rows join the head and foot', () => {
  const out = drawTable(
    h,
    {
      kind: 'Table',
      args: { label: 'Orders', headers: ['Drug', 'Qty', 'Note'], cols, scrolls: true },
      children: [row({ pin: 'bottom' }), row({}), row({ pin: 'top' })]
    },
    { className: 'frame-table' },
    'k',
    drawRow
  )
  assert.equal(out.type, 'div')
  assert.deepEqual(
    [
      out.props.role,
      out.props['aria-label'],
      out.props.tabIndex,
      out.props['data-scroll'],
      out.props.className
    ],
    ['region', 'Orders', 0, 'true', 'frame-table']
  )
  const table = out.children[0]
  assert.equal(table.type, 'table')
  assert.equal(table.props['aria-label'], 'Orders')
  assert.deepEqual(
    table.children.map((part) => part.type + ':' + part.children.length),
    ['thead:2', 'tbody:1', 'tfoot:1']
  )
  assert.equal(table.children[0].props['data-stick'], 'true')
  assert.equal(table.children[0].children[0].children[1].props['data-numeric'], 'true')

  // Without pins or a height the table is itself the control, as before.
  const plain = drawTable(
    h,
    { kind: 'Table', args: { label: 'Orders', headers: ['Drug'], stickyHeader: true }, children: [] },
    {},
    'k',
    drawRow
  )
  assert.equal(plain.type, 'table')
  assert.equal(plain.props['data-sticks'], 'true')
  assert.equal(plain.children[0].props['data-stick'], 'true')
  const old = drawTable(
    h,
    { kind: 'Table', args: { label: 'Orders', headers: ['Drug'] }, children: [] },
    {},
    'k',
    drawRow
  )
  assert.deepEqual(
    Object.keys(old.props).filter((k) => old.props[k] !== undefined),
    ['key', 'aria-label']
  )
  assert.deepEqual(old.children[0].props, {})
})

test('a height makes the table scroll inside it, and a sticky header alone does not', () => {
  const scrolls = (source) => {
    const m = mount(compile(source), { props: { items } })
    const args = m.getSnapshot().view[0].args
    m.dispose()
    return args.scrolls === true
  }
  assert.equal(scrolls(page('TableColumn("A")', 'TableRow { Text("a") }', ', height: 200px')), true)
  assert.equal(
    scrolls(page('TableColumn("A")', 'TableRow { Text("a") }', ', stickyHeader: true')),
    false
  )
})

test('a server page writes the same columns', () => {
  const ir = compile(`server component Page(drugs: List<String>) {
    view {
        Table("Orders", stickyHeader: true) {
            TableColumn("Drug", pin: "start")
            TableColumn("Qty", numeric: true)
            for drug in drugs key drug { TableRow { Text(drug) Text("1") } }
            TableRow(pin: "bottom") { Text("Total") Text("2") }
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
  assert.equal(find(out, 'tfoot').length, 1)
  assert.equal(find(out, 'thead')[0].props['data-stick'], 'true')
  assert.deepEqual(
    find(out, 'td').map((cell) => cell.props['data-numeric'] ?? cell.props['data-pin']),
    ['start', 'true', 'start', 'true', 'start', 'true']
  )
  assert.equal(find(out, 'div').filter((node) => node.props.role === 'region').length, 1)
})

test('described columns use the full runtime, and the old form keeps the smaller one', () => {
  const small = (args, columns) => `component Sheet() {
    state taken = 0
    action take() { edit { taken += 1 } }
    view {
        Table("Orders"${args}) {
            ${columns}
            TableRow { Text("a") Text("{taken}") }
        }
        Button("Take", onPress: take)
    }
}`
  const why = []
  assert.equal(
    localPlan(compile(small('', 'TableColumn("Drug")\nTableColumn("Qty")')), (x) => why.push(x.reason)),
    null
  )
  assert.match(why[0], /Table/)
  assert.ok(localPlan(compile(small(', headers: ["Drug", "Qty"]', ''))))
})

test('the styles keep sticky parts in view with figures of equal width', () => {
  for (const rule of [
    '[data-numeric]{font-variant-numeric:tabular-nums}',
    'thead[data-stick]{position:sticky;inset-block-start:0',
    'tfoot{position:sticky;inset-block-end:0',
    '[data-pin]{position:sticky',
    '[data-scroll]{overflow:auto}'
  ])
    assert.ok(frameLayout.includes(rule), rule)
})
