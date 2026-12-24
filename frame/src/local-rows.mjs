import { FrameError } from './parser.mjs'
import { normalize } from './values.mjs'

// The planner admits no whole-list expressions except initialization,
// direct keyed iteration and checked counts. A mount can therefore give
// each record an independent slot. Inputs and record values stay immutable.
export function localRows(ir, plan, derived, run) {
  const counts = new Map()
  for (const i of plan.rows.counts) {
    const value = derived[i].value.args[0].value
    const filter = value.target === 'builtin' && value.name === 'filter'
    const list = filter ? value.args[0].value : value
    counts.set(derived[i], {
      name: list.path[0],
      deps: plan.derived[i],
      test: filter ? value.args[1].value : null
    })
  }
  let expanded = plan.views.length
  for (const [start, end] of Object.entries(plan.rows.ends)) expanded -= end - Number(start) - 1

  function initial(f, data) {
    const expr = f.value
    const items =
      expr.k === 'ref'
        ? data[expr.path[0]]
        : normalize(
            ir,
            f.type,
            expr.items.map((item) =>
              Object.fromEntries(item.args.map((arg) => [arg.name, run(arg.value, data)]))
            )
          )
    return items.map((value) => ({ value }))
  }
  function prepare(cell, data, start, prepareChildren) {
    const { v } = cell
    const name = v.list.path[0]
    const items = data[name]
    const end = plan.rows.ends[start]
    const width = end - start - 1
    const keys = new Set()
    cell.rows = items.map((slot, index) => {
      expanded += width
      if (expanded > 4096) throw new FrameError('R0601', 'View exceeds 4096 nodes', v.at)
      const key = slot.value[v.key.path[1]]
      if (keys.has(key))
        throw new FrameError(
          'R0602',
          'Duplicate list key ' + JSON.stringify(key) + (v.binding ? ' in writable source' : ''),
          v.key.at,
          'Choose a unique, stable key for each item.'
        )
      keys.add(key)
      const row = { key, slot, index, mask: cell.mask }
      row.children = prepareChildren(row)
      return row
    })
    return end
  }
  function derive(f, data, edit, dirty, stats) {
    const count = counts.get(f)
    if (!count) return run(f.value, data)
    const items = data[count.name]
    const test = count.test
    if (!test) return items.length
    const scope = { ...data }
    const matches = (value) => {
      scope[test.params[0].name] = value
      return Number(run(test.body, scope))
    }
    // A changed outer dependency can affect the predicate for every row.
    if (edit && items[edit.index] === edit.slot && !(count.deps & dirty & ~edit.mask)) {
      const result = data[f.name] + matches(edit.value) - matches(edit.slot.value)
      if (stats)
        stats.push(
          Object.freeze({
            field: f.name,
            operation: 'count',
            at: f.value.at,
            input: items.length,
            output: result,
            mode: 'delta',
            evaluated: 2,
            reused: items.length - 1
          })
        )
      return result
    }
    let n = 0
    for (const slot of items) n += matches(slot === edit?.slot ? edit.value : slot.value)
    if (stats)
      stats.push(
        Object.freeze({
          field: f.name,
          operation: 'count',
          at: f.value.at,
          input: items.length,
          output: n,
          mode: 'full',
          evaluated: items.length,
          reused: 0
        })
      )
    return n
  }
  function visit(cell, data, dirty, entering, changed, edit, stage) {
    const scope = { ...data }
    function row(entry) {
      scope[cell.v.item] = entry.slot === edit?.slot ? edit.value : entry.slot.value
      if (cell.v.index) scope[cell.v.index] = entry.index
      stage(entry.children, scope, dirty, entering, changed, edit)
    }
    // Another list or a derived value used inside these rows may also
    // have changed. Restrict traversal only when this one input is dirty.
    if (!entering && edit?.mask === cell.mask && !(cell.subtree & dirty & ~cell.mask))
      row(cell.rows[edit.index])
    else for (const entry of cell.rows) row(entry)
  }
  return { initial, prepare, derive, visit, input: (type, value) => normalize(ir, type, value) }
}
