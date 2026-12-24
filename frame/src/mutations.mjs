import { allSteps, normalize, selectArm } from './values.mjs'

// True when an expression reads the named state field itself, such as
// `rows = put(rows, id)`. A lambda parameter or match binding can shadow it.
function readsOwnField(x, field, bound) {
  if (!x || typeof x !== 'object') return false
  if (Array.isArray(x)) return x.some((child) => readsOwnField(child, field, bound))
  if (x.k === 'ref' && x.path?.[0] === field) return !bound?.has(field)
  let inner = bound
  if (x.k === 'lambda') inner = new Set([...(bound ?? []), ...x.params.map((p) => p.name)])
  else if (x.k === 'choose' && x.capture) inner = new Set([...(bound ?? []), x.capture])
  else if (Array.isArray(x.names) && x.names.every((n) => typeof n === 'string'))
    inner = new Set([...(bound ?? []), ...x.names])
  for (const key in x) if (key !== 'type' && readsOwnField(x[key], field, inner)) return true
  return false
}

// Both production renderers evaluate a write against its invocation-time
// values. The manager owns ordering, cancellation, validation and rollback.
// The rest of an action after its write is one confirmation. finish evaluates
// that part and reports each edit it reaches. Without branches there is at most
// one, which is all that a local renderer sends.
export function dispatchMutation(ir, a, step, capture, types, mutations, reset, run, path) {
  const decl = ir.sources.find((s) => s.mutation && s.name === step.value.name)
  const proposed = path ? path.proposed : a.steps.find((s) => s.k === 'optimistic')
  const later = allSteps(path ? path.later : a.steps)
  const edits = later.filter((s) => s.k === 'edit')
  const finish = path?.finish ?? ((env, reply, edit) => edits.forEach((s) => edit(s, {})))
  const accepted = later.length === 1 || !path ? edits[0] : undefined
  const input = {}
  for (const p of step.value.args) input[p.name] = run(p.value, capture)
  function patch(block, env, checked, result = {}) {
    for (const x of block?.changes ?? []) {
      const field = x.target.path[0]
      const value = run(x.value, { ...env, ...result })
      // A direct assignment of the checked reply has already crossed the
      // type boundary. A transformed value must still pass the field check.
      result[field] =
        checked !== undefined && checked === value && types[field] === decl.result
          ? checked
          : normalize(ir, types[field], value)
    }
    return result
  }
  const optimistic = proposed ? patch(proposed, capture) : undefined
  // A proposal derived from the field's previous value, such as an edited
  // list, can be rebuilt when an overlapping write on that field settles.
  // Other captured values keep their invocation-time meaning.
  let replay
  const earlier = {}
  for (const x of proposed?.changes ?? []) {
    const field = x.target.path[0]
    if (readsOwnField(x.value, field)) {
      const env = { ...capture, ...earlier }
      ;(replay ??= {})[field] = (current) => {
        reset()
        return normalize(ir, types[field], run(x.value, { ...env, [field]: current }))
      }
    }
    earlier[field] = optimistic[field]
  }
  // Only use this transaction's own validated optimistic value as a hint.
  // Never reuse the latest state for a reply to an older, overlapping write.
  const direct =
    optimistic &&
    step.name &&
    accepted?.changes.find(
      ({ target, value }) =>
        value.k === 'ref' &&
        value.path.length === 1 &&
        value.path[0] === step.name &&
        types[target.path[0]] === decl.result &&
        Object.hasOwn(optimistic, target.path[0])
    )
  return mutations.dispatch({
    prior: direct ? optimistic[direct.target.path[0]] : undefined,
    action: a.name,
    at: step.at,
    decl,
    input,
    optimistic,
    replay,
    confirmed: edits.flatMap((s) => s.changes.map((x) => x.target.path[0])),
    reject(reason) {
      reset()
      const { arm, block } = selectArm(step.recover, reason, capture)
      return run(arm.body, block)
    },
    resolve(reply) {
      reset()
      const env = { ...capture, ...optimistic }
      if (step.name) env[step.name] = reply
      const result = {},
        rebased = {},
        whole = new Set()
      finish(env, reply, (block, locals) => {
        for (const x of block.changes) {
          const field = x.target.path[0]
          const values = { ...env, ...result, ...locals }
          // A final edit that adjusts its own proposal, such as a list rebuilt
          // with the saved title, is a change to the list too. Keep it
          // replayable. A later edit builds on what this one leaves.
          const previous = rebased[field] ?? (whole.has(field) ? undefined : replay?.[field])
          if (previous && readsOwnField(x.value, field))
            rebased[field] = (current) =>
              normalize(ir, types[field], run(x.value, { ...values, [field]: previous(current) }))
          else {
            delete rebased[field]
            whole.add(field)
          }
          patch({ changes: [x] }, { ...env, ...result, ...locals }, reply, result)
        }
      })
      return { patch: result, rebased }
    }
  })
}

// Both sides check the entire named argument object. Rebuild it in declaration
// order so the handler never receives extra properties supplied by a caller.
export function actionArguments(decl, raw, check) {
  if (
    !raw ||
    typeof raw !== 'object' ||
    Array.isArray(raw) ||
    Object.keys(raw).length !== decl.params.length ||
    decl.params.some((p) => !Object.hasOwn(raw, p.name))
  )
    throw new TypeError('Invalid action input')
  return Object.freeze(Object.fromEntries(decl.params.map((p) => [p.name, check(p.type, raw[p.name])])))
}

// In-memory handlers often have no need for a signal. A transport may
// still access its context after unmount, so remember cancellation even
// before the first read. The same signal is returned on every access.
function writeContext(job) {
  return {
    id: job.id,
    name: job.decl.name,
    action: job.action,
    get signal() {
      if (!job.controller) {
        job.controller = new AbortController()
        if (job.aborted) job.controller.abort()
      }
      return job.controller.signal
    }
  }
}

// Keep a confirmed value and the outstanding writes for each touched field.
// A success retires older writes on that field. A rejection removes only its
// own contribution. Ordinary local edits always supersede earlier requests.
// A proposal computed from the field's previous value carries a replay
// function. Overlapping writes stay in invocation order, including confirmed
// ones that still have an older write open below them. When one settles, the
// changes above it are rebuilt. The visible value is always the confirmed base
// plus every write that has not been refused, in the order they were made.
function rebuild(base, writes) {
  let current = base
  return writes.map((write) => {
    let next = write
    if (write.replay && write.input !== current) {
      let value = write.value
      try {
        value = write.replay(current)
      } catch {
        // Keep the earlier proposal if it cannot be rebuilt.
      }
      next = { ...write, input: current, value }
    }
    if (next.value !== undefined) current = next.value
    return next
  })
}
// Never equal to a field value, so the next rebuild always runs.
const unbuilt = Symbol()
const shown = (base, writes) =>
  writes.reduce((value, x) => (x.value === undefined ? value : x.value), base)
export function createMutationManager(options, { snapshot, publish, invalidate, check, update }) {
  let serial = 0,
    closed = false,
    layers = new Map()
  const live = new Map(),
    latest = new Map()
  const labels = {
    optimistic: 'Optimistic',
    pending: 'Sent',
    confirmed: 'Confirmed',
    rolledBack: 'Rolled back',
    rejected: 'Rejected',
    ignored: 'Ignored'
  }
  function notify(event) {
    try {
      options.onMutation?.(event)
    } catch (error) {
      options.onError?.(error)
    }
  }
  function transition(job, kind, patch, error = null) {
    const { id, action, decl, fields } = job
    const start = kind === 'start',
      success = kind === 'success'
    const before = snapshot()
    const next = new Map(layers),
      changes = {}
    let owns = !fields.size
    for (const key of fields) {
      const prior = layers.get(key)
      // A field with one writer needs only its base and the one proposed
      // value. Promote it to an ordered map when requests actually overlap.
      if (!prior) {
        if (!start) continue
        const base = before.state[key]
        const value = Object.hasOwn(patch, key) ? patch[key] : undefined
        next.set(key, { base, id, value, replay: job.replay?.[key] })
        changes[key] = value === undefined ? base : value
        continue
      }
      if (!start && !prior.writes) {
        if (id !== prior.id) continue
        owns = true
        // A branch that was not taken leaves its reserved field unchanged.
        const value = Object.hasOwn(patch, key) ? patch[key] : prior.value
        changes[key] = success && value !== undefined ? value : prior.base
        next.delete(key)
        continue
      }
      let base = prior.base
      let writes = prior.writes ?? [
        { id: prior.id, value: prior.value, replay: prior.replay, input: base, open: true }
      ]
      if (start) {
        // A final-only field reserves its place without hiding older values.
        const value = Object.hasOwn(patch, key) ? patch[key] : undefined
        const input = shown(base, writes)
        writes = [...writes, { id, value, replay: job.replay?.[key], input, open: true }]
      } else {
        const at = writes.findIndex((x) => x.id === id && x.open)
        if (at < 0) continue
        owns = true
        const write = writes[at]
        const rebased = job.rebased?.[key]
        const explicit = Object.hasOwn(patch, key) && !rebased
        const untouched = !explicit && !rebased && write.value === undefined
        if (!success || untouched) writes = writes.filter((x) => x !== write)
        else if (explicit || !write.replay) {
          // A whole new value replaces everything older on this field.
          base = explicit ? patch[key] : write.value
          writes = writes.slice(at + 1)
        } else {
          const settled = { ...write, open: false }
          if (rebased) Object.assign(settled, { replay: rebased, input: unbuilt, value: patch[key] })
          writes = writes.map((x) => (x === write ? settled : x))
        }
        writes = rebuild(base, writes)
        // Nothing older can change these any more.
        while (writes.length && !writes[0].open) base = writes.shift().value
      }
      if (writes.length) next.set(key, { base, writes })
      else next.delete(key)
      changes[key] = shown(base, writes)
    }
    const newest = start || latest.get(action) === id
    const pending =
      start || (live.size > 1 && [...live.values()].some((x) => x !== job && x.action === action))
    const ignored = !start && (!owns || (!fields.size && !newest))
    const status = Object.freeze({
      pending,
      error: newest && !ignored ? error : before.status[action].error
    })
    // Install bookkeeping only once the whole replacement view validates,
    // before the first listener can dispatch another action.
    function install() {
      layers = next
      if (start) {
        live.set(id, job)
        latest.set(action, id)
      } else live.delete(id)
    }
    if (update && !options.onMutation) {
      update(changes, status, action, install)
      return
    }
    const phase = start
      ? job.optimistic
        ? 'optimistic'
        : 'pending'
      : ignored
        ? 'ignored'
        : success
          ? 'confirmed'
          : job.optimistic
            ? 'rolledBack'
            : 'rejected'
    const event = Object.freeze({
      id,
      action,
      name: decl.name,
      phase,
      pending,
      ...(start ? {} : { ok: success }),
      ...(error ? { error } : {}),
      ...(success ? { invalidates: Object.freeze([...(decl.invalidates ?? [])]) } : {})
    })
    if (update) update(changes, status, action, install)
    else
      publish(
        changes,
        status,
        {
          kind: 'mutation',
          at: job.at,
          name: action + ' #' + id + ' · ' + labels[phase],
          mutation: event
        },
        install
      )
    notify(event)
  }
  async function dispatch({
    action,
    decl,
    input,
    at,
    optimistic,
    replay,
    confirmed,
    resolve,
    reject,
    prior
  }) {
    if (closed) return false
    const id = options.nextMutationId?.() ?? ++serial
    const job = {
      action,
      decl,
      id,
      at,
      controller: null,
      aborted: false,
      cancel: null,
      optimistic: !!optimistic,
      replay,
      fields: new Set([...Object.keys(optimistic ?? {}), ...confirmed])
    }
    const args = actionArguments(decl, input, check)
    transition(job, 'start', optimistic ?? {})
    if (closed) return false
    let error = 'Action failed',
      patch
    try {
      if (
        !Object.hasOwn(options.actions ?? {}, decl.name) ||
        typeof options.actions[decl.name] !== 'function'
      ) {
        error = 'No handler for ' + decl.name
      } else {
        // Only this manager can abort the host signal. Resolve the local
        // race directly, even for hosts that never listen or settle.
        const cancelled = new Promise((done) => {
          job.cancel = done
        })
        const reply = await Promise.race([
          cancelled,
          options.actions[decl.name](args, writeContext(job))
        ])
        if (closed) return false
        if (reply?.ok === true) {
          const result = resolve(check(decl.result, reply.value, prior))
          job.rebased = result.rebased
          patch = result.patch
        } else if (reply?.ok === false && decl.failureType && Object.hasOwn(reply, 'failure')) {
          // A typed refusal can only supply an error. Never reconcile,
          // invalidate or repeat a write after a server rejection.
          const message = reject(check(decl.failureType, reply.failure))
          if (typeof message === 'string' && message.trim()) error = message.slice(0, 256)
        } else if (reply?.ok === false && typeof reply.error === 'string' && reply.error.trim())
          error = reply.error.slice(0, 256)
      }
    } catch {
      // Transport exceptions may contain private details. Only explicit
      // public rejection messages are visible in UI and history.
    } finally {
      job.cancel = null
    }
    if (closed) return false
    if (patch) {
      try {
        transition(job, 'success', patch)
      } catch (err) {
        if (!live.has(id)) throw err
        transition(job, 'failure', {}, 'Could not apply the result')
        return false
      }
      for (const name of decl.invalidates ?? []) if (!closed) invalidate(name)
      return true
    }
    transition(job, 'failure', {}, error)
    return false
  }
  return {
    dispatch,
    supersede(keys) {
      for (const key of keys) layers.delete(key)
    },
    // Hot reload adopts only values that survive cancelling pending work.
    confirmed(state) {
      if (!layers.size) return state
      return Object.freeze({
        ...state,
        ...Object.fromEntries(
          [...layers].map(([name, { base, writes = [] }]) => {
            const settled = writes.filter((x) => !x.open)
            return [name, shown(base, rebuild(base, settled))]
          })
        )
      })
    },
    dispose() {
      closed = true
      for (const job of live.values()) {
        job.cancel?.(null)
        job.aborted = true
        job.controller?.abort()
      }
      live.clear()
      layers.clear()
    }
  }
}
