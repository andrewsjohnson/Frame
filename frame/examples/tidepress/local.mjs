import { readEdition, find, problem, update } from './collection.mjs'

// The portable host performs no network requests. A failed write leaves the
// draft editable, including when the browser blocks storage for local files.
export function localLibrary(store) {
  const key = 'tidepress:v1'
  function read() {
    return readEdition(store().getItem(key))
  }
  return {
    read,
    sources: {
      'prints.find': ({ query }, ctx) => {
        let items
        try {
          items = find(read(), query)
        } catch {
          return ctx.fail({ tag: 'Unavailable', values: [] })
        }
        return items
      }
    },
    actions: {
      'prints.save': async ({ item }) => {
        const issue = problem(item)
        if (issue) return { ok: false, failure: issue }
        try {
          store().setItem(key, JSON.stringify(update(read(), item)))
          return { ok: true, value: item }
        } catch {
          return { ok: false, failure: { tag: 'WriteFailed', values: [] } }
        }
      }
    }
  }
}
