// Build from the checked, file-relative IR. A spelling alone cannot tell
// a field from a label, a string, a record property, or a shadowing lambda.
import { scan } from '../src/parser.mjs'

export function indexLocals(text, ir) {
  const tokens = scan(text)
  const tokenByOffset = new Map(tokens.map((t, i) => [t.at, i]))
  const occurrences = new Map()
  function site(binding, at, short) {
    const end = at + binding.name.length
    if (text.slice(at, end) !== binding.name || /\w/.test(text[end] ?? '')) return
    // A text match repeats its subject for each case. Rename it once.
    if (occurrences.get(at)?.binding === binding) return
    const ref = { at, end, binding, short }
    binding.refs.push(ref)
    occurrences.set(at, ref)
  }
  function declare(scope, node, kind, { skip = 0, name = node.name, type = node.type, component } = {}) {
    const at = tokens[tokenByOffset.get(node.at) + skip]?.at
    // Ignore synthesized declarations such as expanded model fields.
    if (!name || name.includes('$') || at == null || text.slice(at, at + name.length) !== name) return
    const binding = { kind, name, at, type, component, refs: [] }
    scope.set(name, binding)
    site(binding, at)
  }
  function visit(node, scope, parent) {
    if (!node || typeof node !== 'object') return
    if (node.k === 'lambda') {
      const block = new Map(scope)
      for (const p of node.params) declare(block, p, 'lambda')
      return visit(node.body, block)
    }
    if (node.k === 'for') {
      visit(node.list, scope)
      const block = new Map(scope)
      declare(block, node, 'row', { name: node.item, skip: 1, type: node.list.type?.slice(5, -1) })
      visit(node.key, block)
      if (node.index) declare(block, node, 'row', { name: node.index, skip: 3, type: 'Int' })
      return visit(node.children, block)
    }
    if (node.k === 'if' || (node.k === 'choose' && node.capture)) {
      visit(node.test, scope)
      const block = new Map(scope)
      if (node.capture) declare(block, node, 'capture', { name: node.capture, skip: 2 })
      visit(node.yes, block)
      return visit(node.no, scope)
    }
    if (node.k === 'match' || node.k === 'recover') {
      visit(node.value, scope)
      for (const arm of node.arms) {
        const block = new Map(scope)
        arm.names.forEach((name, i) => declare(block, arm, 'case', { name, skip: 2 + i * 2 }))
        visit(arm.body, block)
      }
      return
    }
    const root =
      node.k === 'ref'
        ? node.path[0]
        : node.k === 'call' && node.target === 'event'
          ? node.name
          : node.k === 'slot' && !node.children
            ? node.name
            : null
    const binding = root && scope.get(root)
    if (binding) site(binding, node.at, parent?.shorthand ? parent.end : undefined)
    for (const child of Object.values(node)) visit(child, scope, node)
  }
  for (const fn of ir.functions) {
    if (fn.at < 0 || fn.js) continue
    const scope = new Map()
    for (const p of fn.params) declare(scope, p, 'parameter')
    visit(fn.value, scope)
  }
  for (const c of [...ir.components, ...ir.models]) {
    if (c.at < 0 || c.react) continue
    const scope = new Map()
    for (const p of c.params) declare(scope, p, 'input', { component: c.name })
    for (const a of c.actions)
      declare(scope, a, 'action', { skip: a.single || a.latest ? 2 : 1, type: 'Action' })
    const inputs = new Map(scope)
    for (const d of c.fields) {
      visit(d.value, d.k === 'state' ? inputs : scope)
      visit(d.recover, new Map())
      declare(scope, d, d.k, { skip: 1, component: c.name })
    }
    for (const a of c.actions) {
      if (a.name.includes('$')) continue
      const block = new Map(scope)
      for (const p of a.params) declare(block, p, 'parameter')
      const visitSteps = (steps, block) => {
        for (const step of steps) {
          if (step.k === 'branch') {
            visit(step.test, block)
            const inner = new Map(block)
            if (step.capture) declare(inner, step, 'capture', { name: step.capture, skip: 2 })
            visitSteps(step.yes, inner)
            visitSteps(step.no, new Map(block))
            continue
          }
          visit(step, block)
          if (step.k === 'guard' && step.capture)
            declare(block, step, 'capture', { name: step.capture, skip: 2 })
          for (const item of step.reads ?? [step])
            if (item.name) declare(block, item, 'local', { skip: 1 })
        }
      }
      visitSteps(a.steps, block)
    }
    visit(c.views, scope)
  }
  return occurrences
}

// Inputs, action names and state are observable outside this file (including
// in tests). Let the project provider handle those contracts. This provider
// only renames block-scoped bindings.
export function canRename(binding) {
  return ['local', 'lambda', 'row', 'capture', 'case'].includes(binding?.kind)
}
