import { normalize } from './machine.mjs'
import { actionArguments } from './mutations.mjs'

// Called by a trusted host, once per application or request. The third
// argument to execute is supplied by the host, never copied from the input.
export function createServerActions(program, options = {}) {
  const contracts = new Map(program.sources.filter((s) => s.mutation).map((s) => [s.name, s]))
  const check = (type, value) => normalize(program, type, value)
  const fail = (error) => ({ ok: false, error })
  return async function execute(name, input, context) {
    const decl = contracts.get(name)
    if (
      !decl ||
      !Object.hasOwn(options.actions ?? {}, name) ||
      typeof options.actions[name] !== 'function'
    )
      return fail('Unknown action')
    let args
    try {
      args = actionArguments(decl, input, check)
    } catch {
      return fail('Invalid action input')
    }
    const detail = Object.freeze({ name, args })
    // Only the current authorized handler can originate a domain refusal.
    // Unexpected throws (even objects resembling replies) remain private.
    const refused = {}
    let reason
    function reject(value) {
      reason = value
      throw refused
    }
    try {
      if (typeof options.authorize !== 'function' || (await options.authorize(detail, context)) !== true)
        return fail('Not authorized')
      const api = decl.failureType ? { context, fail: reject } : { context, reject }
      const result = await options.actions[name](args, api)
      return { ok: true, value: check(decl.result, result) }
    } catch (error) {
      if (error === refused) {
        if (decl.failureType) {
          try {
            return { ok: false, failure: check(decl.failureType, reason) }
          } catch (invalid) {
            error = invalid
          }
        } else if (typeof reason === 'string' && reason.trim()) return fail(reason.slice(0, 256))
      }
      try {
        options.onError?.(error, { name })
      } catch {}
      return fail('Action failed')
    }
  }
}
