import { fail } from './parser.mjs'
import { makeSheet } from './style-check.mjs'
import { withCollations } from './collation-plan.mjs'
import { withClocks, withNumbers } from './time-plan.mjs'

// Follow resolved identifiers only. Calls, function values, and source
// requests already have their canonical names after linking and lowering.
function walk(node, visit, seen = new Set()) {
  if (!node || typeof node !== 'object' || seen.has(node)) return
  seen.add(node)
  visit(node)
  for (const child of Object.values(node)) walk(child, visit, seen)
}

export function visitDependencies(decl, edge) {
  walk(decl, (node) => {
    if (node.k === 'widget' && node.component) edge('components', node)
    if (node.k === 'function' || node.target === 'fn' || node.target === 'foreign')
      edge('functions', node)
    if (node.k === 'request' || node.target === 'read' || node.target === 'mutation')
      edge('sources', node)
  })
}

const byName = (rows) => new Map(rows.map((d) => [d.name, d]))
const isServer = (d) => d?.placement === 'server'
const errors = {
  components: ['component', 'E1120'],
  functions: ['function', 'E1121'],
  sources: ['source', 'E1122']
}

// Crossing into a client component stops the server traversal at the call.
// Its arguments, including the key, are still computed on the server.
function collect(ir, entries, server) {
  const declarations = {
    components: byName(ir.components),
    functions: byName(ir.functions),
    sources: byName(ir.sources)
  }
  const used = new Set(),
    roots = new Set(),
    path = []
  function edge(kind, node) {
    const target = declarations[kind].get(node.name)
    if (!target) return
    if (server && kind === 'components' && !isServer(target)) {
      roots.add(node.name)
      return
    }
    if (!server && isServer(target)) {
      const [noun, code] = errors[kind]
      fail(
        node,
        'Server ' + noun + ' ' + target.name + ' cannot run in client ' + path[0],
        code,
        [...path, target.name].join(' → ') + '. Pass the result as data from a server component.'
      )
    }
    follow(target)
  }
  function follow(decl) {
    if (used.has(decl)) return
    used.add(decl)
    path.push(decl.name)
    visitDependencies(decl, edge)
    path.pop()
  }
  for (const entry of entries) follow(entry)
  return { used, roots: [...roots] }
}

export function checkPlacement(ir) {
  if (![ir.components, ir.functions, ir.sources].some((rows) => rows.some(isServer))) return
  // Validate even components that are currently unreferenced. Unmarked
  // helpers are shared, so their legality depends on where they are called.
  collect(ir, [...ir.components.filter((c) => !isServer(c)), ...ir.models], false)
}

// Follow types separately so records nested under lists, function types and
// generic variants keep exactly the schemas the runtime needs to validate.
function dataTypes(ir, used) {
  const types = byName([...ir.records, ...ir.unions])
  const pending = [...used]
  function add(type) {
    for (const name of type?.match(/[A-Za-z_]\w*/g) ?? []) {
      const def = types.get(name)
      if (!def || used.has(def)) continue
      used.add(def)
      pending.push(def)
    }
  }
  for (const def of pending) {
    walk(def, (node) => {
      add(node.type)
      add(node.result)
      add(node.failureType)
      for (const type of node.types ?? []) add(type)
    })
  }
}

// Rule indices address the original program's flat table. Rebuild both the
// table and CSS from live atoms so discarded literals and token values do
// not appear in the other target, including under media/container queries.
function splitDesign(ir, program) {
  const original = ir.design
  if (!original || !program.entry) return
  const refs = new Map(),
    skins = new Set(),
    tokens = new Set(['colors.focus'])
  function cssTokens(css) {
    for (const [, group, name] of css?.matchAll(/var\(--frame-(colors|space|radius)-(\w+)\)/g) ?? [])
      tokens.add(group + '.' + name)
  }
  let mode = false
  walk(program, (node) => {
    if (node.k === 'widget') {
      if (node.skin) skins.add(node.skin)
      if (node.mode) mode = true
    }
    if (node.k !== 'styleAtom') return
    if (!refs.has(node.index)) refs.set(node.index, [])
    refs.get(node.index).push(node)
    for (const field of node.input?.vals ?? []) cssTokens(field.css)
  })
  if (!refs.size && !skins.size && !mode) return
  const rules = [],
    atoms = new Map()
  for (const [index, rule] of original.rules.entries()) {
    const nodes = refs.get(index)
    if (!nodes) continue
    for (const n of nodes) n.index = rules.length
    const item = { ...rule, context: [...rule.context] }
    if (!atoms.has(rule.atom)) atoms.set(rule.atom, { ...item, atom: 'a' + atoms.size.toString(36) })
    item.atom = atoms.get(rule.atom).atom
    rules.push(item)
    cssTokens(rule.css)
  }
  // The first declared theme seeds default values even in an unrelated
  // module. Do not expose that module's name for an unused base theme.
  const select = (values) =>
    Object.fromEntries(Object.entries(values).filter(([key]) => tokens.has(key)))
  const base = ir.themes.find((t) => t.name === original.primary)
  let primary = original.primary
  if (base && !skins.has(primary) && !base.values.some((v) => tokens.has(v.name))) {
    primary = 'Default'
    for (let i = 2; skins.has(primary); i++) primary = 'Default' + i
  }
  const themes = {}
  for (const [name, t] of Object.entries(original.themes)) {
    if (name === original.primary || skins.has(name))
      themes[name === original.primary ? primary : name] = {
        values: select(t.values),
        dark: select(t.dark)
      }
  }
  if (primary === original.primary) skins.add(primary)
  const query = rules.some((rule) => rule.context.some((c) => c.startsWith('width ')))
  program.design = { primary, themes, rules, ...makeSheet(primary, themes, [...atoms.values()], query) }
  program.themes = structuredClone(
    ir.themes
      .filter((t) => skins.has(t.name))
      .map((t) => ({ ...t, values: t.values.filter((v) => tokens.has(v.name)) }))
  )
}

function subset(ir, used, entry) {
  dataTypes(ir, used)
  // Whitelist executable sections. Model instances have already been
  // expanded. Never copy an unsplit accelerator or the module symbol table.
  const result = { version: ir.version, entry, models: [], themes: [] }
  for (const key of ['components', 'functions', 'sources', 'records', 'unions'])
    result[key] = ir[key].filter((d) => used.has(d))
  const program = structuredClone(result)
  for (const c of program.components) c.owns = []
  splitDesign(ir, program)
  return withNumbers(withClocks(withCollations(program), ir.clocks), ir.numbers)
}

export function splitProgram(ir) {
  const components = byName(ir.components)
  const entry = components.get(ir.entry)
  if (!entry) throw Error('A Frame entry component is required')
  const serverEntry = isServer(entry)
  const { used, roots } = collect(ir, serverEntry ? [entry] : [], true)
  if (!serverEntry) roots.push(entry.name)
  const client = collect(
    ir,
    roots.map((name) => components.get(name)),
    false
  )
  return {
    server: subset(ir, used, serverEntry ? entry.name : null),
    client: subset(ir, client.used, roots[0] ?? null),
    roots
  }
}

// Only the entry's public functions cross the JS boundary. Follow resolved
// calls, including higher-order helpers, with the client placement rules.
export function functionLibrary(ir) {
  const root = ir.project?.files.find((f) => f.file === ir.project.entry)
  const functions = byName(ir.functions)
  const exports = []
  for (const name of root?.exports ?? []) {
    const fn = functions.get(root.symbols[name])
    if (!fn) continue
    if (name === 'then') fail(fn, 'Rename then to avoid JavaScript promise assimilation', 'E1603')
    if (fn.hostEffects) fail(fn, 'JavaScript library exports must be pure', 'E2103')
    if (isServer(fn)) fail(fn, 'Cannot export a server function to JavaScript', 'E1601')
    if (
      fn.param ||
      [...fn.params.map((p) => p.type), fn.result].some(
        (t) => t.includes('(') || /\b(Style|Paths|Action|Binding|View)\b/.test(t)
      )
    )
      fail(fn, 'Use a concrete data signature for JavaScript export ' + name, 'E1602')
    exports.push({ name, fn })
  }
  if (!exports.length) throw Error('Add an export fn declaration to the entry file for --target js')
  const { used } = collect(
    ir,
    exports.map((e) => e.fn),
    false
  )
  dataTypes(ir, used)
  const program = {}
  for (const key of ['records', 'unions', 'functions']) program[key] = ir[key].filter((d) => used.has(d))
  // The functions are the program's own, so they keep their places in its list.
  if (ir.numbers) program.numbers = ir.numbers
  return { program: withCollations(program), exports }
}
