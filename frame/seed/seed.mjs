// Stage 0. A small tree-walking interpreter for trusted compiler source only.
// Parse once into closures, then evaluate with integer locals and a shared host.
// No Wasm encoder, generated JS, eval, downstream "for" syntax or type checker.
import {host} from './host.mjs'

export function interpret(source, input = source) {
  const h = host(input)
  const globals = new Map(), functions = new Map()
  const tokens = source.match(/\/\/[^\n]*|"(?:\\.|[^"\\])*"|[a-zA-Z_]\w*|\d+|->|==|!=|<=|>=|&&|\|\||\S/g) || []
  const stream = tokens.filter(t => !t.startsWith('//'))
  let pos = 0, slots, names
  const peek = () => stream[pos]
  const next = () => stream[pos++]
  const take = t => peek() === t && !!next()
  function bad(msg) { throw Error('Seed near ' + stream.slice(pos, pos + 6).join(' ') + ' — ' + msg) }
  function need(t) { if (!take(t)) bad('expected ' + t) }
  function binding(name) {
    const slot = slots++
    names.set(name, slot)
    return slot
  }
  const ops = {
    '||': [1], '&&': [2], '==': [3, (a,b) => +(a === b)], '!=': [3, (a,b) => +(a !== b)],
    '<': [4, (a,b) => +(a < b)], '>': [4, (a,b) => +(a > b)],
    '<=': [4, (a,b) => +(a <= b)], '>=': [4, (a,b) => +(a >= b)],
    '+': [5, (a,b) => (a+b)|0], '-': [5, (a,b) => (a-b)|0], '*': [6, Math.imul],
    '/': [6, (a,b) => {
      if (!b || (a === -2147483648 && b === -1)) throw Error('Invalid division')
      return (a/b)|0
    }],
    '%': [6, (a,b) => { if (!b) throw Error('Invalid remainder'); return (a%b)|0 }]
  }
  function atom() {
    if (take('(')) { const e = expr(); need(')'); return e }
    if (take('!')) { const e = atom(); return r => +!e(r) }
    if (take('-')) { const e = atom(); return r => -e(r)|0 }
    const t = next()
    if (t === 'true') return () => 1
    if (t === 'false') return () => 0
    if (/^\d+$/.test(t)) { const n = Number(t)|0; return () => n }
    if (t?.startsWith('"')) { const s = h.internText(JSON.parse(t)); return () => s }
    if (take('(')) {
      const args = []
      if (!take(')')) {
        do { args.push(expr()) } while (take(','))
        need(')')
      }
      let f
      return r => {
        f ||= functions.get(t) || (Object.hasOwn(h.frame, t) && h.frame[t])
        if (!f) throw Error('Seed unknown function ' + t)
        return f(...args.map(a => a(r)))
      }
    }
    if (names.has(t)) { const index = names.get(t); return r => r[index] }
    if (!globals.has(t)) bad('unknown name ' + t)
    return () => globals.get(t)
  }
  function expr(min = 1) {
    let e = atom()
    while (Object.hasOwn(ops, peek()) && ops[peek()][0] >= min) {
      const op = next(), [p, f] = ops[op], left = e, right = expr(p + 1)
      if (op === '&&') e = r => left(r) && right(r)
      else if (op === '||') e = r => left(r) || right(r)
      else e = r => f(left(r), right(r))
    }
    return e
  }
  const done = Symbol('return without value')
  function block() {
    need('{')
    const before = new Map(names), statements = []
    while (!take('}')) statements.push(statement())
    names = before
    return r => {
      for (const step of statements) {
        const ret = step(r)
        if (ret !== undefined) return ret
      }
    }
  }
  function statement() {
    if (take('return')) {
      if (peek() === '}') return () => done
      return expr()
    }
    if (take('if')) {
      const cond = expr(), yes = block(), no = take('else') ? block() : () => {}
      return r => cond(r) ? yes(r) : no(r)
    }
    if (take('while')) {
      const cond = expr(), body = block()
      return r => { while (cond(r)) { const v = body(r); if (v !== undefined) return v } }
    }
    if (take('let') || take('var')) {
      const name = next()
      need('=')
      const value = expr(), slot = binding(name)
      return r => { r[slot] = value(r) }
    }
    if (stream[pos+1] === '=') {
      const name = next()
      need('=')
      const value = expr()
      if (names.has(name)) { const i = names.get(name); return r => { r[i] = value(r) } }
      if (!globals.has(name)) bad('assignment to unknown global ' + name)
      return r => { globals.set(name, value(r)) }
    }
    const value = expr()
    return r => { value(r) }
  }
  while (pos < stream.length) {
    if (take('var')) {
      globals.set(next(), 0)
      need(':'); next()
      continue
    }
    need('fn')
    const name = next()
    slots = 0
    names = new Map()
    need('(')
    if (!take(')')) {
      do { binding(next()); need(':'); next() } while (take(','))
      need(')')
    }
    if (take('->')) next()
    const body = block()
    functions.set(name, (...args) => body(args))
  }
  return h.result(functions.get('main')())
}
