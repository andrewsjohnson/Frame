import * as data from './collation-data.mjs'

export const sortLanguages = Object.keys(data.languages)
const tables = new Map()

// Join slices of the shared order and a language's own rows into one table.
export function collationTable(locale) {
  const own = data.languages[locale]
  const order = []
  const add = (row) => {
    if (typeof row !== 'string') order.push(row)
    else if (typeof order.at(-1) === 'string') order[order.length - 1] += '\n' + row
    else order.push(row)
  }
  for (const part of own.order)
    if (Array.isArray(part)) data.root.rows.slice(...part).forEach(add)
    else add(part)
  const { same, expand, doubled, long, marks, compose } = { ...data.root, ...own }
  return { order, same, expand, doubled, long, marks, compose }
}

// Embed the rules that a program names. Server and client programs differ, so
// a language used only on the server adds nothing to the browser's download.
export function withCollations(program) {
  const found = new Set()
  function visit(node) {
    if (!node || typeof node !== 'object') return
    if (node.target === 'builtin' && node.name === 'sortBy' && node.locale) found.add(node.locale)
    for (const child of Object.values(node)) visit(child)
  }
  visit([program.functions, program.components])
  delete program.collations
  for (const name of [...found].sort()) {
    if (!tables.has(name)) tables.set(name, collationTable(name))
    ;(program.collations ??= {})[name] = tables.get(name)
  }
  return program
}
