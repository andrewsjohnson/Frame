import { scalarBuiltins } from './scalar.mjs'

// One bit per entry input or field. A stateless child's parameters and lets
// translate to masks in that same space, separately for every invocation.
// View masks are in preorder, with both arms of each conditional represented.
export function localPlan(ir, explain) {
  const c = ir.components.find((component) => component.name === ir.entry)
  let rejected = false
  function reject(node, kind, reason) {
    if (!rejected) explain?.({ kind, at: node?.at ?? c?.at ?? 0, reason })
    rejected = true
    return null
  }
  if (!c || c.react || c.owns?.length || c.modelInputs?.length)
    return reject(c, 'component', 'A host component or shared model needs the general renderer.')
  if (!c.fields.some((f) => f.k === 'state'))
    return reject(c, 'state', 'The entry has no local state to optimize.')
  const scalars = new Set(['Int', 'String', 'Bool', 'Color', 'Length'])
  const fields = [...c.params, ...c.fields]
  if (fields.length > 31)
    return reject(fields[31], 'width', 'Local updates support up to 31 entry inputs and fields.')
  // A list in the local renderer has a fixed membership and immutable
  // keys. Only non-key scalar fields may change through direct bindings.
  // Every other use of an entire collection stays in the general renderer.
  const lists = new Map()
  for (const f of fields) {
    if (!f.type.startsWith('List<') || (f.k && f.k !== 'state') || f.init) continue
    const record = ir.records.find((r) => r.name === f.type.slice(5, -1))
    if (record && record.params.every((p) => scalars.has(p.type))) lists.set(f.name, f)
  }
  const unsupported = fields.find((f) => !scalars.has(f.type) && !lists.has(f.name))
  if (unsupported)
    return reject(
      unsupported,
      'type',
      unsupported.name + ' has non-scalar type ' + unsupported.type + '.'
    )
  const bits = new Map(fields.map((f, i) => [f.name, 1 << i]))
  const actions = new Set(c.actions.map((a) => a.name))
  const plan = { derived: [], views: [] }
  const writes = c.actions.filter((a) =>
    a.steps.some((s) => s.k === 'await' && s.value.target === 'mutation')
  )
  const listStates = [...lists.values()].filter((f) => f.k === 'state')
  let writable
  if (lists.size) {
    if (!listStates.length || writes.length)
      return reject(c, 'list', 'Local lists require fixed membership and local edits.')
    plan.rows = { ends: {}, counts: [] }
    // A fixed list can only change through its row bindings. Collect them
    // before computing masks, since a later loop can edit an earlier label.
    // Scope maps every local row name to the bit of its backing state.
    writable = new Map(listStates.map((f) => [bits.get(f.name), new Set()]))
    const pending = [...c.views]
    while (pending.length) {
      const v = pending.pop()
      for (const { value } of v.args ?? []) {
        if (value.k === 'bind' && value.row)
          writable.get(bits.get(value.row.source[0]))?.add(value.ref.path[1])
      }
      for (const child of v.children ?? []) pending.push(child)
    }
  }
  if (writes.length) {
    if (bits.size + writes.length > 31)
      return reject(c, 'width', 'The fields and write statuses exceed 31 local inputs.')
    plan.writes = writes.map((a) => a.name)
    for (const name of plan.writes) bits.set(name, 1 << bits.size)
  }
  function mask(e, scope = bits) {
    if (!e) return 0
    switch (e.k) {
      case 'literal':
        return 0
      case 'ref':
        if (e.origin === 'action' && e.path.length === 2 && plan.writes?.includes(e.path[0]))
          return bits.get(e.path[0])
        if (
          scope.has(e.path[0]) &&
          (!plan.rows || scalars.has(e.type)) &&
          (e.path.length === 1 || (plan.rows && e.path.length === 2 && e.origin === 'local'))
        ) {
          const bit = scope.get(e.path[0])
          if (e.path.length === 2 && writable?.has(bit) && !writable.get(bit).has(e.path[1])) return 0
          return bit
        }
        break
      case 'unary':
        return mask(e.a, scope)
      case 'binary':
        return mask(e.a, scope) | mask(e.b, scope)
      case 'chain':
        return e.links.reduce((m, link) => m | mask(link.b, scope), mask(e.first, scope))
      case 'cases':
        return e.arms.reduce(
          (m, arm) => m | mask(arm.body, scope),
          mask(e.value, scope) | mask(e.no, scope)
        )
      case 'choose':
        if (e.capture) break
        return mask(e.test, scope) | mask(e.yes, scope) | mask(e.no, scope)
      case 'format':
        return e.parts.reduce((m, x) => (typeof x === 'string' ? m : m | mask(x, scope)), 0)
      case 'call':
        if (e.target === 'fn' || (e.target === 'builtin' && Object.hasOwn(scalarBuiltins, e.name)))
          return e.args.reduce((m, a) => m | mask(a.value, scope), 0)
        break
    }
    reject(e, 'expression', 'This expression needs evaluation outside the local scalar scope.')
    return 0
  }
  for (const f of ir.functions) {
    if (f.js || f.hostEffects || !scalars.has(f.result) || f.params.some((p) => !scalars.has(p.type)))
      return reject(f, 'function', f.name + ' uses a host implementation or non-scalar data.')
    mask(f.value, new Map(f.params.map((p) => [p.name, 0])))
  }
  for (const p of c.params) mask(p.init)
  for (const f of c.fields) {
    if (lists.has(f.name)) {
      const init = f.value
      if (init.k === 'ref' && init.origin === 'param' && init.path.length === 1) continue
      if (init.k !== 'list' || init.items.some((x) => x.target !== 'record'))
        return reject(f, 'list', 'Initialize a fixed list from a list input or a literal.')
      for (const item of init.items) for (const a of item.args) mask(a.value)
    } else if (f.k === 'state') mask(f.value)
    else if (f.k === 'let') {
      if (plan.rows && f.value.target === 'builtin' && f.value.name === 'count') {
        const arg = f.value.args[0].value
        const filtered = arg.target === 'builtin' && arg.name === 'filter'
        const list = filtered ? arg.args[0].value : arg
        const test = filtered ? arg.args[1].value : null
        if (
          list.k !== 'ref' ||
          list.path.length !== 1 ||
          list.origin !== 'state' ||
          !lists.has(list.path[0]) ||
          (test && test.k !== 'lambda')
        )
          return reject(f, 'list', 'This count needs a computed collection or a named predicate.')
        const deps = bits.get(list.path[0])
        const other = test ? mask(test.body, new Map(bits).set(test.params[0].name, deps)) : 0
        plan.rows.counts.push(plan.derived.length)
        plan.derived.push(deps | other)
      } else plan.derived.push(mask(f.value))
    } else return reject(f, 'field', 'Local updates require state or derived fields.')
  }
  for (const a of c.actions) {
    const write = writes.includes(a)
    if (a.params?.length || a.latest || !!a.single !== write || (!write && a.steps.at(-1)?.k !== 'edit'))
      return reject(a, 'action', a.name + ' needs a parameterless edit or a single server write.')
    const scope = new Map(bits)
    let sent = false
    for (const step of a.steps) {
      if (
        // Local writes capture every name before sending the request.
        !sent &&
        step.k === 'let' &&
        !step.hostReads?.length &&
        scalars.has(step.type) &&
        !scope.has(step.name)
      ) {
        mask(step.value, scope)
        scope.set(step.name, 0)
      } else if ((write && step.k === 'optimistic') || (step.k === 'edit' && step === a.steps.at(-1))) {
        for (const change of step.changes) {
          if (
            change.target.origin !== 'state' ||
            change.target.path.length !== 1 ||
            lists.has(change.target.path[0])
          )
            return reject(change, 'edit', 'This edit targets more than a local scalar field.')
          mask(change.value, scope)
        }
      } else if (write && step.k === 'await' && step.value.target === 'mutation') {
        const decl = ir.sources.find((s) => s.name === step.value.name)
        if (
          decl.invalidates?.length ||
          !scalars.has(decl.result) ||
          decl.params.some((p) => !scalars.has(p.type))
        )
          return reject(step, 'mutation', 'This write invalidates reads or exchanges non-scalar data.')
        for (const arg of step.value.args) mask(arg.value, scope)
        for (const arm of step.recover?.arms ?? []) {
          if (arm.names.length) return reject(arm, 'recovery', 'This refusal carries a payload.')
          mask(arm.body, scope)
        }
        if (step.name) scope.set(step.name, 0)
        sent = true
      } else return reject(step, 'action', a.name + ' needs additional action steps.')
    }
  }
  const components = new Map(ir.components.map((component) => [component.name, component]))
  const layouts = new Set(['Column', 'Row', 'Grid'])
  const leaves = new Set(['Title', 'Text', 'ErrorText', 'Button', 'TextField', 'Slider', 'Toggle'])
  const keys = new Map()
  function visit(v, scope, depth) {
    if (rejected) return false
    // Bound expansion even for a tiny source with a highly reused child.
    if (depth > 64 || plan.views.length >= 4096)
      return reject(v, 'size', 'The expanded component exceeds the local layout limit.')
    const children = (nodes, inner = scope) => nodes.every((node) => visit(node, inner, depth + 1))
    if (v.k === 'for') {
      const list = v.list
      if (
        !plan.rows ||
        scope !== bits ||
        list.k !== 'ref' ||
        list.path.length !== 1 ||
        list.origin !== 'state' ||
        !lists.has(list.path[0]) ||
        v.key.k !== 'ref' ||
        v.key.path.length !== 2 ||
        v.key.path[0] !== v.item
      )
        return reject(v, 'list', 'This loop needs a computed list, a nested loop or a computed key.')
      const name = list.path[0]
      if (keys.has(name) && keys.get(name) !== v.key.path[1])
        return reject(v, 'list', 'All views of a local list must share the same key field.')
      keys.set(name, v.key.path[1])
      const mask = bits.get(name)
      const cursor = plan.views.length
      plan.views.push(mask)
      const row = new Map(bits).set(v.item, mask)
      // Rows here never move, so a position is fixed when the list mounts.
      if (v.index) row.set(v.index, 0)
      if (!children(v.children, row)) return false
      plan.rows.ends[cursor] = plan.views.length
      return true
    }
    if (plan.rows && (v.k === 'if' || v.component))
      return reject(
        v,
        'list',
        'Branches and component calls in a list screen need the general renderer.'
      )
    if (v.k === 'if') {
      const deps = mask(v.test, scope)
      plan.views.push(deps)
      const yes = v.capture ? new Map(scope).set(v.capture, deps) : scope
      return children(v.yes, yes) && children(v.no)
    }
    if (v.k !== 'widget' || v.react || v.key || v.slots?.length)
      return reject(v, 'view', 'This ' + (v.name ?? v.k) + ' view requires the general renderer.')
    if (v.component) {
      const child = components.get(v.name)
      if (
        !child ||
        child.react ||
        child.actions.length ||
        child.owns?.length ||
        child.modelInputs?.length ||
        child.params.some((p) => !scalars.has(p.type)) ||
        child.fields.some((f) => f.k !== 'let' || !scalars.has(f.type))
      )
        return reject(v, 'child', v.name + ' needs its own state, behavior or non-scalar inputs.')
      const inner = new Map()
      let deps = 0
      for (const { name, value } of v.args) {
        const inputs = mask(value, scope)
        inner.set(name, inputs)
        deps |= inputs
      }
      for (const p of child.params) if (!inner.has(p.name)) inner.set(p.name, mask(p.init, new Map()))
      for (const f of child.fields) inner.set(f.name, mask(f.value, inner))
      plan.views.push(deps)
      return children(child.views, inner)
    }
    // A table whose name and headers are plain text is a layout like the rest.
    const table = (v.name === 'Table' && v.plain) || (v.name === 'TableRow' && !v.args.length)
    if (table ? false : layouts.has(v.name) ? v.args.length : !leaves.has(v.name) || v.children)
      return reject(v, 'widget', v.name + ' uses a control or layout outside the local widget set.')
    for (const style of v.appearance ?? []) {
      if (
        style.k !== 'style' ||
        style.rules.some((r) => r.k !== 'styleAtom' || ir.design.rules[r.index].dynamic)
      )
        return reject(style, 'style', 'This style needs dynamic evaluation.')
    }
    // Read-only configuration permits a direct value binding. Dynamic
    // captions, submit/blur behavior and changing ranges stay subscribed.
    if (
      (v.name === 'TextField' || v.name === 'Slider' || (plan.rows && v.name === 'Toggle')) &&
      v.args.every(
        ({ name, value }) =>
          (name === 'value' && value.k === 'bind') ||
          (name === 'label' &&
            value.k === 'format' &&
            value.parts.every((x) => typeof x === 'string')) ||
          (name === 'range' &&
            value.op === '..' &&
            value.a.k === 'literal' &&
            value.b.k === 'literal') ||
          // A mark for the development tools, which draws nothing.
          (name === 'sensitive' && value.k === 'literal')
      )
    )
      (plan.direct ??= []).push(plan.views.length)
    else if (v.name === 'TextField') plan.textInput = true
    let deps = 0
    // A plain table's name and headers are fixed text, with nothing to follow.
    for (const { name, value } of v.name === 'Table' ? [] : v.args) {
      if (name === 'onPress' || name === 'onSubmit') {
        if (
          scope !== bits ||
          value.k !== 'ref' ||
          value.path.length !== 1 ||
          !actions.has(value.path[0])
        )
          return reject(value, 'callback', 'This control needs a callback beyond the local action set.')
      } else if (value.k === 'bind') {
        if (value.row) {
          const [root] = value.row.source
          const [item, field] = value.ref.path
          if (
            value.row.source.length !== 1 ||
            value.ref.path.length !== 2 ||
            !keys.has(root) ||
            keys.get(root) !== value.row.field ||
            field === value.row.field ||
            scope.get(item) !== bits.get(root)
          )
            return reject(value, 'binding', 'This binding needs a stable non-key row field.')
        } else if (scope !== bits || value.ref.origin !== 'state')
          return reject(value, 'binding', 'This binding targets more than local state.')
        deps |= mask(value.ref, scope)
      } else deps |= mask(value, scope)
    }
    plan.views.push(deps)
    return !v.children || children(v.children)
  }
  if (!c.views.every((v) => visit(v, bits, 0)) || rejected) return null
  if (listStates.some((f) => !keys.has(f.name)))
    return reject(c, 'list', 'Local lists need a direct keyed loop.')
  // Only specialize plain one-sided labels between stable top-level
  // widgets. Anything visible on first render stays under React control.
  const labels = c.views.filter((v) => v.k === 'if')
  if (
    !plan.rows &&
    labels.length &&
    labels.every((v) => {
      const node = v.yes[0]
      return (
        v.yes.length === 1 &&
        !v.no.length &&
        node.k === 'widget' &&
        !node.component &&
        (node.name === 'Text' || node.name === 'ErrorText') &&
        !node.appearance &&
        !node.part &&
        !node.skin &&
        !node.mode
      )
    })
  )
    plan.labels = true
  return plan
}
