// One cache per mounted tree by default. A host can explicitly share an
// instance. Neither request handles nor live cache entries enter checkpoints.
export function createResourceCache({ now = Date.now, limit = 128 } = {}) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 4096)
    throw RangeError('Resource cache limit must be 1–4096')
  const generations = new Map(),
    readers = new Set(),
    entries = new Map(),
    flights = new Map(),
    watchers = new Map()
  let serial = 0
  // A speculative render can seed a resource without an entry or a listener.
  // Remember recent selective invalidations until commit. Bound the journal
  // so visiting new IDs cannot grow an unbounded per-key generation table.
  const journal = []
  let revision = 0
  function changed(since, owner, args) {
    if (since === revision) return false
    if (revision - since > limit) return true
    for (let i = since; i < revision; i++) {
      const change = journal[i % limit]
      if (change.owner === owner && change.matches(args)) return true
    }
    return false
  }
  function exact(args) {
    const fields = Object.keys(args)
    return (other) =>
      Object.keys(other).length === fields.length &&
      fields.every((name) => Object.hasOwn(other, name) && args[name] === other[name])
  }
  // Rotate just the affected source/provider at invalidation. A resource
  // planned before a React commit can then detect that its cache hit or
  // server snapshot has expired without subscribing during render.
  function generation(source, provider) {
    if (typeof provider !== 'function') return null
    let providers = generations.get(source)
    if (!providers) generations.set(source, (providers = new WeakMap()))
    if (!providers.has(provider)) providers.set(provider, ++serial)
    return providers.get(provider)
  }
  function key(provider, decl, args) {
    const source = decl.value.name
    const owner = generation(source, provider)
    if (owner === null) return null
    // The checker orders source args and the host normalizes all record fields.
    // Use the complete serialized key so a digest collision cannot alias reads.
    return JSON.stringify([source, owner, decl.contract, args])
  }
  function observe(fn) {
    readers.add(fn)
    return () => readers.delete(fn)
  }
  function invalidate(source, provider, origin, args) {
    if (typeof source !== 'string' || !source) throw TypeError('Expected a source name')
    if (provider !== undefined && typeof provider !== 'function')
      throw TypeError('Expected a source provider')
    const providers = generations.get(source)
    if (provider && !providers?.has(provider)) return
    // Invalidate every contract for the same provider. With a projection,
    // keep other argument sets and their in-flight jobs on the same generation.
    const owner = provider && providers.get(provider)
    const fields = provider ? [source, owner] : [source]
    const prefix = JSON.stringify(fields).slice(0, -1) + ','
    const matches = args && exact(args)
    const affected = (k) => k.startsWith(prefix) && (!matches || matches(JSON.parse(k)[3]))
    if (matches) journal[revision++ % limit] = { owner, matches }
    else if (provider) providers.delete(provider)
    else generations.delete(source)
    const observers = [...readers]
    for (const k of entries.keys()) if (affected(k)) entries.delete(k)
    const retired = []
    for (const [k, job] of flights) {
      if (!affected(k)) continue
      flights.delete(k)
      retired.push(job)
    }
    for (const job of retired) job.controller.abort()
    // Shared subscribers may have separate clocks. Reuse the outcome even
    // if a fast provider finishes between two zero-delay callbacks.
    const wave = new Map()
    for (const fn of observers) if (readers.has(fn)) fn(source, provider, wave, origin, matches)
  }
  function peek(k, policy) {
    const row = entries.get(k)
    if (!row) return
    const age = Math.max(0, now() - row.time)
    if (age >= Math.min(row.lifetime, policy.cacheFor)) return
    return { result: row.result, time: row.time, fresh: age < policy.staleAfter }
  }
  function remember(k, result, time, lifetime) {
    entries.delete(k)
    if (lifetime > 0) {
      entries.set(k, { time, result, lifetime })
      while (entries.size > limit) entries.delete(entries.keys().next().value)
    }
  }
  // Called at commit, never in a speculative render. A request snapshot
  // must not replace a newer client answer or take over a pending read.
  function prime(k, policy, result) {
    const time = now()
    // Await the outstanding answer through the normal subscription. Adopting
    // an old value here can replace that subscription mid-notification.
    if (flights.has(k)) return
    const row = entries.get(k)
    if (row && time - row.time < row.lifetime) return peek(k, policy)
    remember(k, result, time, policy.cacheFor)
    return { result, time }
  }
  function subscribe(k, fn) {
    let set = watchers.get(k)
    if (!set) watchers.set(k, (set = new Set()))
    set.add(fn)
    return () => {
      set.delete(fn)
      if (!set.size) watchers.delete(k)
    }
  }
  function acquire(k, policy, ctx, read, wave) {
    let job = flights.get(k)
    const completed = wave?.get(k)
    if (!job && completed && !completed.controller.signal.aborted)
      return { joined: true, id: completed.id, promise: completed.promise }
    const joined = !!job
    if (!job) {
      job = {
        id: ctx.id,
        consumers: new Set(),
        controller: new AbortController(),
        lifetime: policy.cacheFor
      }
      flights.set(k, job)
    }
    wave?.set(k, job)
    const current = job
    const leave = () => {
      current.consumers.delete(ctx.signal)
      if (!current.consumers.size && flights.get(k) === current) {
        flights.delete(k)
        current.controller.abort()
      }
    }
    current.consumers.add(ctx.signal)
    current.lifetime = Math.max(current.lifetime, policy.cacheFor)
    ctx.signal.addEventListener('abort', leave, { once: true })
    if (!joined) {
      current.promise = (async () => {
        try {
          const raw = await read({ ...ctx, signal: current.controller.signal })
          if (flights.get(k) !== current) return
          const result = ctx.validateResult(raw)
          const time = now()
          remember(k, result, time, current.lifetime)
          // Notify settled peers. In-flight consumers receive their own promise.
          const peers = [...(watchers.get(k) ?? [])]
          if (peers.length)
            queueMicrotask(() => {
              for (const fn of peers) if (watchers.get(k)?.has(fn)) fn(result, time)
            })
          return { result, time }
        } finally {
          if (flights.get(k) === current) flights.delete(k)
          for (const signal of current.consumers) signal.removeEventListener('abort', leave)
          current.consumers.clear()
        }
      })()
    }
    return { joined, id: current.id, promise: current.promise }
  }
  return {
    key,
    generation,
    observe,
    changed,
    get revision() {
      return revision
    },
    invalidate,
    peek,
    prime,
    acquire,
    subscribe,
    now,
    get size() {
      const t = now()
      for (const [k, entry] of entries) if (t - entry.time >= entry.lifetime) entries.delete(k)
      return entries.size
    }
  }
}
