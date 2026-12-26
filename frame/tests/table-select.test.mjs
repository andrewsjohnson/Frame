import test from 'node:test'
import assert from 'node:assert/strict'
import { compile, mount } from '../src/index.mjs'
import {
  drawTable,
  drawTableRow,
  rowIds,
  rowSelectLabel,
  toggleRow,
  toggleRows
} from '../src/controls.mjs'

const page = (rows, args = ', selected: bind picked', state = 'state picked: List<Int> = [2]') =>
  `record Order { id: Int, drug: String }
component Sheet(items: List<Order>) {
    ${state}
    view {
        Table("Orders"${args}) {
            TableColumn("Drug", pin: "start")
            TableColumn("Note")
${rows}
        }
    }
}`
const loop = 'for o in items key o.id { TableRow(id: o.id) { Text(o.drug) Text("n") } }'
const items = [
  { id: 1, drug: 'Zinc' },
  { id: 2, drug: 'Amoxicillin' }
]
const code = (source) => {
  try {
    compile(source)
    return 'ok'
  } catch (error) {
    return error.code + ' ' + error.message
  }
}

test('each row that can be chosen carries its id and the table’s list', () => {
  const m = mount(compile(page(loop + '\nTableRow(pin: "bottom") { Text("Total") Text("") }')), {
    props: { items }
  })
  const table = m.getSnapshot().view[0]
  assert.deepEqual(table.args.selected.value, [2])
  const [first, second, total] = table.children
  assert.deepEqual([first.args.id, first.args.selected.value], [1, [2]])
  assert.deepEqual(first.args.selected.path, table.args.selected.path)
  assert.equal(second.args.id, 2)
  // A pinned row is not chosen. It keeps an empty cell so columns line up.
  assert.deepEqual([total.args.blank, total.args.selected], [true, undefined])
  assert.deepEqual(rowIds(table.children), [1, 2])
  m.bind(table.args.selected.path, toggleRow(table.args.selected.value, 1))
  assert.deepEqual(m.getSnapshot().view[0].children[0].args.selected.value, [2, 1])
  m.dispose()
})

test('each mistake in choosing rows has its own message', () => {
  const E = 'E0417 '
  assert.equal(code(page(loop)), 'ok')
  assert.equal(
    code(page(loop, ', selected: bind picked, selectLabel: "Välj", selectAllLabel: "Välj alla"')),
    'ok'
  )
  assert.equal(
    code(page(loop.replace('o.id) {', 'o.drug) {'), undefined, 'state picked: List<String> = []')),
    'ok'
  )
  assert.equal(
    code(page('TableRow { Text("a") Text("b") }')),
    E + 'Give each row an id:, such as TableRow(id: item.id)'
  )
  assert.equal(code(page(loop, '')), E + 'id: is for a row in a table that binds selected:')
  assert.equal(
    code(page('TableRow(pin: "top", id: 1) { Text("a") Text("b") }')),
    E + 'A pinned row is not chosen, so it takes no id:'
  )
  assert.equal(
    code(page('TableRow(id: 1, selected: bind picked) { Text("a") Text("b") }')),
    E + 'selected: is written on the Table'
  )
  assert.equal(
    code(page('TableRow { Text("a") Text("b") }', ', selectLabel: "Pick"')),
    E + 'selectLabel: and selectAllLabel: are for a table that binds selected:'
  )
  assert.equal(
    code(page(loop, undefined, 'state picked: List<Bool> = []')),
    E + 'selected: binds a List<Int> or a List<String> of row ids'
  )
  // The id is the type the list holds.
  assert.match(code(page(loop.replace('o.id) {', 'o.drug) {'))), /^E0301/)
})

test('the list keeps its order, and the header works on the rows shown', () => {
  assert.deepEqual(toggleRow([3, 1], 2), [3, 1, 2])
  assert.deepEqual(toggleRow([3, 1, 2], 1), [3, 2])
  assert.deepEqual(toggleRows([9, 1], [1, 2, 3]), [9, 1, 2, 3])
  // Clearing leaves rows chosen on another page.
  assert.deepEqual(toggleRows([9, 1, 2, 3], [1, 2, 3]), [9])
  assert.deepEqual(toggleRows(['a'], []), ['a'])
})

const h = (type, props, ...children) => ({
  type,
  props: props ?? {},
  children: children.flat(9).filter((x) => x != null)
})
const cols = [{ pin: 'start', offset: 0, edge: true }, {}]
const row = (id, list, more = {}) => ({
  kind: 'TableRow',
  args: { cols, id, selected: { value: list }, ...more },
  children: [
    { kind: 'Text', args: { text: 'Drug ' + id } },
    { kind: 'Text', args: { text: 'n' } }
  ]
})
test('a row’s checkbox is named by the row and writes the list', () => {
  const written = []
  const on = { select: (list) => written.push(list) }
  const tr = drawTableRow(h, row(2, [2, 5]), {}, 'k', (cell) => cell.args.text, on)
  assert.equal(tr.props['aria-selected'], true)
  const [check, drug] = tr.children
  assert.deepEqual(
    [check.type, check.props['data-select'], check.props['data-pin']],
    ['td', 'true', 'start']
  )
  const box = check.children[0]
  assert.deepEqual(
    [box.props.type, box.props.checked, box.props['aria-label']],
    ['checkbox', true, 'Select Drug 2']
  )
  box.props.onChange()
  assert.deepEqual(written, [[5]])
  // The first pinned column stays beside the checkboxes.
  assert.equal(drug.props.style.insetInlineStart, '40px')
  assert.equal(rowSelectLabel(row(7, [], { selectLabel: 'Välj' })), 'Välj Drug 7')

  const blank = drawTableRow(
    h,
    { kind: 'TableRow', args: { cols, blank: true }, children: ['a', 'b'] },
    {},
    'k',
    (cell) => cell
  )
  assert.deepEqual(
    [blank.children[0].type, blank.children[0].children.length, blank.children.length],
    ['td', 0, 3]
  )
  assert.equal(blank.props['aria-selected'], undefined)
})

test('the header’s checkbox shows all, some or none of the rows shown', () => {
  const written = []
  const head = (list, ids = [1, 2]) => {
    const table = drawTable(
      h,
      {
        kind: 'Table',
        args: {
          label: 'Orders',
          headers: ['Drug', 'Note'],
          cols,
          scrolls: true,
          selected: { value: list }
        },
        children: ids.map((id) => row(id, list))
      },
      {},
      'k',
      () => null,
      { select: (next) => written.push(next) }
    ).children[0]
    const cell = table.children[0].children[0].children[0]
    const mark = {}
    cell.children[0].props.ref(mark)
    return {
      cell,
      box: cell.children[0],
      mixed: mark.indeterminate,
      cells: table.children[0].children[0].children
    }
  }
  const none = head([9])
  assert.deepEqual(
    [none.cell.type, none.cell.props.scope, none.box.props['aria-label']],
    ['th', 'col', 'Select all rows']
  )
  assert.deepEqual([none.box.props.checked, none.mixed], [false, false])
  assert.equal(none.cells.length, 3)
  assert.equal(none.cells[1].props.style.insetInlineStart, '40px')
  assert.deepEqual([head([1]).box.props.checked, head([1]).mixed], [false, true])
  assert.deepEqual([head([2, 1]).box.props.checked, head([2, 1]).mixed], [true, false])
  none.box.props.onChange()
  head([9, 2, 1]).box.props.onChange()
  assert.deepEqual(written, [[9, 1, 2], [9]])
  assert.equal(head([], []).box.props.disabled, true)
})
