// A Time carries the wording for its language and style: month names, a
// pattern, or the words for "3 minutes ago". Keep one copy of each in the
// program and have every Time point at it by position.
export function withClocks(program, from = program.clocks) {
  const places = new Map()
  const table = []
  function visit(node) {
    if (!node || typeof node !== 'object') return
    if (node.k === 'widget' && node.clock !== undefined) {
      // A copy of part of a program still points into the whole program's list.
      const wording = typeof node.clock === 'number' ? from[node.clock] : node.clock
      const key = JSON.stringify(wording)
      if (!places.has(key)) places.set(key, table.push(wording) - 1)
      node.clock = places.get(key)
    }
    for (const [name, child] of Object.entries(node)) if (name !== 'clock') visit(child)
  }
  visit(program.components)
  delete program.clocks
  if (table.length) program.clocks = table
  return program
}

// The same for how a language writes a number. Any expression can hold one,
// in a component or in a function.
export function withNumbers(program, from = program.numbers) {
  const places = new Map()
  const table = []
  function visit(node) {
    if (!node || typeof node !== 'object') return
    if (node.k === 'call' && node.number !== undefined) {
      const rules = typeof node.number === 'number' ? from[node.number] : node.number
      const key = JSON.stringify(rules)
      if (!places.has(key)) places.set(key, table.push(rules) - 1)
      node.number = places.get(key)
    }
    for (const [name, child] of Object.entries(node)) if (name !== 'number') visit(child)
  }
  visit(program.components)
  visit(program.functions)
  delete program.numbers
  if (table.length) program.numbers = table
  return program
}
