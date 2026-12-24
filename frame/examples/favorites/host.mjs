// A per-page stand-in for the server. Read counters expose actual provider
// calls. The fixture has no access to Frame's cache or component instances.
export function favoritesHost(wait = () => new Promise((done) => setTimeout(done, 650))) {
  const names = new Map([
    [1, 'Bulbasaur'],
    [25, 'Pikachu'],
    [133, 'Eevee']
  ])
  const starred = new Set()
  const counts = new Map()
  let lists = 0
  return {
    sources: {
      'dex.detail': ({ id }) => {
        const reads = (counts.get(id) ?? 0) + 1
        counts.set(id, reads)
        return { starred: starred.has(id), reads }
      },
      'dex.favorites': () => ({ names: [...starred].map((id) => names.get(id)), reads: ++lists })
    },
    actions: {
      'dex.save': async ({ choice }) => {
        await wait()
        if (choice.refuse || !names.has(choice.id))
          return { ok: false, failure: { tag: 'Rejected', values: [] } }
        if (choice.starred) starred.add(choice.id)
        else starred.delete(choice.id)
        return { ok: true, value: choice.starred }
      }
    }
  }
}
