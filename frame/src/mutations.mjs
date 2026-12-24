import { normalize, selectArm } from './values.mjs'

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
export function dispatchMutation(ir, a, step, capture, types, mutations, reset, run) {
  const decl = ir.sources.find((s) => s.mutation && s.name === step.value.name)
  const proposed = a.steps.find((s) => s.k === 'optimistic')
  const accepted = a.steps.find((s) => s.k === 'edit')
  const input = {}
  for (const p of step.value.args) input[p.name] = run(p.value, capture)
  function patch(block, env, checked) {
    const result = {}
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
    confirmed: accepted?.changes.map((x) => x.target.path[0]) ?? [],
    reject(reason) {
      reset()
      const { arm, block } = selectArm(step.recover, reason, capture)
      return run(arm.body, block)
    },
    resolve(reply) {
      reset()
      const env = { ...capture, ...optimistic }
      if (step.name) env[step.name] = reply
      return patch(accepted, env, reply)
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
// function. When a neighbor settles, the remaining proposals are rebuilt in
// invocation order so a rejected change does not survive inside a newer one.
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
      if (!start && !prior.pending) {
        if (id !== prior.id) continue
        owns = true
        changes[key] = success ? (Object.hasOwn(patch, key) ? patch[key] : prior.value) : prior.base
        next.delete(key)
        continue
      }
      const pending = prior.pending ? new Map(prior.pending) : new Map([[prior.id, prior.value]])
      const replays = prior.pending
        ? new Map(prior.replays)
        : new Map(prior.replay ? [[prior.id, prior.replay]] : [])
      let base = prior.base
      // Rebuild replayable proposals newer than this id. null leaves them.
      let rebuildAfter = null
      if (start) {
        // A final-only field reserves its place without hiding older values.
        pending.set(id, Object.hasOwn(patch, key) ? patch[key] : undefined)
        if (job.replay?.[key]) replays.set(id, job.replay[key])
      } else {
        if (!pending.has(id)) continue
        owns = true
        const own = replays.get(id)
        const explicit = Object.hasOwn(patch, key)
        const first = pending.keys().next().value === id
        if (success && own && !explicit && !first) {
          // An older write is still open. Confirm only this change and let
          // the older reply decide its own.
          base = own(base)
          pending.delete(id)
          rebuildAfter = -Infinity
        } else if (success) {
          base = explicit ? patch[key] : pending.get(id)
          for (const earlier of pending.keys()) if (earlier <= id) pending.delete(earlier)
          if (explicit) rebuildAfter = -Infinity
        } else {
          pending.delete(id)
          rebuildAfter = id
        }
        for (const earlier of replays.keys()) if (!pending.has(earlier)) replays.delete(earlier)
      }
      if (rebuildAfter !== null && replays.size) {
        let current = base
        for (const [other, value] of pending) {
          const rebuild = other > rebuildAfter && replays.get(other)
          if (rebuild) {
            try {
              pending.set(other, rebuild(current))
            } catch {
              // Keep the earlier proposal if it cannot be rebuilt.
            }
          }
          const shown = rebuild ? pending.get(other) : value
          if (shown !== undefined) current = shown
        }
      }
      if (pending.size) next.set(key, { base, pending, replays })
      else next.delete(key)
      let visible = base
      for (const value of pending.values()) if (value !== undefined) visible = value
      changes[key] = visible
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
        if (reply?.ok === true) patch = resolve(check(decl.result, reply.value, prior))
        else if (reply?.ok === false && decl.failureType && Object.hasOwn(reply, 'failure')) {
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
        ...Object.fromEntries([...layers].map(([name, v]) => [name, v.base]))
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
