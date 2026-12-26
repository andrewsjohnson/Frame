import test from 'node:test'
import assert from 'node:assert/strict'
import { compile, mount } from '../src/index.mjs'
import { drawTable, nextSort } from '../src/controls.mjs'

const page = (
  columns,
  args = ', sort: bind by, descending: bind down'
) => `component Sheet(word: String = "Drug") {
    state by = ""
    state down = false
    view {
        Table("Orders"${args}) {
${columns}
            TableRow { Text("a") Text("b") }
        }
    }
}`
const code = (source) => {
  try {
    compile(source)
    return 'ok'
  } catch (error) {
    return error.code + ' ' + error.message
  }
}
const two =
  'TableColumn("Drug", sortable: true)\nTableColumn("{word}", sortable: true, sortKey: "price")'

test('a sortable column is named by fixed text, its own or a key', () => {
  const m = mount(compile(page(two)))
  const args = m.getSnapshot().view[0].args
  assert.deepEqual(
    args.cols.map((col) => col.sort),
    ['Drug', 'price']
  )
  assert.deepEqual([args.sort.value, args.descending.value], ['', false])
  m.dispose()
})

test('each mistake in sorting has its own message', () => {
  const E = 'E0417 '
  assert.equal(
    code(page('TableColumn("{word}", sortable: true)\nTableColumn("B")')),
    E + 'Give this column a sortKey:, because its name is not fixed text'
  )
  assert.equal(
    code(page('TableColumn("A", sortKey: "a")\nTableColumn("B")')),
    E + 'sortKey: is for a column with sortable: true'
  )
  assert.equal(code(page(two, '')), E + 'A table with a sortable column binds sort: and descending:')
  assert.equal(
    code(page(two, ', sort: bind by')),
    E + 'Bind both sort: and descending: on a table that sorts'
  )
  assert.equal(
    code(page('TableColumn("A")\nTableColumn("B")')),
    E + 'Mark a column with sortable: true for sort: to follow'
  )
  assert.equal(
    code(page('TableColumn("A", sortable: true)\nTableColumn("B", sortable: true, sortKey: "A")')),
    E + 'Two sortable columns share a name. Give one a sortKey:'
  )
  assert.equal(
    code(page('TableColumn("A", sortable: 1)\nTableColumn("B")')),
    E + 'sortable is written as true or false'
  )
  assert.match(code(page(two).replace('state by = ""', 'state by = 0')), /^E0301/)
})

test('pressing a header sorts by it, then the other way, then not at all', () => {
  const p = (by, down) => ({ sort: { value: by }, descending: { value: down } })
  assert.deepEqual(nextSort(p('', false), 'Drug'), { by: 'Drug', down: false })
  assert.deepEqual(nextSort(p('Drug', false), 'Drug'), { by: 'Drug', down: true })
  assert.deepEqual(nextSort(p('Drug', true), 'Drug'), { by: '', down: false })
  assert.deepEqual(nextSort(p('Drug', true), 'price'), { by: 'price', down: false })
})

const h = (type, props, ...children) => ({
  type,
  props: props ?? {},
  children: children.flat(9).filter((x) => x != null)
})
test('a sortable header is a button, and only the sorted column says which way', () => {
  const pressed = []
  const draw = (by, down) =>
    drawTable(
      h,
      {
        kind: 'Table',
        args: {
          label: 'Orders',
          headers: ['Drug', 'Price', 'Note'],
          cols: [{ sort: 'Drug' }, { sort: 'price', numeric: true }, {}],
          sort: { value: by },
          descending: { value: down }
        },
        children: []
      },
      {},
      'k',
      () => null,
      { sort: (key) => pressed.push(key) }
    ).children[0].children[0].children
  const [drug, price, note] = draw('price', true)
  assert.equal(drug.props['aria-sort'], undefined)
  assert.equal(price.props['aria-sort'], 'descending')
  assert.equal(price.props['data-numeric'], 'true')
  assert.deepEqual([drug.children[0].type, drug.children[0].children[0]], ['button', 'Drug'])
  assert.equal(drug.children[0].children[1].props['aria-hidden'], 'true')
  assert.equal(note.children[0], 'Note')
  drug.children[0].props.onClick()
  price.children[0].props.onClick()
  assert.deepEqual(pressed, ['Drug', 'price'])
  assert.equal(draw('Drug', false)[0].props['aria-sort'], 'ascending')
})
