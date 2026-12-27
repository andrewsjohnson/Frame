// Keep one generation of checked declaration bodies per open entry. Never
// share mutable AST nodes between checks. Positions are relative to the
// declaration so inserting lines above it does not reuse stale locations.
const positions = new Set(['at', 'valueAt', 'methodAt', 'end', 'insert'])
function body(decl, base) {
  return JSON.stringify(decl, (key, value) =>
    positions.has(key) && typeof value === 'number' ? value - base : value
  )
}
function restore(text, base) {
  return JSON.parse(text, (key, value) =>
    positions.has(key) && typeof value === 'number' ? value + base : value
  )
}

// Only plain declarations have no side effects on the shared design sheet,
// model expansion, recovery policies or the IR feature flags. The normal
// checker runs for everything else, including newly introduced node kinds.
const ordinary = new Set([
  'state',
  'let',
  'edit',
  'literal',
  'binary',
  'chain',
  'unary',
  'ref',
  'call',
  'format',
  'lambda',
  'invoke',
  'list',
  'bind',
  'widget',
  'if',
  'for',
  'slot',
  'match',
  'choose',
  'cases',
  'with',
  'branch',
  'guard',
  'return',
  'function'
])
function reusable(node) {
  if (!node || typeof node !== 'object') return true
  if (node.k && !ordinary.has(node.k)) return false
  if (
    node.appearance ||
    node.skin ||
    node.mode ||
    node.part ||
    node.react ||
    node.js ||
    node.hostEffects ||
    node.namedStyle ||
    node.latest ||
    node.owns?.length ||
    node.performed
  )
    return false
  return Object.values(node).every(reusable)
}

// Recheck signatures every time. Body edits preserve the environment so
// callers can reuse their type checks. A different contract (including
// argument names, effect claims and host data shapes) invalidates all bodies.
// Cross-declaration passes such as recursion and placement always run.
function environment(ir) {
  const signature = ({ fields, actions, views, owns, value, ...contract }) => contract
  return JSON.stringify(
    [
      !!ir.project,
      ir.records,
      ir.unions,
      ir.sources,
      ir.functions.map(signature),
      ir.components.map(signature)
    ],
    (key, value) => (positions.has(key) && typeof value === 'number' ? undefined : value)
  )
}

export function editorCache() {
  let contract,
    current = new Map(),
    previous
  const stats = { checked: [], reused: [] }
  return {
    stats,
    begin(ir) {
      const next = environment(ir)
      previous = next === contract ? current : new Map()
      contract = next
      current = new Map()
      stats.checked = []
      stats.reused = []
    },
    check(decl, check) {
      const before = body(decl, decl.at)
      const prior = previous.get(decl.name)
      if (prior?.before === before) {
        Object.assign(decl, restore(prior.after, decl.at))
        current.set(decl.name, prior)
        stats.reused.push(decl.name)
        return
      }
      stats.checked.push(decl.name)
      check(decl)
      if (reusable(decl)) current.set(decl.name, { before, after: body(decl, decl.at) })
    }
  }
}
