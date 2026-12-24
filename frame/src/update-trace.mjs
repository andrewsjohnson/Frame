// This optional observer records source sites, never the evaluated values.
// A transaction starts at recomputation, after action arguments are resolved.
// Repeated evaluations of a row template share one bounded counter per site.
export function createUpdateTrace(options, renderer, component) {
  let sites
  let revision = 0
  return {
    wrap(compute) {
      return (e, env, read) => {
        if (sites && Number.isInteger(e.at)) {
          const key = e.at + '/' + e.k
          const site = sites.get(key)
          if (site) site.count++
          else sites.set(key, { at: e.at, kind: e.k, count: 1 })
        }
        return compute(e, env, read)
      }
    },
    begin() {
      sites = new Map()
    },
    end() {
      const result = Object.freeze(Array.from(sites.values(), (site) => Object.freeze(site)))
      sites = undefined
      return result
    },
    send({ expressions, collections, recomputed }, published = []) {
      const event = Object.freeze({
        component,
        renderer,
        revision: ++revision,
        expressions,
        recomputed: Object.freeze(recomputed),
        collections: Object.freeze(collections),
        published: Object.freeze(published)
      })
      try {
        options.onProfile?.(event)
      } catch (error) {
        // Instrumentation cannot roll back a committed transaction or
        // turn a successful server reply into a failed write.
        try {
          options.onError?.(error)
        } catch {}
      }
    }
  }
}
