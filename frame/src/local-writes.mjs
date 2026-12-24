import { createMutationManager, dispatchMutation } from './mutations.mjs'
import { normalize } from './values.mjs'

// Status objects live in the same per-mount environment as scalar fields.
// Reuse the normal mutation protocol without constructing a full view snapshot.
export function localWrites(ir, c, options, bits, read, commit, actions, reset, run, report) {
  const fields = c.fields.filter((f) => f.k === 'state')
  const types = Object.fromEntries(fields.map((f) => [f.name, f.type]))
  const manager = createMutationManager(options, {
    snapshot() {
      const env = read()
      return { state: env, status: env }
    },
    check: (type, value, prior) => normalize(ir, type, value, prior),
    update(changes, status, action, install) {
      const current = read()
      let dirty = bits.get(action)
      for (const key in changes) if (changes[key] !== current[key]) dirty |= bits.get(key)
      commit({ ...current, ...changes, [action]: status }, dirty, install)
    }
  })
  let closed = false
  for (const action of c.actions) {
    if (!action.single) continue
    const name = action.name
    const step = action.steps.find((s) => s.k === 'await')
    bits.set(name, 1 << bits.size)
    read()[name] = Object.freeze({ pending: false, error: null })
    actions.set(name, () => {
      const current = read()
      if (closed || current[name].pending) return
      try {
        reset()
        const capture = { ...current }
        for (const s of action.steps) if (s.k === 'let') capture[s.name] = run(s.value, capture)
        return dispatchMutation(ir, action, step, capture, types, manager, reset, run).catch(report)
      } catch (error) {
        report(error)
      }
    })
  }
  return {
    edited(dirty) {
      for (const f of fields) if (dirty & bits.get(f.name)) manager.supersede([f.name])
    },
    dispose() {
      closed = true
      manager.dispose()
    }
  }
}
