// Find the names in each component that can hold text from a secret field.
// Inspection hides them. This follows values by name, so it can hide too much
// but never depends on what a person typed. Runtime values are not changed.
// A field is secret when the program marks it sensitive, when it is a password
// field, or when it asks the browser to fill in a credential, a sign-in code or
// a payment card. An autofill hint that is computed could be any of these, so
// it counts too.
const secretFill = new Set([
  'current-password',
  'new-password',
  'one-time-code',
  'cc-number',
  'cc-csc',
  'cc-exp',
  'cc-exp-month',
  'cc-exp-year'
])
const quoted = (e) =>
  e?.k === 'format' && e.parts.every((p) => typeof p === 'string') ? e.parts.join('') : null
export function secretField(kind, autofill, sensitive) {
  if (sensitive?.k === 'literal' && sensitive.value === true) return true
  if (quoted(kind) === 'password') return true
  if (!autofill) return false
  const hint = quoted(autofill)
  return (
    hint === null ||
    hint
      .toLowerCase()
      .split(/\s+/)
      .some((token) => secretFill.has(token))
  )
}

export function sensitiveNames(ir) {
  const components = new Map(ir.components.map((c) => [c.name, c]))
  const info = new Map(ir.components.map((c) => [c.name, { hidden: new Set(), emits: new Set() }]))
  let changed = true
  const include = (set, name) => {
    if (name == null || set.has(name)) return
    set.add(name)
    changed = true
  }

  function visit(c) {
    const { hidden, emits } = info.get(c.name)
    const actions = new Map(c.actions.map((a) => [a.name, a]))
    // A comparison reveals at most one bit, and hiding it would make a form
    // hard to debug. Everything else that reads the text stays hidden.
    const reads = (e) => {
      if (!e || typeof e !== 'object' || e.type === 'Bool') return false
      if (Array.isArray(e)) return e.some(reads)
      if (e.k === 'ref') return hidden.has(e.path[0])
      return Object.values(e).some(reads)
    }
    const roots = (e, found = []) => {
      if (Array.isArray(e)) for (const x of e) roots(x, found)
      else if (e?.k === 'ref') found.push(e.path[0])
      else if (e && typeof e === 'object') for (const x of Object.values(e)) roots(x, found)
      return found
    }
    // A callback that carries hidden text hides the inputs of its action.
    const receives = (name) => {
      if (actions.has(name)) for (const p of actions.get(name).params) include(hidden, p.name)
      else if (c.params.some((p) => p.name === name)) include(emits, name)
    }
    function walk(node) {
      if (!node || typeof node !== 'object') return
      if (Array.isArray(node)) return node.forEach(walk)
      if (node.k === 'call' && node.target === 'event' && reads(node.args)) receives(node.name)
      if (node.capture && reads(node.test)) include(hidden, node.capture)
      if (node.k === 'for') {
        if (reads(node.list)) include(hidden, node.item)
        if (hidden.has(node.item)) for (const name of roots(node.list)) include(hidden, name)
      }
      if (node.k === 'match' && reads(node.value))
        for (const arm of node.arms) for (const name of arm.names ?? []) include(hidden, name)
      if (node.k === 'widget') {
        const arg = (name) => node.args.find((a) => a.name === name)?.value
        if (node.name === 'TextField' && secretField(arg('kind'), arg('autofill'), arg('sensitive')))
          for (const name of roots(arg('value'))) include(hidden, name)
        const child = info.get(node.name)
        if (child)
          for (const { name, value } of node.args) {
            if (reads(value)) include(child.hidden, name)
            if (value.k === 'bind' && child.hidden.has(name))
              for (const root of roots(value)) include(hidden, root)
            if (child.emits.has(name)) {
              if (value.k === 'call') receives(value.name)
              else for (const root of roots(value)) receives(root)
            }
          }
      }
      for (const x of Object.values(node)) walk(x)
    }
    // A host can reflect, transform or reject any input it receives. Treat
    // its reply and public error as sensitive if a password-derived argument
    // reaches it. A recovery arm can also produce sensitive data on its own.
    function awaited(s, action) {
      const input = reads(s.value?.args)
      if (input)
        for (const arm of s.recover?.arms ?? [])
          for (const name of arm.names ?? []) include(hidden, name)
      if (input || reads(s.recover)) {
        include(hidden, s.name)
        include(hidden, action)
      }
    }
    function steps(list, action) {
      for (const s of list) {
        if (s.k === 'let' && reads(s.value)) include(hidden, s.name)
        if (s.k === 'await') awaited(s, action)
        if (s.k === 'parallel') for (const read of s.reads) awaited(read, action)
        if (s.k === 'branch') {
          steps(s.yes, action)
          steps(s.no, action)
        }
        for (const x of s.changes ?? []) if (reads(x.value)) include(hidden, x.target.path[0])
      }
    }
    for (const f of c.fields)
      if (['state', 'let', 'resource'].includes(f.k) && reads(f.value)) include(hidden, f.name)
    for (const a of c.actions) {
      walk(a.steps)
      steps(a.steps, a.name)
    }
    walk(c.views)
  }
  while (changed) {
    changed = false
    for (const c of components.values()) if (!c.react) visit(c)
  }
  return new Map([...info].map(([name, { hidden }]) => [name, hidden]))
}

// Keep the shape, so a list or record is still readable. A fixed mask does not
// give away the length. An empty value stays visible as empty.
export function maskValue(v) {
  if (typeof v === 'string') return v && '••••••'
  if (typeof v === 'number') return '••••••'
  if (Array.isArray(v)) return v.map(maskValue)
  if (!v || typeof v !== 'object') return v
  if (typeof v.tag === 'string' && Array.isArray(v.values))
    return { tag: v.tag, values: v.values.map(maskValue) }
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, maskValue(x)]))
}
export const maskFields = (fields, hidden) =>
  hidden?.size
    ? Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, hidden.has(k) ? maskValue(v) : v]))
    : fields
