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

// Keep a confirmed value and the outstanding writes for each touched field.
// A success retires older writes on that field. A rejection removes only its
// own contribution. Ordinary local edits always supersede earlier requests.
export function createMutationManager(options, { snapshot, publish, invalidate, check }) {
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
      const pending = new Map(prior?.pending)
      let base = prior ? prior.base : before.state[key]
      if (start) {
        // A final-only field reserves its place without hiding older values.
        pending.set(id, Object.hasOwn(patch, key) ? patch[key] : undefined)
      } else {
        if (!pending.has(id)) continue
        owns = true
        if (success) {
          base = Object.hasOwn(patch, key) ? patch[key] : pending.get(id)
          for (const earlier of pending.keys()) if (earlier <= id) pending.delete(earlier)
        } else pending.delete(id)
      }
      if (pending.size) next.set(key, { base, pending })
      else next.delete(key)
      let visible = base
      for (const value of pending.values()) if (value !== undefined) visible = value
      changes[key] = visible
    }
    const newest = start || latest.get(action) === id
    const pending = start || [...live.values()].some((x) => x !== job && x.action === action)
    const ignored = !start && (!owns || (!fields.size && !newest))
    const status = Object.freeze({
      pending,
      error: newest && !ignored ? error : before.status[action].error
    })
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
    // Install bookkeeping only after the whole replacement view validates,
    // before the first listener can dispatch another action.
    publish(
      changes,
      status,
      {
        kind: 'mutation',
        at: job.at,
        name: action + ' #' + id + ' · ' + labels[phase],
        mutation: event
      },
      () => {
        layers = next
        if (start) {
          live.set(id, job)
          latest.set(action, id)
        } else live.delete(id)
      }
    )
    notify(event)
  }
  async function dispatch({ action, decl, input, at, optimistic, confirmed, resolve, reject }) {
    if (closed) return false
    const controller = new AbortController()
    const id = options.nextMutationId?.() ?? ++serial
    const job = {
      action,
      decl,
      id,
      at,
      controller,
      optimistic: !!optimistic,
      fields: new Set([...Object.keys(optimistic ?? {}), ...confirmed])
    }
    const signal = controller.signal
    const args = actionArguments(decl, input, check)
    transition(job, 'start', optimistic ?? {})
    if (closed) return false
    let error = 'Action failed',
      patch,
      cancel
    try {
      if (
        !Object.hasOwn(options.actions ?? {}, decl.name) ||
        typeof options.actions[decl.name] !== 'function'
      ) {
        error = 'No handler for ' + decl.name
      } else {
        const cancelled = new Promise((done) => {
          cancel = () => done(null)
          signal.addEventListener('abort', cancel, { once: true })
        })
        const reply = await Promise.race([
          cancelled,
          options.actions[decl.name](args, { signal, id, name: decl.name, action })
        ])
        if (closed) return false
        if (reply?.ok === true) patch = resolve(check(decl.result, reply.value))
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
      if (cancel) signal.removeEventListener('abort', cancel)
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
      for (const job of live.values()) job.controller.abort()
      live.clear()
      layers.clear()
    }
  }
}
