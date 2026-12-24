// One provider per mounted application. Persisted revisions belong to the
// server. Never share this closure between users or server render requests.
export function favoritesClient({
  base = '/api/favorites',
  revisions = {},
  onStatus,
  fetch: request = globalThis.fetch,
  timeoutMs = 8000
} = {}) {
  const known = new Map(Object.entries(revisions).map(([k, v]) => [Number(k), { revision: v }]))
  const counts = new Map()
  let lists = 0,
    shelf
  let minimumClock = Object.values(revisions).reduce((sum, value) => sum + value, 0)
  const valid = (n) => Number.isSafeInteger(n) && n >= 0
  if (!valid(minimumClock) || !Object.values(revisions).every(valid))
    throw Error('Invalid initial revisions')
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2147483647)
    throw Error('Invalid request timeout')
  const status = (type, id, data) => {
    try {
      onStatus?.({ type, id, ...data })
    } catch {
      /* Diagnostic UI cannot change a write outcome. */
    }
  }
  async function exchange(id, { signal, operation, write } = {}) {
    signal?.throwIfAborted()
    const stop = new AbortController()
    const timer = setTimeout(() => stop.abort(), timeoutMs)
    const cancel = () => stop.abort()
    signal?.addEventListener('abort', cancel, { once: true })
    try {
      const headers = { Accept: 'application/json' }
      if (operation) headers['X-Frame-Operation'] = operation
      if (write) headers['Content-Type'] = 'application/json'
      const response = await request(id === undefined ? base : base + '/' + id, {
        method: write ? 'PUT' : 'GET',
        cache: 'no-store',
        redirect: 'error',
        mode: 'same-origin',
        headers,
        signal: stop.signal,
        ...(write && { body: JSON.stringify(write) })
      })
      const data = await response.json()
      stop.signal.throwIfAborted()
      return { code: response.status, data }
    } finally {
      clearTimeout(timer)
      signal?.removeEventListener('abort', cancel)
    }
  }
  function isDetail(data, id) {
    return (
      data?.id === id &&
      typeof data.starred === 'boolean' &&
      valid(data.revision) &&
      valid(data.clock) &&
      data.clock >= data.revision &&
      typeof data.confirmed === 'boolean'
    )
  }
  function revision(id) {
    return known.get(id)?.revision ?? 0
  }
  function remember(data) {
    if (data.revision >= revision(data.id)) known.set(data.id, data)
    return known.get(data.id)
  }
  async function read(id, signal) {
    try {
      const { code, data } = await exchange(id, { signal })
      if (code !== 200) throw Error()
      if (id === undefined) {
        if (
          !Array.isArray(data?.names) ||
          !data.names.every((n) => typeof n === 'string') ||
          !valid(data.clock)
        )
          throw Error()
        if (!shelf || data.clock >= shelf.clock) shelf = data
        if (shelf.clock < minimumClock) throw Error()
        return { names: [...shelf.names], reads: ++lists }
      }
      if (!isDetail(data, id)) throw Error()
      const current = remember(data)
      if (typeof current.starred !== 'boolean') throw Error()
      const reads = (counts.get(id) ?? 0) + 1
      counts.set(id, reads)
      return { starred: current.starred, reads }
    } catch {
      signal?.throwIfAborted()
      status('offline', id)
      throw Error('Could not read favorites. Retry when connected.')
    }
  }
  async function save({ choice }, { signal } = {}) {
    const { id, starred } = choice
    const expected = revision(id)
    const operation = globalThis.crypto.randomUUID()
    const conflict = (data) => {
      // A different writer changed this item. Do not advance our precondition
      // until a new read has actually supplied that version to the UI.
      status('conflict', id, { revision: data.revision, starred: data.starred })
      return { ok: false, error: 'Another save changed this item. Reload before editing again.' }
    }
    const success = (data, reconciled) => {
      const latest = remember(data)
      if (latest.revision !== data.revision) return conflict(latest)
      minimumClock = Math.max(minimumClock, data.clock)
      status('success', id, { revision: data.revision, starred, reconciled })
      return { ok: true, value: starred }
    }
    function confirmed(data) {
      return (
        isDetail(data, id) &&
        data.confirmed &&
        data.revision === expected + 1 &&
        data.starred === starred
      )
    }
    try {
      const { code, data } = await exchange(id, { operation, signal, write: { choice, expected } })
      if (code === 200 && confirmed(data)) return success(data, false)
      if (code === 409 && isDetail(data, id)) return conflict(data)
      if (code === 422 && data.failure?.tag === 'Rejected') {
        status('rejected', id)
        return { ok: false, failure: { tag: 'Rejected', values: [] } }
      }
      if (code >= 400 && code < 500) {
        status('rejected', id)
        return { ok: false, error: 'The server declined this save.' }
      }
    } catch {
      signal?.throwIfAborted()
    }
    // The server might have committed before the reply was lost. Read the
    // receipt once. A matching boolean alone cannot prove who wrote it.
    try {
      const { code, data } = await exchange(id, { operation, signal })
      if (code === 200 && confirmed(data)) return success(data, true)
      if (code === 200 && isDetail(data, id) && data.revision > expected) return conflict(data)
    } catch {
      signal?.throwIfAborted()
    }
    status('uncertain', id)
    return { ok: false, error: 'Save unconfirmed. Reload when connected to check the result.' }
  }
  return {
    sources: {
      'dex.detail': ({ id }, { signal } = {}) => read(id, signal),
      'dex.favorites': (_args, { signal } = {}) => read(undefined, signal)
    },
    actions: { 'dex.save': save }
  }
}
