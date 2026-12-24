import { splitProgram } from './graph.mjs'
import { checkTests, runTests } from './testing.mjs'

// Keep the contract small and portable. Implementation expressions, component
// state, live props and ordinary comments stay outside the catalog.
export function componentCatalog(ir, { source = '', file = 'App.frame' } = {}) {
  const linked = ir.project?.files ?? []
  const aliases = new Map()
  for (const unit of linked) {
    for (const [name, id] of Object.entries(unit.symbols)) {
      if (unit.exports.includes(name) || !aliases.has(id)) aliases.set(id, name)
    }
  }
  const nameFor = (x) => aliases.get(x) ?? x
  const typeFor = (t) => t.replace(/\b\w+/g, nameFor)
  const describe = (p) => ({
    name: p.name,
    type: typeFor(p.type),
    required: !p.init && p.type !== 'View?'
  })
  const { client, roots } = splitProgram(ir)
  const design = client.design
  const themes = Object.entries(design?.themes ?? {}).map(([name, t]) => ({
    name: nameFor(name),
    tokens: Object.entries(t.values).map(([key, value]) => ({
      name: key,
      type: key.startsWith('colors.') ? 'Color' : 'Length',
      light: value,
      dark: t.dark[key] ?? value
    }))
  }))
  const functions = new Map(client.functions.map((f) => [f.name, f]))
  const components = client.components.map((c) => {
    const unit = linked.find((u) => u.start <= c.at && u.end >= c.at)
    const prefix = source.slice(unit?.start ?? 0, c.at).split('\n')
    const line = prefix.length
    prefix.pop()
    const notes = []
    while (/^\s*\/\/\//.test(prefix.at(-1) ?? ''))
      notes.unshift(
        prefix
          .pop()
          .replace(/^\s*\/\/\/\s?/, '')
          .trim()
      )
    const children = new Set(),
      controls = new Set(),
      tokens = new Set(),
      states = new Set(),
      parts = new Map(),
      seen = new Set()
    function collect(node) {
      if (!node || typeof node !== 'object' || seen.has(node)) return
      seen.add(node)
      if (node.k === 'widget') {
        const kind = nameFor(node.name)
        if (node.component) children.add(kind)
        else controls.add(kind)
        if (node.part) parts.set(node.part, kind)
      }
      if (node.k === 'styleAtom') {
        const rule = design.rules[node.index]
        if (rule.token) tokens.add(rule.token)
        if (rule.when) states.add(rule.when)
        for (const [, group, key] of rule.css?.matchAll(/var\(--frame-(colors|space|radius)-(\w+)\)/g) ??
          [])
          tokens.add(group + '.' + key)
      }
      if (node.k === 'call' && functions.has(node.name)) collect(functions.get(node.name).value)
      for (const item of Object.values(node)) collect(item)
    }
    collect(c.views)
    return {
      name: nameFor(c.name),
      source: unit?.file ?? file,
      ...(source ? { line } : {}),
      kind: c.react ? 'react' : 'client',
      ...(notes.length ? { usage: notes.join(' ') } : {}),
      props: c.params.map(describe),
      parts: [...parts].map(([name, widget]) => ({ name, widget })),
      controls: [...controls],
      children: [...children],
      tokens: [...tokens],
      conditions: [...states]
    }
  })
  function dependencyKeys(s) {
    const entries = []
    for (const [i, keys] of s.invalidationKeys.entries()) {
      if (!keys) continue
      const args = Object.fromEntries(keys.map(([name, path]) => [name, path.join('.')]))
      entries.push([nameFor(s.invalidates[i]), args])
    }
    return Object.fromEntries(entries)
  }
  const contracts = client.sources.map((s) => ({
    name: nameFor(s.name),
    kind: s.mutation ? 'write' : 'read',
    inputs: s.params.map(describe),
    result: typeFor(s.result),
    ...(s.mutation ? { invalidates: (s.invalidates ?? []).map(nameFor) } : {}),
    ...(s.invalidationKeys && { invalidationKeys: dependencyKeys(s) })
  }))
  return {
    schema: 'frame.catalog/1',
    roots: roots.map(nameFor),
    components,
    contracts,
    records: client.records.map((d) => ({ name: nameFor(d.name), fields: d.params.map(describe) })),
    unions: client.unions.map((u) => ({
      name: nameFor(u.name),
      parameter: u.param,
      variants: u.variants.map((v) => ({ name: nameFor(v.name), types: v.types.map(typeFor) }))
    })),
    ...(design ? { primaryTheme: nameFor(design.primary) } : {}),
    themes,
    examples: []
  }
}

// Verification is intentionally not a flag callers can provide. Generate
// evidence by running this exact suite against this exact checked program.
export async function verifiedCatalog(text, ir, options = {}) {
  return (await inspectSuite(text, ir, options)).catalog
}
export async function inspectSuite(text, ir, options = {}) {
  const result = componentCatalog(ir, options)
  const { cases, entry } = checkTests(text, ir)
  result.testTarget = entry
  const report = await runTests(text, ir, { signal: options.signal, trace: options.trace })
  result.examples = cases.map((item, i) => {
    const { name, ok, assertions, elapsed, error } = report.results[i]
    const source = text.slice(item.at, cases[i + 1]?.at ?? text.length)
    // Extract one runnable test, excluding ordinary comments and neighboring tests.
    const statements = source
      .split('\n')
      .map((line) =>
        line.replace(/"(?:[^"\\]|\\.)*"|\/\/.*/g, (m) => (m.startsWith('//') ? '' : m)).trimEnd()
      )
      .filter((line) => line.trim())
      .join('\n')
    const component = ir.components.find((c) => c.name === item.steps[0].name)
    const unit = ir.project?.files.find((u) => u.start <= component.at && u.end >= component.at)
    return {
      name,
      component: unit
        ? (Object.keys(unit.symbols).find((key) => unit.symbols[key] === component.name) ??
          component.name)
        : component.name,
      status: ok ? 'passed' : 'failed',
      assertions,
      virtualMs: elapsed,
      ...(error
        ? { error: { code: error.code, message: error.message, line: error.location(text).line } }
        : {}),
      test: statements
    }
  })
  return { catalog: result, report }
}
