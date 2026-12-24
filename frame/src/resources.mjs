import { createResourceCache } from './pool.mjs'
// A resource belongs to exactly one mounted instance. Only the frozen data
// ever enters a snapshot. Timers, source functions and signals stay here.
function resourceValue(tag, ...values) {
  return Object.freeze({ tag, values: Object.freeze(values) })
}
const loadingValue = resourceValue('Loading')
function failureValue(e) {
  return resourceValue('Failed', String(e?.message ?? e ?? 'Request failed').slice(0, 1024))
}

export function retryDelay(ms, signal, clock = globalThis) {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve()
    const timer = clock.setTimeout(() => {
      signal.removeEventListener('abort', cancelTimer)
      resolve()
    }, ms)
    function cancelTimer() {
      clock.clearTimeout(timer)
      resolve()
    }
    signal.addEventListener('abort', cancelTimer, { once: true })
  })
}

// The pool remembers resolved values. A depleted retry budget is delivered
// on the rejection path so a local fallback never becomes authoritative data.
// A plain rejection, forged tag or stale fail callback cannot enter recovery.
const domainFailures = new WeakMap()
export async function readRecoverable(decl, read, ctx, validate, clock) {
  const budgets = new Map()
  for (let attempt = 1; !ctx.signal.aborted; attempt++) {
    const marker = {}
    let failure
    function fail(value) {
      failure = value
      throw marker
    }
    try {
      return await read({ ...ctx, id: attempt === 1 ? ctx.id : Symbol(ctx.source), attempt, fail })
    } catch (error) {
      if (error !== marker || ctx.signal.aborted) throw error
      const reason = validate(decl.recover.failureType, failure)
      const arm = decl.recover.arms.find((a) => a.name === reason.tag)
      const used = budgets.get(arm) ?? 0
      if (!arm.retry || used >= arm.retry.count) {
        const outcome = new Error('Request failed')
        domainFailures.set(outcome, reason)
        throw outcome
      }
      budgets.set(arm, used + 1)
      await retryDelay(arm.retry.delay, ctx.signal, clock)
    }
  }
  throw Error('Cancelled')
}
export function resourceFailure(error, decl, recover) {
  if (!decl.recover) return failureValue(error)
  const reason = domainFailures.get(error)
  if (!reason) return publicFailure
  try {
    const value = recover(decl, reason)
    return resourceValue(value.tag, ...value.values)
  } catch {
    return publicFailure
  }
}

// Export only a settled, checked machine result selected by the server.
// Provider error messages can include internal URLs, credentials or details.
const publicFailure = resourceValue('Failed', 'Request failed')
export function resourceSnapshot(decl, data) {
  const tag = data.value.tag
  if (tag !== 'Ready' && tag !== 'Failed') return null
  return Object.freeze({
    source: decl.value.name,
    contract: decl.contract ?? null,
    args: data.args,
    ...(tag === 'Ready' && data.fallback && { fallback: true }),
    value: tag === 'Ready' ? resourceValue('Ready', data.value.values[0]) : publicFailure
  })
}

// JSON supplied by a host is an optimization, never trusted machine state.
// Use the same result validator as a live read, including nested records.
function hydrateResource(rows, decl, args, equal, validate) {
  if (!Array.isArray(rows)) return null
  for (const row of rows) {
    if (
      row?.source !== decl.value.name ||
      row.contract !== (decl.contract ?? null) ||
      !equal(args, row.args)
    )
      continue
    const value = row.value
    if (!Array.isArray(value?.values) || value.values.length !== 1) continue
    if (value.tag === 'Failed' && typeof value.values[0] === 'string') return { value: publicFailure }
    if (value.tag !== 'Ready') continue
    try {
      return {
        value: resourceValue('Ready', validate(decl.result, value.values[0])),
        fallback: !!decl.recover && row.fallback === true
      }
    } catch {
      // A malformed snapshot is a miss. Activation will start a normal read.
    }
  }
  return null
}

export function createResourceManager(options, equal, validate, publish, recover) {
  const clock = options.resourceClock ?? globalThis
  const pool = options.resourceCache ?? createResourceCache()
  // All components in a preview branch share the same active-instance map.
  // Other debug sessions can use the same cache without resuming this one.
  const owner = options.active ?? options
  const focusTarget = options.focusTarget ?? globalThis.window
  let listening = false,
    unobserve
  const sourceFor = (name) => (Object.hasOwn(options.sources ?? {}, name) ? options.sources[name] : null)
  const provider = (decl) => sourceFor(decl.value.name)
  let slots = new Map(),
    active = false,
    closed = false,
    initial = true
  function announce(slot, phase, extra = {}) {
    const { decl, data, id } = slot
    options.onResource?.({
      id,
      phase,
      name: decl.name,
      source: decl.value.name,
      args: data.args,
      path: options.instancePath,
      debounce: decl.debounce,
      ...(decl.shared ? { shared: true, cacheFor: decl.cacheFor, staleAfter: decl.staleAfter } : {}),
      ...extra
    })
  }
  // Planning is pure. A render or derived calculation can still reject this
  // transaction, in which case the previous request must continue running.
  function plan(decl, args, change) {
    const old = slots.get(decl.name)
    const updating = change?.name === decl.name
    if (!updating && old && equal(args, old.data.args)) return old
    const replay = initial && options.restoreResources
    const saved = replay && options.previous?.resources?.[decl.name]
    const restored = saved && equal(args, saved.args) ? saved.value : null
    const seed =
      initial && !replay && hydrateResource(options.initialResources, decl, args, equal, validate)
    const key = decl.shared ? pool.key(provider(decl), decl, args) : null
    const hit = key && !updating && !replay && !seed ? pool.peek(key, decl) : null
    const oldReady = updating && old?.data.value.tag === 'Ready'
    const revalidate = !!(oldReady && change.revalidate)
    const value =
      (updating && change.value) ||
      restored ||
      seed?.value ||
      (revalidate && old.data.value) ||
      (hit && resourceValue('Ready', hit.result)) ||
      loadingValue
    const refreshing = !!(revalidate || (hit && !hit.fresh))
    const time = updating ? (change.time ?? (revalidate ? old?.time : undefined)) : hit?.time
    return {
      decl,
      key,
      time,
      hit,
      generation: pool.generation?.(decl.value.name, provider(decl)),
      revision: pool.revision,
      invalidation: updating && key ? change.invalidation : undefined,
      hydrated: !!seed,
      replay,
      id: Symbol(decl.name),
      immediate: updating && !change.value,
      data: Object.freeze({
        args,
        value,
        ...((seed?.fallback ||
          (replay && restored && saved.fallback) ||
          change?.fallback ||
          (revalidate && old.data.fallback)) && { fallback: true }),
        paused: !!replay && value.tag === 'Loading',
        refreshing,
        refreshError: updating
          ? (change.refreshError ?? null)
          : decl.observeStatus && restored
            ? (saved.refreshError ?? null)
            : null
      })
    }
  }
  function retire(slot) {
    slot.unsubscribe?.()
    if (!slot.scheduled || slot.finished) return
    if (slot.timer !== undefined) clock.clearTimeout(slot.timer)
    slot.controller?.abort()
    announce(slot, slot.controller ? 'aborted' : 'cancelled')
  }
  function current(slot) {
    return !closed && slots.get(slot.decl.name) === slot
  }
  async function start(slot) {
    if (!current(slot)) return
    slot.unsubscribe?.()
    slot.unsubscribe = undefined
    const { decl, data } = slot
    const name = decl.value.name
    const controller = new AbortController()
    slot.controller = controller
    slot.timer = undefined
    announce(slot, 'started')
    if (!current(slot)) return
    let value,
      fallback = false
    try {
      const read = provider(decl)
      if (typeof read !== 'function') throw Error('No host provider registered for ' + name)
      const validateResult = (raw) => {
        try {
          return validate(decl.result, raw)
        } catch (e) {
          throw Error(name + ' returned invalid data for ' + decl.result + '. ' + e.message)
        }
      }
      const context = {
        signal: controller.signal,
        id: slot.id,
        resource: decl.name,
        source: name,
        refresh: slot.immediate || !!data.refreshing,
        validateResult
      }
      const invoke = (ctx) =>
        decl.recover
          ? readRecoverable(decl, (attempt) => read(data.args, attempt), ctx, validate, clock)
          : read(data.args, ctx)
      if (slot.key) {
        // A first subscriber may have completed while our debounce timer ran.
        let received = !slot.immediate && pool.peek(slot.key, decl)
        if (received?.fresh) announce(slot, 'cached')
        else {
          const request = pool.acquire(slot.key, decl, context, invoke, slot.invalidation)
          slot.invalidation = undefined
          announce(slot, request.joined ? 'joined' : 'network', { requestId: request.id })
          received = await request.promise
        }
        if (!current(slot)) return announce(slot, 'ignored')
        slot.time = received.time
        value = resourceValue('Ready', received.result)
      } else {
        const result = await invoke(context)
        if (!current(slot)) return announce(slot, 'ignored')
        value = resourceValue('Ready', validateResult(result))
      }
    } catch (e) {
      if (!current(slot)) return announce(slot, 'ignored')
      value = resourceFailure(e, decl, recover)
      fallback = value.tag === 'Ready'
      if (fallback) slot.time = pool.now()
    }
    // An adapter may ignore AbortSignal or finish after A → B → A.
    // Identity of the operation, never just its arguments, decides ownership.
    if (!current(slot)) return announce(slot, 'ignored')
    slot.finished = true
    function deliver() {
      if (value.tag === 'Failed' && data.refreshing)
        publish(decl, data.value, {
          time: slot.time,
          refreshError: value.values[0],
          fallback: data.fallback
        })
      else publish(decl, value, { time: slot.time, fallback })
    }
    try {
      try {
        deliver()
      } catch (err) {
        if (!current(slot) || value.tag === 'Failed') throw err
        value = failureValue(err)
        deliver()
      }
      announce(slot, value.tag === 'Ready' ? 'ready' : 'failed')
    } catch (error) {
      announce(slot, 'failed')
      if (options.onError) options.onError(error)
      else console.error(error)
    }
  }
  function invalidateSlot(slot, wave, origin) {
    if (!current(slot) || slot.data.paused || (slot.replay && owner !== origin)) return
    try {
      publish(slot.decl, undefined, { revalidate: slot.data.value.tag === 'Ready', invalidation: wave })
    } catch (error) {
      options.onError?.(error)
    }
  }
  function onInvalidate(source, read, wave, origin, matches) {
    for (const slot of [...slots.values()]) {
      if (slot.decl.value.name !== source || (read && read !== provider(slot.decl))) continue
      if (!matches || matches(slot.data.args)) invalidateSlot(slot, wave, origin)
    }
  }
  function focus() {
    if (!active || closed) return
    for (const slot of [...slots.values()]) {
      if (!current(slot) || slot.replay || !slot.decl.refreshOnFocus || slot.data.refreshing) continue
      if (slot.data.value.tag === 'Ready' && pool.now() - slot.time >= slot.decl.staleAfter)
        publish(slot.decl, undefined, { revalidate: true })
    }
  }
  function schedule(slot) {
    if (!active || closed || slot.scheduled || slot.replay || slot.data.paused) return
    if (slot.hydrated) {
      slot.hydrated = false
      slot.time = pool.now()
      if (slot.key && slot.data.value.tag === 'Ready' && !slot.data.fallback) {
        const result = slot.data.value.values[0]
        const row = pool.prime?.(slot.key, slot.decl, result)
        if (row) {
          slot.time = row.time
          // Hydration must render the incoming HTML first. Reconcile an
          // existing client answer only after the initial commit.
          if (!equal(result, row.result)) queueMicrotask(() => receive(slot, row.result, row.time))
        }
      }
      announce(slot, 'hydrated')
    }
    if (slot.decl.refreshOnFocus && !listening && focusTarget?.addEventListener) {
      focusTarget.addEventListener('focus', focus)
      listening = true
    }
    if (slot.key && slot.data.value.tag !== 'Loading' && !slot.data.refreshing) {
      if (!slot.unsubscribe) {
        if (slot.hit) announce(slot, 'cached')
        slot.unsubscribe = pool.subscribe(slot.key, (result, time) => receive(slot, result, time))
      }
      return
    }
    if (slot.data.value.tag !== 'Loading' && !slot.data.refreshing) return
    slot.scheduled = true
    // A sibling can finish and even retry before this timer runs. Adopt its
    // live answer immediately so a delayed timer cannot restore an older one.
    if (slot.invalidation)
      slot.unsubscribe = pool.subscribe(slot.key, (result, time) => receive(slot, result, time))
    const ms = slot.immediate ? 0 : slot.decl.debounce
    slot.timer = clock.setTimeout(() => start(slot), ms)
    announce(slot, ms ? 'debouncing' : 'queued')
  }
  function receive(slot, result, time) {
    if (!current(slot)) return
    try {
      publish(slot.decl, resourceValue('Ready', result), { time })
    } catch (error) {
      options.onError?.(error)
    }
  }
  return {
    plan,
    focus,
    invalidate(source, args) {
      if (!active || closed) return
      const read = sourceFor(source)
      if (typeof read === 'function') pool.invalidate?.(source, read, owner, args)
    },
    install(next) {
      const previous = slots
      slots = next
      initial = false
      for (const [name, slot] of previous) if (slot !== next.get(name)) retire(slot)
      for (const slot of slots.values()) schedule(slot)
    },
    activate() {
      if (closed || active) return
      // Catch invalidation between planning and commit. Never prime the cache
      // from a superseded snapshot. No requests start before activation.
      for (const slot of [...slots.values()]) {
        if (
          slot.generation !== pool.generation?.(slot.decl.value.name, provider(slot.decl)) ||
          pool.changed?.(slot.revision, slot.generation, slot.data.args)
        )
          invalidateSlot(slot)
      }
      active = true
      if (slots.size) unobserve = pool.observe?.(onInvalidate)
      for (const slot of slots.values()) schedule(slot)
    },
    dispose() {
      if (closed) return
      closed = true
      unobserve?.()
      if (listening) focusTarget.removeEventListener('focus', focus)
      for (const slot of slots.values()) retire(slot)
      slots.clear()
    }
  }
}

// Only the host supplies a URL. Frame source supplies typed query arguments.
export function jsonSource(endpoint, { fetch: request = globalThis.fetch } = {}) {
  return async (args, { signal }) => {
    const url = new URL(endpoint, globalThis.location?.href)
    if (!['http:', 'https:'].includes(url.protocol)) throw Error('Expected an HTTP or HTTPS endpoint')
    for (const [name, value] of Object.entries(args)) {
      if (!['string', 'number', 'boolean'].includes(typeof value))
        throw Error('A GET parameter must be scalar: ' + name)
      url.searchParams.set(name, String(value))
    }
    const response = await request(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal
    })
    if (!response.ok) throw Error('Request failed (HTTP ' + response.status + ')')
    return response.json()
  }
}

// Optional adapter. The host owns both the QueryClient and its lifetime.
// A disposed consumer stops accepting results without cancelling a shared read.
export function querySource(client, read, { scope, staleTime = 0 } = {}) {
  const execute = client?.query ?? client?.fetchQuery
  if (typeof execute !== 'function' || typeof read !== 'function')
    throw TypeError('Expected a QueryClient and source function')
  if (typeof scope !== 'string' || !scope.trim())
    throw TypeError('Supply a nonempty cache scope for this data set')
  if (!Number.isFinite(staleTime) || staleTime < 0)
    throw TypeError('Expected a nonnegative staleTime in milliseconds')
  return (args, context) => {
    const { source, refresh, validateResult } = context
    return execute.call(client, {
      queryKey: ['frame', scope, source, args],
      staleTime: refresh ? 0 : staleTime,
      retry: false,
      queryFn: async ({ signal }) => {
        const raw = await read(args, { signal, source })
        // Keep the cache free of invalid replies. Validate again on delivery
        // because another host may have populated or edited an existing key.
        return validateResult(raw)
      }
    })
  }
}
