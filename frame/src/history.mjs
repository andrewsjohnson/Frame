import { equal } from './machine.mjs'
import { createLivePreview } from './react.mjs'
import { allSteps } from './values.mjs'
import { maskFields, maskValue, sensitiveNames } from './sensitive.mjs'

function changes(before, after) {
  const result = []
  function walk(name, a, b) {
    if (equal(a, b)) return
    if (a && b && typeof a === 'object' && !Array.isArray(a) && !Array.isArray(a.values)) {
      for (const k of Object.keys(a)) walk(name + '.' + k, a[k], b[k])
    } else result.push({ name: name.replace('$', '.'), before: a, after: b })
  }
  for (const k of Object.keys(after)) walk(k, before[k], after[k])
  return result
}
function describe(s, hidden) {
  const value = Object.values(maskFields(s.props, hidden)).find(
    (v) => typeof v === 'string' || v?.title || v?.name
  )
  const hint = typeof value === 'string' ? value : (value?.title ?? value?.name)
  return typeof hint === 'string' ? s.name + ' · ' + hint.slice(0, 32) : s.name
}

// A branch stores one tip. Prefix snapshots are shared, including when a
// user pauses on an older branch and forks again. IDs never depend on position.
export function createDebugSession(React, ir, options = {}, prior) {
  // Checkpoints keep real values, because rewinding restores them. Everything
  // that a tool can display goes through this mask.
  const hidden = sensitiveNames(ir)
  const hasSensitive = [...hidden.values()].some((names) => names.size > 0)
  // A session can also hide every value, whatever it is and wherever it came
  // from. That depends on this setting alone, so nothing can be missed.
  if (options.hideValues != null && typeof options.hideValues !== 'boolean')
    throw TypeError('hideValues must be true or false')
  let hideAll = options.hideValues === true
  const veil = () => '••••••'
  const veilFields = (fields) => Object.fromEntries(Object.keys(fields).map((k) => [k, veil()]))
  // A read shows that it is loading, ready or failed, and nothing it holds.
  const veilRead = (value) =>
    typeof value?.tag === 'string' && Array.isArray(value.values)
      ? { tag: value.tag, values: value.values.map(veil) }
      : veil()
  function veilSnapshot({ name, props, state, derived, resources, status, types }) {
    return {
      name,
      types,
      props: veilFields(props),
      state: veilFields(state),
      derived: Object.fromEntries(
        Object.entries(derived).map(([k, v]) => [
          k,
          Object.hasOwn(resources, k) ? veilRead(v) : veil()
        ])
      ),
      resources: Object.fromEntries(
        Object.entries(resources).map(([k, r]) => [
          k,
          {
            ...r,
            args: veilFields(r.args ?? {}),
            value: veilRead(r.value),
            refreshError: r.refreshError == null ? r.refreshError : veil()
          }
        ])
      ),
      status: Object.fromEntries(
        Object.entries(status).map(([action, value]) => [
          action,
          value.error == null ? value : { ...value, error: veil() }
        ])
      )
    }
  }
  // A row key is a value too, and it may hold any character. Drop the rest.
  const veilName = (name) => {
    const bracket = name.indexOf('[')
    return bracket < 0 ? name : name.slice(0, bracket) + '[••••••]'
  }
  // A step keeps its kind, its names and its place in the source. The label
  // of a component loses the hint taken from its inputs.
  const veilStep = (info) => ({
    ...info,
    component: info.component.split(' · ')[0],
    name: veilName(info.name),
    ...(info.mutation?.error != null && { mutation: { ...info.mutation, error: veil() } }),
    changes: info.changes.map((x) => ({ name: veilName(x.name), before: veil(), after: veil() }))
  })
  function covers(component, name) {
    const names = hidden.get(component)
    if (!names?.size) return false
    const path = name.replace('$', '.').split(/[.[]/)
    return names.has(path[0]) || names.has(path.slice(0, 2).join('$'))
  }
  function displayName(component, name) {
    // Row keys are runtime data too. Do not put a sensitive key in the label.
    const bracket = name.indexOf('[')
    return bracket >= 0 && covers(component, name)
      ? name.slice(0, bracket) + '[••••••]'
      : name
  }
  function mask(component, list) {
    return list.map((x) =>
      covers(component, x.name)
        ? { ...x, name: displayName(component, x.name), before: maskValue(x.before), after: maskValue(x.after) }
        : x
    )
  }
  function displayMutation(component, mutation) {
    return mutation.error && hidden.get(component)?.has(mutation.action)
      ? { ...mutation, error: maskValue(mutation.error) }
      : mutation
  }
  // This projection is for debugging displays only. It deliberately excludes
  // the live view, callbacks and other runtime internals.
  function inspectSnapshot(snapshot) {
    if (hideAll) return veilSnapshot(snapshot)
    const { name, props, state, derived, resources, status, types } = snapshot
    const names = hidden.get(name)
    return {
      name, types,
      props: maskFields(props, names),
      state: maskFields(state, names),
      derived: maskFields(derived, names),
      resources: maskFields(resources, names),
      status: Object.fromEntries(Object.entries(status).map(([action, value]) => [
        action, names?.has(action) && value.error
          ? { ...value, error: maskValue(value.error) }
          : value
      ]))
    }
  }
  const mutations = new Map(
    ir.components.map((c) => [
      c.name,
      new Set(
        c.actions
          .filter((a) => allSteps(a.steps).some((s) => s.k === 'await' && s.value.target === 'mutation'))
          .map((a) => a.name)
      )
    ])
  )
  // A checkpoint holds only typed data. Never retain a React element, callback,
  // drawing, pending promise or imperative store adapter in the history graph.
  function saveInstance(data, path, { name, types, state, resources, status }) {
    const failures = Object.fromEntries(
      Object.entries(status)
        .filter(([action, v]) => v.error && mutations.get(name)?.has(action))
        .map(([k, v]) => [k, v.error])
    )
    if (Object.keys(types).length || Object.keys(resources).length || Object.keys(failures).length)
      data.set(path, { name, types, state, resources, failures })
  }
  function checkpoint(session) {
    const result = new Map()
    for (const [path, instance] of session.active) saveInstance(result, path, instance.getSnapshot())
    return result
  }
  const limit = options.limit ?? 100
  if (!Number.isInteger(limit) || limit < 2 || limit > 1000)
    throw RangeError('History limit must be 2 to 1000')
  const nodes = new Map(),
    heads = new Map([[0, 0]])
  let session,
    branch = 0,
    current = 0,
    serial = 0,
    branchId = 0,
    disposed = false
  let drag = null,
    recording = false
  const changed = () => {
    if (!disposed) options.onHistory?.()
  }
  function record(event, before, after, path) {
    if (disposed) return
    const merge =
      event.gesture != null &&
      event.gesture === drag?.id &&
      path === drag.path &&
      event.name === drag.name
    if (!merge) {
      if (current !== heads.get(branch)) branch = ++branchId
      drag =
        event.gesture != null
          ? { id: event.gesture, path, name: event.name, initial: before.state }
          : null
    }
    const parent = merge ? nodes.get(current).parent : current
    const id = merge ? current : ++serial
    const info = {
      id,
      kind: event.kind,
      ...(event.mutation ? { mutation: displayMutation(after.name, event.mutation) } : {}),
      component: describe(after, hidden.get(after.name)),
      name: displayName(after.name, event.name.replace('$', '.')),
      at: event.at,
      changes: mask(
        after.name,
        event.detail
          ? [
              {
                name: event.detail.name ?? event.name,
                before: merge ? nodes.get(current).info.changes[0].before : event.detail.before,
                after: event.detail.after
              }
            ]
          : changes(drag?.initial ?? before.state, after.state)
      )
    }
    recording = true
    nodes.set(id, { parent, info, data: checkpoint(session) })
    heads.set(branch, id)
    current = id
    if (nodes.size > limit) {
      const first = nodes.keys().next().value
      nodes.delete(first)
      for (const [key, tip] of heads) if (tip === first) heads.delete(key)
    }
    changed()
  }
  // React propagates a parent's inputs after the parent event. A child can
  // become Ready synchronously (cache hit) with no event of its own. Finish
  // that checkpoint in place, without another step or changing a replay.
  function propagated(path, snapshot) {
    if (
      !recording ||
      disposed ||
      path === ir.entry ||
      session.active.get(path)?.getSnapshot() !== snapshot
    )
      return
    saveInstance(nodes.get(current).data, path, snapshot)
  }
  let writeId = 0
  const config = {
    ...options,
    nextMutationId: () => ++writeId,
    onStateChange: record,
    onStatusChange: changed,
    onPropagate: propagated
  }
  session = createLivePreview(React, ir, config, prior)
  nodes.set(0, {
    parent: null,
    info: { id: 0, kind: 'initial', component: ir.entry, name: 'Initial state', changes: [] },
    data: checkpoint(session)
  })
  function steps(key = branch) {
    const items = []
    for (let at = heads.get(key); nodes.has(at); at = nodes.get(at).parent)
      items.push(hideAll ? veilStep(nodes.get(at).info) : nodes.get(at).info)
    return items.reverse()
  }
  // Moving to another checkpoint disposes the current session, including
  // interruptible reads. Writes and opaque calls still block a seek.
  const interruptible = new Map(
    ir.components.map((c) => [c.name, new Set(c.actions.filter((a) => a.latest).map((a) => a.name))])
  )
  function busy() {
    for (const m of session.active.values()) {
      const { name, status } = m.getSnapshot()
      if (Object.entries(status).some(([key, s]) => s.pending && !interruptible.get(name)?.has(key)))
        return true
    }
    return false
  }
  return {
    restyle(next) {
      if (disposed || !session.restyle(next)) return false
      // Link historical events to their new source locations.
      const offsets = new Map()
      ir.components.forEach((component, i) => {
        for (const section of ['fields', 'actions']) {
          component[section].forEach((x, j) => {
            const to = next.components[i][section][j]
            offsets.set(x.at, to.at)
            if (!x.steps) return
            const moved = allSteps(to.steps)
            allSteps(x.steps).forEach((item, k) => offsets.set(item.at, moved[k].at))
          })
        }
      })
      for (const { info } of nodes.values()) if (offsets.has(info.at)) info.at = offsets.get(info.at)
      ir = next
      return true
    },
    get session() {
      return session
    },
    // Current values for display, with password text hidden.
    inspectSnapshot,
    // A host log entry does not carry Frame field provenance. In a password
    // program, mask its display conservatively rather than guessing.
    maskHostValue(value) {
      return hideAll ? veil() : hasSensitive ? maskValue(value) : value
    },
    // Hide every value in everything above. A tool can switch it at any time,
    // and steps already recorded follow the switch.
    get hideValues() {
      return hideAll
    },
    set hideValues(next) {
      if (typeof next !== 'boolean') throw TypeError('hideValues must be true or false')
      if (hideAll === next) return
      hideAll = next
      changed()
    },
    inspect() {
      return [...session.active.values()].map((instance) => {
        const { name, state, derived } = inspectSnapshot(instance.getSnapshot())
        return { name, state, derived }
      })
    },
    get history() {
      const rows = steps()
      return {
        steps: rows,
        index: rows.findIndex((row) => row.id === current),
        branches: [...heads].map(([id, tip]) => ({ id, tip, name: id === 0 ? 'Main' : 'Branch ' + id })),
        branch,
        busy: busy(),
        size: nodes.size,
        limit
      }
    },
    seek(id, key = branch) {
      if (disposed) throw Error('Debug session is closed')
      if (busy()) throw Error('Wait for pending writes to finish before moving through history.')
      if (!steps(key).some((x) => x.id === id)) throw RangeError('Step is outside this branch')
      if (id === current && key === branch) return session
      // Stage all keys before retiring the working view. Remount only the data,
      // so going forward cannot run store.write or re-dispatch an action.
      const next = createLivePreview(React, ir, config, { checkpoint: nodes.get(id).data })
      const old = session
      session = next
      recording = false
      current = id
      branch = key
      drag = null
      old.dispose()
      changed()
      return session
    },
    dispose() {
      disposed = true
      session.dispose()
      heads.clear()
      nodes.clear()
      drag = null
    }
  }
}
