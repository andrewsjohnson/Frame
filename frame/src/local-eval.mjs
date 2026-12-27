import { FrameError } from './parser.mjs'
import { scalarBinary, scalarBuiltins, scalarValue, loadScalarModule, caseIndex } from './scalar.mjs'

// A local plan can only contain checked scalar expressions. The general
// evaluator also implements collections, host calls and model bindings.
// Keep operand order, short circuiting, the work budget and mapped failures.
export function localEngine(ir, wasm, observer) {
  const kernels = wasm && loadScalarModule(ir)
  const functions = new Map(ir.functions.map((f) => [f.name, f]))
  let fuel
  function text(value) {
    if (value.length > 65536) throw Error('Text exceeds 65536 characters')
    return value
  }
  function compute(e, env) {
    if (--fuel < 0) throw Error('Work limit reached during this update.')
    switch (e.k) {
      case 'literal':
        return e.value
      case 'ref': {
        const value = env[e.path[0]]
        return e.path.length === 1 ? value : value[e.path[1]]
      }
      case 'choose':
        return evaluate(evaluate(e.test, env) ? e.yes : e.no, env)
      case 'unary':
        return e.op === '!'
          ? !evaluate(e.a, env)
          : e.float
            ? -evaluate(e.a, env)
            : -evaluate(e.a, env) | 0
      case 'binary': {
        const a = evaluate(e.a, env)
        if (e.op === '??') return a ?? evaluate(e.b, env)
        if (e.op === '&&') return a && evaluate(e.b, env)
        if (e.op === '||') return a || evaluate(e.b, env)
        const result = scalarBinary(e.op, a, evaluate(e.b, env), undefined, e.float)
        return typeof result === 'string' ? text(result) : result
      }
      case 'chain': {
        if ((fuel -= e.links.length - 1) < 0) throw Error('Work limit reached during this update.')
        let a = evaluate(e.first, env)
        for (const link of e.links) {
          if (link.op === '??') a ??= evaluate(link.b, env)
          else if (link.op === '&&') a &&= evaluate(link.b, env)
          else if (link.op === '||') a ||= evaluate(link.b, env)
          else {
            a = scalarBinary(link.op, a, evaluate(link.b, env), undefined, link.float)
            if (typeof a === 'string') text(a)
          }
        }
        return a
      }
      case 'cases': {
        const arm = e.arms[caseIndex(e).get(evaluate(e.value, env))]
        return evaluate(arm ? arm.body : e.no, env)
      }
      case 'format': {
        let value = ''
        for (const part of e.parts)
          value +=
            typeof part === 'string'
              ? part
              : String(evaluate(part, env)) + (part.type === 'Length' ? 'px' : '')
        return text(value)
      }
      case 'call': {
        const args = e.args.map((arg) => evaluate(arg.value, env))
        if (e.target === 'builtin') return scalarBuiltins[e.name](...args)
        if (kernels && Object.hasOwn(kernels, e.name)) return kernels[e.name](...args)
        const fn = functions.get(e.name)
        const locals = {}
        for (let i = 0; i < args.length; i++) locals[fn.params[i].name] = args[i]
        return evaluate(fn.value, locals)
      }
      default:
        throw Error('Unsupported local expression ' + e.k)
    }
  }
  function run(e, env) {
    try {
      return compute(e, env)
    } catch (err) {
      if (err instanceof FrameError) throw err
      const error = new FrameError('R0001', err.message, e.at)
      const location = ir.frameSites?.[e.at]?.location
      if (location) error.frame = { ...location }
      throw error
    }
  }
  const direct = ir.frameSites
    ? (e, env) => {
        const site = ir.frameSites[e.at]
        return site ? site.invoke(run, e, env) : compute(e, env)
      }
    : compute
  const evaluate = observer ? observer.wrap(direct) : direct
  const start = ir.frameSites ? evaluate : observer ? observer.wrap(run) : run
  return {
    reset: () => {
      fuel = 200000
    },
    run: start
  }
}

export function checkedScalar(type, value) {
  const result = scalarValue(type, value)
  if (result === undefined) throw TypeError('Expected a ' + type + ' value')
  return result
}
