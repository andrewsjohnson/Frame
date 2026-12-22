'use client'
import * as React from "react"
// All offsets refer to UTF-16 positions in the original source, including within interpolations.
class FrameError extends Error {
  constructor(code, message, at = 0, hint = '') {
    super(message)
    this.name = 'FrameError'
    Object.assign(this, { code, at, hint })
  }
  location(src) {
    const lines = src.slice(0, this.at).split('\n')
    return { line: lines.length, column: lines.at(-1).length + 1 }
  }
  format(src, path = 'input.frame') {
    const { line, column } = this.location(src)
    const body = src.split('\n')[line - 1] || ''
    return [
      `${path}:${line}:${column}  ${this.code}  ${this.message}`,
      '  ' + body,
      '  ' + ' '.repeat(column - 1) + '^',
      this.hint
    ]
      .filter(Boolean)
      .join('\n')
  }
}
function fail(node, message, code = 'E0100', hint = '') {
  throw new FrameError(code, message, node.at, hint)
}
const forbidden = new Set(['prototype', 'constructor', '__proto__'])
function scan(source, offset = 0) {
  const tokens = []
  const lex =
    /(\s+|\/\/[^\n]*)|([A-Za-z_][\w]*)|([0-9]+)|(#[a-fA-F0-9]{6}\b)|("(?:[^"\\\n]|\\.)*")|(=>|->|==|!=|<=|>=|\+=|-=|\*=|&&|\|\||\.\.|[(){}\[\]|:,.!?<>=+*%\/-])/y
  let i = 0
  while (i < source.length) {
    lex.lastIndex = i
    const m = lex.exec(source)
    if (!m)
      fail(
        { at: offset + i },
        source[i] === '"' ? 'Unclosed string' : `Unexpected character '${source[i]}'`
      )
    const t = {
      at: offset + i,
      v: m[0],
      k: m[1] ? 'space' : m[2] ? 'id' : m[3] ? 'int' : m[4] ? 'color' : m[5] ? 'string' : 'punc'
    }
    if (t.k === 'id' && forbidden.has(t.v)) fail(t, 'Reserved identifier ' + t.v)
    if (!m[1]) tokens.push(t)
    i = lex.lastIndex
  }
  tokens.push({ at: offset + i, k: 'end', v: '<end>' })
  return tokens
}
const precedence = new Map([
  ['..', 1],
  ['||', 2],
  ['&&', 3],
  ['==', 4],
  ['!=', 4],
  ['<', 5],
  ['>', 5],
  ['<=', 5],
  ['>=', 5],
  ['+', 6],
  ['-', 6],
  ['*', 7],
  ['/', 7],
  ['%', 7]
])
class Parser {
  constructor(source, offset = 0) {
    this.ts = scan(source, offset)
    this.i = 0
  }
  get t() {
    return this.ts[this.i]
  }
  eat(v) {
    if (this.t.v === v) {
      this.i++
      return true
    }
    return false
  }
  need(v) {
    if (!this.eat(v)) fail(this.t, `Expected '${v}', found '${this.t.v}'`)
  }
  name() {
    if (
      this.t.k !== 'id' ||
      [
        'true',
        'false',
        'bind',
        'await',
        'try',
        'if',
        'else',
        'let',
        'edit',
        'state',
        'resource',
        'action',
        'single',
        'component',
        'fn',
        'view',
        'record',
        'type',
        'match',
        'for',
        'in',
        'return',
        'model',
        'own'
      ].includes(this.t.v)
    )
      fail(this.t, 'Expected a name, found ' + this.t.v)
    return this.ts[this.i++].v
  }
  many(close, read, comma = false) {
    const items = []
    while (!this.eat(close)) {
      if (this.t.k === 'end') fail(this.t, `Missing '${close}'`)
      items.push(read())
      if (comma && this.t.v !== close) this.need(',')
      else this.eat(',')
    }
    return items
  }
  path() {
    const at = this.t.at,
      path = [this.name()]
    while (this.eat('.')) path.push(this.name())
    return { k: 'ref', at, path }
  }
  typeName() {
    if (this.eat('(')) {
      const args = this.many(')', () => this.typeName(), true)
      this.need('->')
      return '(' + args.join(', ') + ') -> ' + this.typeName()
    }
    const head = this.name()
    if (head === 'View' && this.eat('?')) return 'View?'
    if (!this.eat('<')) return head
    const arg = this.typeName()
    // Split >= at the end of a generic type immediately followed by an initializer.
    if (this.t.v === '>=') this.ts[this.i] = { ...this.t, v: '=', at: this.t.at + 1 }
    else this.need('>')
    return head + '<' + arg + '>'
  }
  generic(multiple = false) {
    if (!this.eat('<')) return null
    const names = [this.name()]
    while (multiple && this.eat(',')) names.push(this.name())
    this.need('>')
    return names.join(',')
  }
  union(at) {
    const name = this.name(),
      param = this.generic(),
      variants = []
    this.need('=')
    this.eat('|')
    do {
      const at = this.t.at,
        name = this.name()
      const types = this.eat('(') ? this.many(')', () => this.typeName(), true) : []
      variants.push({ at, name, types })
    } while (this.eat('|'))
    return { name, param, at, variants }
  }
  matching(at, view) {
    const value = this.expr()
    this.need('{')
    const arms = this.many('}', () => {
      const at = this.t.at,
        name = this.name()
      const names = this.eat('(') ? this.many(')', () => this.name(), true) : []
      this.need('=>')
      const valueAt = this.t.at
      const body = view ? (this.t.v === '{' ? this.views() : [this.viewNode()]) : this.expr()
      return { name, names, body, at, valueAt, end: this.end() }
    })
    return { k: 'match', at, value, arms }
  }
  params(open, close, defaults = false) {
    this.need(open)
    return this.many(
      close,
      () => {
        const at = this.t.at,
          name = this.name()
        this.need(':')
        const type = this.typeName(),
          init = defaults && this.eat('=') ? this.expr() : null
        return { at, name, type, init }
      },
      open === '('
    )
  }
  args(widget = false) {
    this.need('(')
    return this.many(
      ')',
      () => {
        const at = this.t.at
        let name = null
        if (this.t.k === 'id' && this.ts[this.i + 1].v === ':') {
          name = this.name()
          this.need(':')
        }
        const valueAt = this.t.at
        const value = widget && name ? this.propertyValue(name) : this.expr()
        return { at, name, value, valueAt, end: this.end() }
      },
      true
    )
  }
  string(token) {
    const text = token.v.slice(1, -1),
      parts = []
    const add = (s) => {
      if (s) {
        try {
          parts.push(JSON.parse('"' + s + '"'))
        } catch {
          fail(token, 'Invalid string escape')
        }
      }
    }
    let i = 0
    for (const m of text.matchAll(/\{([^{}]*)\}/g)) {
      add(text.slice(i, m.index))
      const nested = new Parser(m[1], token.at + 2 + m.index)
      parts.push(nested.expr())
      nested.need('<end>')
      i = m.index + m[0].length
    }
    add(text.slice(i))
    return { k: 'format', parts, at: token.at }
  }
  atom() {
    const t = this.t,
      at = t.at
    if (this.t.v === 'style' && this.ts[this.i + 1]?.v === '{') {
      this.i++
      return { k: 'style', at, entries: this.styleBody() }
    }
    if (this.eat('match')) return this.matching(at, false)
    if (this.eat('[')) return { k: 'list', at, items: this.many(']', () => this.expr(), true) }
    if (this.eat('(')) {
      const a = this.expr()
      this.need(')')
      return a
    }
    if (this.eat('!') || this.eat('-')) return { k: 'unary', at, op: t.v, a: this.expr(8) }
    if (this.eat('bind')) return { k: 'bind', at, ref: this.path() }
    if (t.k === 'int') {
      if (+t.v > 2147483647) fail(t, 'Integer literal exceeds 2147483647')
      this.i++
      const length = this.t.at === at + t.v.length && this.eat('px')
      return { k: 'literal', at, type: length ? 'Length' : 'Int', value: +t.v }
    }
    if (t.k === 'string') {
      this.i++
      return this.string(t)
    }
    if (t.k === 'color') {
      this.i++
      return { k: 'literal', at, type: 'Color', value: t.v.toLowerCase() }
    }
    if (this.eat('true') || this.eat('false'))
      return { k: 'literal', at, type: 'Bool', value: t.v === 'true' }
    if (t.k !== 'id') fail(t, 'Expected a value, found ' + t.v)
    const a = this.path()
    if (this.t.v === '(') {
      const methodAt = a.path.length > 1 ? this.ts[this.i - 1].at : undefined
      return {
        k: 'call',
        at,
        name: a.path.join('.'),
        args: this.args(),
        ...(methodAt != null ? { methodAt } : {})
      }
    }
    return a
  }
  // A lambda prefix is recognized only when the closing ')' precedes '=>'.
  // Ordinary parenthesized expressions keep their existing precedence.
  lambdaHead() {
    if (this.t.k === 'id' && this.ts[this.i + 1]?.v === '=>') return true
    if (this.t.v !== '(') return false
    let depth = 0
    for (let n = this.i; n < this.ts.length; n++) {
      const v = this.ts[n].v
      if (v === '(') depth++
      if (v === ')' && --depth === 0) return this.ts[n + 1]?.v === '=>'
    }
    return false
  }
  expr(min = 1) {
    if (min === 1 && this.lambdaHead()) {
      const at = this.t.at
      const parameter = () => {
        const t = this.t,
          name = this.name()
        return { at: t.at, name, type: this.eat(':') ? this.typeName() : null }
      }
      const params = this.eat('(') ? this.many(')', parameter, true) : [parameter()]
      this.need('=>')
      return { k: 'lambda', at, params, body: this.expr() }
    }
    let a = this.atom()
    while (this.t.v === '(' || this.t.v === '.') {
      if (this.eat('.')) {
        const at = this.t.at,
          name = this.name()
        a =
          this.t.v === '('
            ? { k: 'call', at, name, args: this.args(), receiver: a }
            : { k: 'project', at, base: a, field: name }
      } else a = { k: 'invoke', name: 'callback', at: a.at, callee: a, args: this.args() }
    }
    while (precedence.get(this.t.v) >= min) {
      const { v: op, at } = this.ts[this.i++]
      if (
        [
          '<end>',
          ')',
          '}',
          ']',
          ',',
          'component',
          'model',
          'action',
          'view',
          'fn',
          'type',
          'record',
          'state',
          'let'
        ].includes(this.t.v)
      )
        fail(
          { at },
          'Expected a value after ' + op,
          'E0100',
          'Finish the expression or remove the operator.'
        )
      const b = this.expr(precedence.get(op) + 1)
      a = { k: 'binary', at, op, a, b }
    }
    return a
  }
  views() {
    this.need('{')
    return this.many('}', () => this.viewNode())
  }
  viewNode() {
    const at = this.t.at
    if (this.eat('match')) return this.matching(at, true)
    // A slot with a block supplies content, while a bare slot renders it.
    if (this.t.v === 'slot' && this.ts[this.i + 1]?.k === 'id') {
      this.i++
      const slot = { k: 'slot', at: this.t.at, name: this.name() }
      if (this.t.v === '{') slot.children = this.views()
      return slot
    }
    if (this.eat('for')) {
      const item = this.name()
      this.need('in')
      const list = this.expr()
      if (!this.eat('key'))
        fail(
          this.t,
          'A list view needs a stable key',
          'E0602',
          'Use for ' + item + ' in items key ' + item + '.id { ... }'
        )
      const key = this.expr()
      return { k: 'for', at, item, list, key, children: this.views() }
    }
    if (this.eat('if')) {
      let capture = null
      if (this.eat('let')) {
        capture = this.name()
        this.need('=')
      }
      const test = this.expr(),
        yes = this.views(),
        no = this.eat('else') ? this.views() : []
      return { k: 'if', at, capture, test, yes, no }
    }
    const name = this.name()
    const hasParens = this.t.v === '('
    const args = hasParens ? this.args(true) : []
    const insert = hasParens ? this.ts[this.i - 1].at : this.end()
    const trailing = hasParens && this.ts[this.i - 2]?.v === ','
    const key = this.eat('key') ? this.expr() : null
    const children = this.t.v === '{' ? this.views() : null
    return { k: 'widget', at, name, args, key, children, insert, hasParens, trailing }
  }
  action() {
    const at = this.t.at,
      single = this.eat('single')
    this.need('action')
    const name = this.name()
    const params = this.params('(', ')')
    let declared = null
    if (this.eat('!')) {
      this.need('{')
      declared = this.many('}', () => this.name(), true)
    }
    this.need('{')
    const steps = this.many('}', () => {
      const at = this.t.at
      if (this.eat('let')) {
        const name = this.name()
        this.need('=')
        if (this.eat('try')) {
          this.need('await')
          return { k: 'await', at, name, value: this.expr() }
        }
        return { k: 'let', at, name, value: this.expr() }
      }
      const k = this.t.v
      if (this.eat('edit') || this.eat('optimistic')) {
        this.need('{')
        const changes = this.many('}', () => {
          const target = this.path(),
            op = this.t.v
          if (!['=', '+=', '-=', '*='].includes(op)) fail(this.t, 'Expected an assignment in ' + k)
          this.i++
          return { at: target.at, target, op, value: this.expr() }
        })
        return { k, at, changes }
      }
      if (this.eat('try')) {
        this.need('await')
        return { k: 'await', at, value: this.expr() }
      }
      fail(
        this.t,
        'An action expects let, optimistic, edit or try await',
        'E0401',
        'Place state changes inside edit { ... }.'
      )
    })
    return { at, name, params, single, steps, declared }
  }
  resource(at) {
    const name = this.name()
    this.need('=')
    const source = this.path()
    const value = { k: 'request', at: source.at, name: source.path.join('.'), args: this.args() }
    const seen = new Set()
    const durations = { debounce: 0 }
    let refreshOnFocus = false
    while (this.eat('.')) {
      const token = this.t,
        op = this.name()
      if (
        !['debounce', 'cacheFor', 'staleAfter', 'refreshOnFocus', 'latest'].includes(op) ||
        seen.has(op)
      )
        fail(
          token,
          'Unknown or repeated resource modifier ' + op,
          'E0701',
          'Use each policy at most once on a source read.'
        )
      seen.add(op)
      this.need('(')
      if (op === 'refreshOnFocus') refreshOnFocus = true
      else if (op !== 'latest') {
        const n = this.t,
          unit = this.ts[this.i + 1],
          units = { ms: 1, s: 1000, min: 60000, h: 3600000 }
        const max = op === 'debounce' ? 60000 : 86400000
        if (
          n.k !== 'int' ||
          !unit ||
          unit.at !== n.at + n.v.length ||
          !Object.hasOwn(units, unit.v) ||
          Number(n.v) * units[unit.v] > max
        )
          fail(
            n,
            op + ' needs a whole duration from 0ms to ' + (op === 'debounce' ? '60s' : '24h'),
            'E0701',
            'Use ms, s, min or h immediately after the number.'
          )
        durations[op] = Number(n.v) * units[unit.v]
        this.i += 2
      } else if (this.t.v !== ')') fail(this.t, 'latest takes no arguments', 'E0701')
      if (this.t.v !== ')') fail(this.t, 'Unexpected argument to ' + op, 'E0701')
      this.need(')')
    }
    const { debounce, staleAfter = 0, cacheFor = staleAfter } = durations
    if (staleAfter > cacheFor)
      fail(
        { at },
        'staleAfter cannot exceed cacheFor',
        'E0701',
        'Retain the result at least as long as it stays fresh.'
      )
    const shared = seen.has('cacheFor') || seen.has('staleAfter') || refreshOnFocus
    return {
      k: 'resource',
      at,
      name,
      value,
      debounce,
      policy: 'latest',
      ...(shared ? { shared: true, cacheFor, staleAfter, refreshOnFocus } : {})
    }
  }
  component(at, name, model = false) {
    const params = this.params('(', ')', true),
      fields = [],
      actions = [],
      owns = []
    let views = null
    this.need('{')
    while (!this.eat('}')) {
      const t = this.t
      if (this.eat('state') || this.eat('let')) {
        const name = this.name()
        const annotation = this.eat(':') ? this.typeName() : null
        this.need('=')
        fields.push({ at: t.at, name, annotation, k: t.v, value: this.expr() })
      } else if (this.eat('resource')) {
        if (model) fail(t, 'Declare resources on the component that owns their lifetime', 'E0702')
        fields.push(this.resource(t.at))
      } else if (this.eat('own')) {
        if (model) fail(t, 'Nested model ownership is not supported')
        const name = this.name()
        this.need('=')
        const from = this.name(),
          args = this.args()
        owns.push({ at: t.at, name, from, args })
      } else if (this.eat('view')) {
        if (model) fail(t, 'Models do not declare a view')
        if (views) fail(t, 'Only one view is allowed')
        views = this.views()
      } else if (['single', 'action'].includes(t.v)) actions.push(this.action())
      else fail(t, 'Expected state, let, resource, action, view or a closing brace')
    }
    if (!model && !views) fail({ at }, 'Missing view in ' + name)
    return { at, name, params, fields, actions, views, owns }
  }
  end() {
    const t = this.ts[this.i - 1]
    return t.at + t.v.length
  }
  propertyValue(name) {
    const t = this.t,
      at = t.at
    if (
      ['opacity', 'scale'].includes(name) &&
      t.k === 'int' &&
      this.ts[this.i + 1]?.v === '.' &&
      this.ts[this.i + 2]?.k === 'int'
    ) {
      this.i += 3
      return { k: 'literal', at, type: 'Scalar', value: Number(t.v + '.' + this.ts[this.i - 1].v) }
    }
    if (name === 'transition' || name === 'animation') {
      if (this.eat('none')) return { k: 'motion', at, name: 'none' }
      // These are ordinary prop names on Frame and React components too.
      // Only a literal duration selects the special motion grammar.
      const durationAt = this.i + (name === 'animation' ? 1 : 0)
      if (this.ts[durationAt]?.k !== 'int' || this.ts[durationAt + 1]?.v !== 'ms') return this.expr()
      const effect = name === 'animation' ? this.name() : 'transition'
      const n = this.t
      if (
        n.k !== 'int' ||
        +n.v > 60000 ||
        this.ts[this.i + 1]?.v !== 'ms' ||
        this.ts[this.i + 1].at !== n.at + n.v.length
      )
        fail(n, 'Use a duration from 0ms to 60000ms', 'E0805')
      this.i += 2
      const easing =
        this.t.k === 'id' && this.ts[this.i + 1]?.v !== ':' && !['when', 'web'].includes(this.t.v)
          ? this.name()
          : 'ease'
      return { k: 'motion', at, name: effect, ms: +n.v, easing }
    }
    return this.expr()
  }
  styleBody() {
    this.need('{')
    return this.many('}', () => {
      const at = this.t.at
      if (this.eat('when')) {
        const condition = this.path().path.join('.')
        let op, width
        if (condition === 'container.width') {
          op = this.t.v
          if (!['<', '<=', '>', '>='].includes(op))
            fail(this.t, 'Compare the container width with a length', 'E0803')
          this.i++
          width = this.atom()
          if (width.type !== 'Length') fail(width, 'A container breakpoint needs a px length', 'E0803')
        }
        return { k: 'when', at, condition, op, width, entries: this.styleBody() }
      }
      if (this.eat('web')) return { k: 'web', at, entries: this.styleBody() }
      const name = this.name()
      this.need(':')
      const valueAt = this.t.at
      const value = this.propertyValue(name)
      return { k: 'property', at, name, value, valueAt, end: this.end() }
    })
  }
  theme(at) {
    const name = this.name(),
      values = []
    const group = (dark) => {
      const loc = this.t.at,
        category = this.name()
      const leaf = () => {
        const start = this.t.at,
          key = this.name()
        this.need('=')
        const value = this.expr()
        values.push({ name: category + '.' + key, at: start, dark, value, end: this.end() })
      }
      if (this.eat('.')) leaf()
      else {
        this.need('{')
        this.many('}', leaf)
      }
    }
    this.need('{')
    this.many('}', () => {
      if (this.eat('dark')) {
        this.need('{')
        this.many('}', () => group(true))
      } else group(false)
    })
    return { at, name, values }
  }
  program(module = false) {
    const themes = [],
      records = [],
      sources = [],
      functions = [],
      components = [],
      unions = [],
      models = []
    while (this.t.k !== 'end') {
      const { at, v } = this.t
      // Placement is contextual, so existing fields and parameters named
      // "client" or "server" retain their meaning.
      const qualifier = {}
      if (this.eat('server') || this.eat('client')) {
        if (
          this.t.v !== 'component' &&
          !(v === 'server' && ['source', 'fn', 'action'].includes(this.t.v))
        )
          fail(
            { at },
            v === 'server'
              ? 'Expected component, fn, source or action after server'
              : 'Expected component after client',
            'E1101'
          )
        qualifier.placement = v
      }
      if (this.eat('theme')) themes.push(this.theme(at))
      else if (this.eat('style')) {
        const name = this.name()
        this.need(':')
        const target = this.name()
        functions.push({
          at,
          name,
          namedStyle: true,
          params: [],
          result: 'Style<' + target + '>',
          value: { k: 'style', at, entries: this.styleBody() }
        })
      } else if (this.eat('source') || (qualifier.placement === 'server' && this.eat('action'))) {
        const mutation = this.ts[this.i - 1].v === 'action'
        const name = this.path().path.join('.')
        const params = this.params('(', ')')
        this.need('->')
        const result = this.typeName()
        // A server action declares a callable public contract. Its implementation
        // stays in the host and never becomes part of the checked program.
        if (mutation) {
          const invalidates = [],
            invalidationSites = []
          if (this.eat('invalidates')) {
            do {
              const target = this.path()
              invalidates.push(target.path.join('.'))
              invalidationSites.push({ at: target.at })
            } while (this.eat(','))
          }
          sources.push({ at, name, params, result, mutation: true, invalidates, invalidationSites })
        } else sources.push({ at, name, ...qualifier, params, result })
      } else if (this.eat('type')) unions.push(this.union(at))
      else if (this.eat('model')) models.push(this.component(at, this.name(), true))
      else if (this.eat('record')) records.push({ at, name: this.name(), params: this.params('{', '}') })
      else if (this.eat('fn')) {
        const name = this.name(),
          param = this.generic(true),
          params = this.params('(', ')')
        this.need('->')
        const result = this.typeName(),
          block = !this.eat('=')
        if (block) {
          this.need('{')
          this.eat('return')
        }
        const value = this.expr()
        if (block) this.need('}')
        functions.push({ at, name, ...qualifier, param, params, result, value })
      } else if (this.eat('react')) {
        this.need('component')
        const name = this.name()
        const params = this.params('(', ')', true)
        if (this.t.v === '{')
          fail(this.t, 'A React component is provided by the host. Omit the body.', 'E1005')
        components.push({
          at,
          name,
          hostName: name,
          react: true,
          params,
          fields: [],
          actions: [],
          views: [],
          owns: []
        })
      } else if (this.eat('component'))
        components.push({ ...this.component(at, this.name()), ...qualifier })
      else
        fail(
          this.t,
          'Expected component, server, client, react component, style, theme, model, type, source, fn or record'
        )
    }
    const entry = components.findLast((c) => !c.react)?.name
    if (!module && !entry) fail(this.t, 'Define a component to run')
    return {
      version: 4,
      themes,
      sources,
      records,
      functions,
      components,
      unions,
      models,
      entry
    }
  }
}
function parse(source, { module = false } = {}) {
  if (source.length > 100000) throw new FrameError('E0102', 'Source exceeds 100,000 characters')
  return new Parser(source).program(module)
}

// Deterministic demo library. Geometry is independent of ink and of the canvas.
function trace(count, seed = 4021) {
  if (count < 1 || count > 512) throw Error('trace expects 1 to 512 paths')
  const phase = seed === 4021 ? 0 : seed % 13
  const rnd = () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296
  const lines = []
  const vortices = [
    [245 + phase * 12, 129 + phase * 6, 144 + phase * 4],
    [591 + phase * 4, 225 - phase * 7, -170],
    [800, 30, 74],
    [-42, 332, -80]
  ]
  for (let i = 0; i < count; i++) {
    const x = rnd() * 900 - 50,
      y = rnd() * 430 - 40
    const opacity = 0.16 + 0.84 * rnd(),
      width = 0.48 + 1.4 * rnd()
    const n = 140 + Math.floor(125 * rnd()),
      points = new Float32Array(4 * n + 2)
    points[n * 2] = x
    points[n * 2 + 1] = y
    for (const direction of [-1, 1]) {
      let u = x,
        v = y
      for (let j = 1; j <= n; j++) {
        let dx = 0.87,
          dy = 0.3 * Math.sin(u * 0.016) + 0.37 * Math.cos(v * 0.026 + u * 0.007)
        for (const [a, b, strength] of vortices) {
          const d = (u - a) ** 2 + (v - b) ** 2 + 720
          dx -= (strength * (v - b)) / d
          dy += (strength * (u - a)) / d
        }
        const d = Math.hypot(dx, dy) + 0.03
        u += (direction * 2.16 * dx) / d
        v += (direction * 2.16 * dy) / d
        const k = 2 * (n + direction * j)
        points[k] = u
        points[k + 1] = v
      }
    }
    lines.push({ points, width, opacity })
  }
  return Object.freeze({ kind: 'Paths', count, lines })
}
function paint(canvas, paths, ink, paper) {
  const g = canvas.getContext('2d')
  g.save()
  g.scale(canvas.width / 800, canvas.height / 350)
  g.fillStyle = paper ?? '#070d18'
  g.fillRect(0, 0, 800, 350)
  const gradient = g.createLinearGradient(15, 30, 780, 320)
  const hue = (k) => parseInt(ink.slice(k, k + 2), 16)
  const tint = 'rgb(' + [1, 3, 5].map((i) => Math.round(hue(i) * 0.36 + 156)).join(',') + ')'
  for (const [offset, color] of [
    [0, ink + '77'],
    [0.3, ink],
    [0.48, tint],
    [0.67, ink],
    [1, ink + '99']
  ])
    gradient.addColorStop(offset, color)
  g.lineCap = 'round'
  for (const p of paths.lines) {
    const a = p.points
    g.beginPath()
    g.moveTo(a[0], a[1])
    for (let j = 2; j < a.length; j += 2) g.lineTo(a[j], a[j + 1])
    if (paper) {
      // A single pigment printed on a flat ground. Keep the open spaces.
      g.strokeStyle = ink
      g.lineWidth = p.width * 0.74
      g.globalAlpha = 0.24 + p.opacity * 0.69
      g.stroke()
      continue
    }
    g.strokeStyle = ink
    g.lineWidth = p.width * 5
    g.globalAlpha = 0.048
    g.stroke()
    g.strokeStyle = gradient
    g.lineWidth = p.width
    g.globalAlpha = p.opacity * 0.85
    g.stroke()
    const i = 2 * Math.floor((a.length - 2) * p.opacity * 0.5)
    g.globalAlpha = p.opacity
    g.fillStyle = tint
    g.beginPath()
    g.arc(a[i], a[i + 1], 1.65, 0, Math.PI * 2)
    g.fill()
  }
  g.restore()
}

// One cache per mounted tree by default. A host can explicitly share an
// instance. Neither request handles nor live cache entries enter checkpoints.
function createResourceCache({ now = Date.now, limit = 128 } = {}) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 4096)
    throw RangeError('Resource cache limit must be 1–4096')
  const generations = new Map(),
    readers = new Set(),
    entries = new Map(),
    flights = new Map(),
    watchers = new Map()
  let serial = 0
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
  function invalidate(source, provider, origin) {
    if (typeof source !== 'string' || !source) throw TypeError('Expected a source name')
    if (provider !== undefined && typeof provider !== 'function')
      throw TypeError('Expected a source provider')
    const providers = generations.get(source)
    if (provider && !providers?.has(provider)) return
    // Match complete fields only, across all contracts and argument variants.
    const fields = provider ? [source, providers.get(provider)] : [source]
    const prefix = JSON.stringify(fields).slice(0, -1) + ','
    if (provider) providers.delete(provider)
    else generations.delete(source)
    const observers = [...readers]
    for (const k of entries.keys()) if (k.startsWith(prefix)) entries.delete(k)
    const retired = []
    for (const [k, job] of flights) {
      if (!k.startsWith(prefix)) continue
      flights.delete(k)
      retired.push(job)
    }
    for (const job of retired) job.controller.abort()
    // Shared subscribers may have separate clocks. Reuse the outcome even
    // if a fast provider finishes between two zero-delay callbacks.
    const wave = new Map()
    for (const fn of observers) if (readers.has(fn)) fn(source, provider, wave, origin)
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


// A resource belongs to exactly one mounted instance. Only the frozen data
// ever enters a snapshot. Timers, source functions and signals stay here.
function resourceValue(tag, ...values) {
  return Object.freeze({ tag, values: Object.freeze(values) })
}
const loadingValue = resourceValue('Loading')
function failureValue(e) {
  return resourceValue('Failed', String(e?.message ?? e ?? 'Request failed').slice(0, 1024))
}

// Export only a settled, checked machine result selected by the server.
// Provider error messages can include internal URLs, credentials or details.
const publicFailure = resourceValue('Failed', 'Request failed')
function resourceSnapshot(decl, data) {
  const tag = data.value.tag
  if (tag !== 'Ready' && tag !== 'Failed') return null
  return Object.freeze({
    source: decl.value.name,
    contract: decl.contract ?? null,
    args: data.args,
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
    if (value.tag === 'Failed' && typeof value.values[0] === 'string') return publicFailure
    if (value.tag !== 'Ready') continue
    try {
      return resourceValue('Ready', validate(decl.result, value.values[0]))
    } catch {
      // A malformed snapshot is a miss. Activation will start a normal read.
    }
  }
  return null
}

function createResourceManager(options, equal, validate, publish) {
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
      seed ||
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
      invalidation: updating && key ? change.invalidation : undefined,
      hydrated: !!seed,
      replay,
      id: Symbol(decl.name),
      immediate: updating && !change.value,
      data: Object.freeze({
        args,
        value,
        paused: !!replay && value.tag === 'Loading',
        refreshing,
        refreshError: updating ? (change.refreshError ?? null) : null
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
    let value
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
      if (slot.key) {
        // A first subscriber may have completed while our debounce timer ran.
        let received = !slot.immediate && pool.peek(slot.key, decl)
        if (received?.fresh) announce(slot, 'cached')
        else {
          const request = pool.acquire(
            slot.key,
            decl,
            context,
            (ctx) => read(data.args, ctx),
            slot.invalidation
          )
          slot.invalidation = undefined
          announce(slot, request.joined ? 'joined' : 'network', { requestId: request.id })
          received = await request.promise
        }
        if (!current(slot)) return announce(slot, 'ignored')
        slot.time = received.time
        value = resourceValue('Ready', received.result)
      } else {
        const result = await read(data.args, context)
        if (!current(slot)) return announce(slot, 'ignored')
        value = resourceValue('Ready', validateResult(result))
      }
    } catch (e) {
      if (!current(slot)) return announce(slot, 'ignored')
      value = failureValue(e)
    }
    // An adapter may ignore AbortSignal or finish after A → B → A.
    // Identity of the operation, never just its arguments, decides ownership.
    if (!current(slot)) return announce(slot, 'ignored')
    slot.finished = true
    function deliver() {
      if (value.tag === 'Failed' && data.refreshing)
        publish(decl, data.value, { time: slot.time, refreshError: value.values[0] })
      else publish(decl, value, { time: slot.time })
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
  function onInvalidate(source, read, wave, origin) {
    for (const slot of [...slots.values()]) {
      if (slot.decl.value.name !== source || (read && read !== provider(slot.decl))) continue
      invalidateSlot(slot, wave, origin)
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
      if (slot.key && slot.data.value.tag === 'Ready') {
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
    invalidate(source) {
      if (!active || closed) return
      const read = sourceFor(source)
      if (typeof read === 'function') pool.invalidate?.(source, read, owner)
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
        if (slot.generation !== pool.generation?.(slot.decl.value.name, provider(slot.decl)))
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
function jsonSource(endpoint, { fetch: request = globalThis.fetch } = {}) {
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
function querySource(client, read, { scope, staleTime = 0 } = {}) {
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

// Sample host adapter. No part of the type checker or scheduler depends on it.
const presetCatalog = [
  { id: 2, title: 'Tidal glass', palette: 'Ocean', ink: '#66efcc', trails: 154 },
  { id: 5, title: 'Solar flare', palette: 'Ember', ink: '#ff986f', trails: 184 },
  { id: 11, title: 'Lunar bloom', palette: 'Iris', ink: '#b89aff', trails: 138 },
  { id: 19, title: 'Blue hour', palette: 'Ocean', ink: '#6eafff', trails: 172 },
  { id: 23, title: 'Copper light', palette: 'Ember', ink: '#ffc368', trails: 124 },
  { id: 8, title: 'Afterglow', palette: 'Iris', ink: '#ed99d5', trails: 166 }
]
function findPresets({ query }) {
  const term = String(query ?? '')
    .trim()
    .toLowerCase()
  return presetCatalog
    .filter((p) => (p.title + ' ' + p.palette).toLowerCase().includes(term))
    .map((p) => ({ ...p }))
}
function searchPresets(args, { signal }) {
  return new Promise((resolve, reject) => {
    const stop = () => {
      clearTimeout(timer)
      reject(Error('Search cancelled'))
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', stop)
      resolve(findPresets(args))
    }, 480)
    if (signal.aborted) stop()
    else signal.addEventListener('abort', stop, { once: true })
  })
}

// The runtime selects precompiled rules. Expression results never become selectors.
// A declaration keeps its source interval so the inspector can follow a match arm.
function styleAtom(expr, run, design) {
  const rule = design.rules[expr.index]
  let value = rule.literal
  if (rule.dynamic) value = run(expr.input)
  const css = rule.dynamic
    ? expr.input.k === 'compoundCSS'
      ? value
      : styleScalar(rule.type, value)
    : rule.css
  return Object.freeze({
    index: expr.index,
    at: expr.at,
    end: expr.end,
    name: rule.name,
    when: rule.when,
    token: rule.token,
    css,
    value,
    origin: expr.origin
  })
}
function styleScalar(type, value) {
  if (type === 'Length') return Math.max(0, value) + 'px'
  if (type === 'Columns') return 'repeat(' + Math.max(1, Math.min(64, value)) + ', minmax(0, 1fr))'
  if (type === 'Opacity') return String(Math.min(1, Math.max(0, value)))
  if (type === 'Scale') return String(Math.max(0, value))
  if (type === 'Stroke') return Math.max(0, value[0]) + 'px solid ' + value[1]
  if (type === 'Blur') return 'blur(' + Math.max(0, value) + 'px)'
  return String(value)
}
function mergeStyles(styles) {
  const slots = new Map()
  for (const style of styles) {
    for (const x of style.items) {
      const key = x.when + '|' + x.name
      slots.delete(key)
      slots.set(key, x)
    }
  }
  return Object.freeze({ kind: 'Style', items: Object.freeze([...slots.values()]) })
}
function styleAttributes(design, style, theme, mode) {
  const classes = [],
    variables = {}
  if (theme) classes.push(design.scope + '-t-' + theme)
  for (const item of style?.items ?? []) {
    const rule = design.rules[item.index]
    classes.push(design.scope + '-' + rule.atom)
    if (rule.dynamic) variables['--' + design.scope + '-' + rule.atom] = item.css
  }
  return { className: classes.join(' '), style: variables, ...(mode ? { 'data-frame-mode': mode } : {}) }
}

// A stable serialization of checked code. Source ranges and accelerator
// bytes are incidental. Checked data and all style declarations still count.
function canonicalProgram(ir, skip = new Set()) {
  const locations = new Set([
    'at',
    'end',
    'valueAt',
    'methodAt',
    'insert',
    'hasParens',
    'trailing',
    'wasm',
    'project'
  ])
  return JSON.stringify(ir, (k, v) => {
    if (locations.has(k) || skip.has(k)) return undefined
    if (v && typeof v === 'object' && !Array.isArray(v))
      return Object.fromEntries(
        Object.keys(v)
          .sort()
          .map((key) => [key, v[key]])
      )
    return v
  })
}
function semanticProgram(ir) {
  return canonicalProgram(ir)
}
function sameBehavior(a, b) {
  const skip = new Set(['themes', 'design', 'appearance', 'part', 'skin', 'mode', 'rules', 'version'])
  function code(ir) {
    const functions = ir.functions.filter((f) => !f.result.startsWith('Style<'))
    return canonicalProgram({ ...ir, functions }, skip)
  }
  return code(a) === code(b)
}
// For linked projects, leaf captions can change while controls, callbacks,
// effects and keys keep their identity. Walk every non-display call including
// transitive helpers before deciding that a changed function is display-only.
function displayArgument(node, name) {
  return node.k === 'widget' && !node.component && ['text', 'label', 'placeholder'].includes(name)
}
function canUpdateDisplay(a, b) {
  if (!a.project || !b.project || a.entry !== b.entry) return false
  function executable(ir) {
    const defs = new Map(ir.functions.map((f) => [f.name, f]))
    const required = new Set()
    function inspect(x) {
      if (!x || typeof x !== 'object') return x
      if (Array.isArray(x)) return x.map(inspect)
      if ((x.k === 'function' || x.target === 'fn') && defs.has(x.name) && !required.has(x.name)) {
        required.add(x.name)
        inspect(defs.get(x.name))
      }
      const out = {}
      for (const [k, v] of Object.entries(x)) {
        if (['project', 'design', 'themes', 'appearance', 'wasm', 'rules'].includes(k)) continue
        if (k === 'args' && x.k === 'widget')
          out[k] = v.filter((p) => !displayArgument(x, p.name)).map(inspect)
        else out[k] = inspect(v)
      }
      return out
    }
    const { functions, ...rest } = ir
    const body = inspect(rest)
    body.functions = functions.filter((f) => required.has(f.name))
    return canonicalProgram(body)
  }
  return executable(a) === executable(b)
}
function emitCSS(ir) {
  return frameLayout + (ir.design?.css ?? '')
}

// Web defaults live below authored styles. A host can place its own layers
// after frame or use ordinary unlayered classes without fighting inline flex.
const frameLayout = `@layer frameBase, frame;
@layer frameBase {
  .frame-component,.frame-column,.frame-row{display:flex;flex-direction:column;gap:12px;min-width:0}
  .frame-component{gap:14px}
  .frame-column,.frame-row{flex-wrap:wrap}
  .frame-row{flex-direction:row;align-items:center;justify-content:space-between}
  .frame-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}
  .frame-textfield{min-width:0}
  .frame-plot{display:block;max-width:100%;width:100%;height:auto;object-fit:cover}
  .frame-component [data-frame-node]{box-sizing:border-box}
  .frame-component :where(button,input,textarea):focus-visible{outline:2px solid var(--frame-colors-focus,currentColor);outline-offset:3px}
}
@layer frame {
  .frame-palette-tabs{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,76px),1fr));gap:4px;padding:4px;background:#11151d;border:1px solid #363d49;border-radius:13px;min-width:0}
  .frame-palette-tabs button{min-width:0;display:flex;align-items:center;justify-content:center;gap:7px;cursor:pointer;font:inherit;font-size:14px;font-weight:550;min-height:42px;white-space:normal;border:1px solid transparent;background:transparent;color:#ced4df;border-radius:9px;padding:7px;overflow-wrap:anywhere}
  .frame-palette-tabs button[aria-checked=true]{color:var(--frame-swatch);border-color:var(--frame-swatch);background:color-mix(in srgb,var(--frame-swatch) 11%,#11151d)}
  .frame-palette-tabs button:hover{background-color:#292e39}
  .frame-palette-tabs span{width:9px;height:9px;background:var(--frame-swatch);border-radius:50%;flex:none}
  .frame-palette-tabs button:focus-visible{outline:2px solid #fff;outline-offset:-4px}
  @media(forced-colors:active){.frame-palette-tabs button[aria-checked=true]{border-color:Highlight;border-width:3px}}
}`



// This list is shared by the declaration emitter, preview and HTML exporter.
// Follow component calls in every arm, including content passed through slots.
function hostRequirements(ir, onNode) {
  const components = new Map(ir.components.map((c) => [c.name, c]))
  const seen = new Set(),
    registry = new Map()
  function visit(nodes) {
    for (const v of nodes ?? []) {
      onNode?.(v)
      if (v.component) follow(v.name)
      visit(v.children)
      visit(v.yes)
      visit(v.no)
      for (const arm of v.arms ?? []) visit(arm.body)
      for (const slot of v.slots ?? []) visit(slot.children)
    }
  }
  function follow(name) {
    if (seen.has(name)) return
    seen.add(name)
    const component = components.get(name)
    if (component?.react) registry.set(component.hostName, component)
    else visit(component?.views)
  }
  follow(ir.entry)
  return [...registry.values()]
}
const paletteProps = {
  label: 'String',
  value: 'String',
  options: 'List<String>',
  onChange: 'Action<String>'
}
function hasDefaultHost(c) {
  return (
    c.hostName === 'PaletteTabs' &&
    c.params.length === 4 &&
    c.params.every((p) => Object.hasOwn(paletteProps, p.name) && paletteProps[p.name] === p.type)
  )
}
function checkHosts(ir, components, standalone = false) {
  for (const c of hostRequirements(ir)) {
    const name = c.hostName
    const supplied = components != null && Object.hasOwn(components, name)
    const impl = supplied && components[name]
    if (!supplied && hasDefaultHost(c)) continue
    if (
      typeof impl === 'function' ||
      (impl &&
        typeof impl === 'object' &&
        ['react.memo', 'react.forward_ref', 'react.lazy'].some(
          (tag) => impl.$$typeof === Symbol.for(tag)
        ))
    )
      continue
    throw new FrameError(
      standalone ? 'E1008' : 'R1001',
      'React component ' + name + ' needs a host implementation',
      c.at,
      'Build with --target react and supply configure({ components: { ' +
        name +
        ' } }) in your React app.'
    )
  }
}

// A slot is an opaque view value. Frame fragments carry their caller's
// lexical owner. React children may include opaque or cyclic objects.
const fragmentMark = Symbol('Frame view')
// A mounted layout may still hold its old input during a stylesheet swap.
// Resolve indices against the rule table that produced this content.
function frameFragment(nodes, owner, design = null) {
  return Object.freeze({ [fragmentMark]: true, nodes, owner, design })
}
function hostFragment(value) {
  return value?.[fragmentMark] ? value : Object.freeze({ [fragmentMark]: true, value })
}
function isFragment(value) {
  return value?.[fragmentMark] === true
}

function checkReactEntry(ir) {
  const app = ir.components.find((c) => c.name === ir.entry)
  const p = app?.params.find((x) => x.name === 'key' || x.name === 'ref')
  if (p)
    throw new FrameError(
      'E1009',
      'React reserves ' + p.name + ' on the entry component',
      p.at,
      'Rename this input before generating a React module.'
    )
}

// Both sides check the entire named argument object. Rebuild it in declaration
// order so the handler never receives extra properties supplied by a caller.
function actionArguments(decl, raw, check) {
  if (
    !raw ||
    typeof raw !== 'object' ||
    Array.isArray(raw) ||
    Object.keys(raw).length !== decl.params.length ||
    decl.params.some((p) => !Object.hasOwn(raw, p.name))
  )
    throw new TypeError('Invalid action input')
  return Object.freeze(Object.fromEntries(decl.params.map((p) => [p.name, check(p.type, raw[p.name])])))
}

// Keep a confirmed value and the outstanding writes for each touched field.
// A success retires older writes on that field. A rejection removes only its
// own contribution. Ordinary local edits always supersede earlier requests.
function createMutationManager(options, { snapshot, publish, invalidate, check }) {
  let serial = 0,
    closed = false,
    layers = new Map()
  const live = new Map(),
    latest = new Map()
  const labels = {
    optimistic: 'Optimistic',
    pending: 'Sent',
    confirmed: 'Confirmed',
    rolledBack: 'Rolled back',
    rejected: 'Rejected',
    ignored: 'Ignored'
  }
  function notify(event) {
    try {
      options.onMutation?.(event)
    } catch (error) {
      options.onError?.(error)
    }
  }
  function transition(job, kind, patch, error = null) {
    const { id, action, decl, fields } = job
    const start = kind === 'start',
      success = kind === 'success'
    const before = snapshot()
    const next = new Map(layers),
      changes = {}
    let owns = !fields.size
    for (const key of fields) {
      const prior = layers.get(key)
      const pending = new Map(prior?.pending)
      let base = prior ? prior.base : before.state[key]
      if (start) {
        // A final-only field reserves its place without hiding older values.
        pending.set(id, Object.hasOwn(patch, key) ? patch[key] : undefined)
      } else {
        if (!pending.has(id)) continue
        owns = true
        if (success) {
          base = Object.hasOwn(patch, key) ? patch[key] : pending.get(id)
          for (const earlier of pending.keys()) if (earlier <= id) pending.delete(earlier)
        } else pending.delete(id)
      }
      if (pending.size) next.set(key, { base, pending })
      else next.delete(key)
      let visible = base
      for (const value of pending.values()) if (value !== undefined) visible = value
      changes[key] = visible
    }
    const newest = start || latest.get(action) === id
    const pending = start || [...live.values()].some((x) => x !== job && x.action === action)
    const ignored = !start && (!owns || (!fields.size && !newest))
    const status = Object.freeze({
      pending,
      error: newest && !ignored ? error : before.status[action].error
    })
    const phase = start
      ? job.optimistic
        ? 'optimistic'
        : 'pending'
      : ignored
        ? 'ignored'
        : success
          ? 'confirmed'
          : job.optimistic
            ? 'rolledBack'
            : 'rejected'
    const event = Object.freeze({
      id,
      action,
      name: decl.name,
      phase,
      pending,
      ...(start ? {} : { ok: success }),
      ...(error ? { error } : {}),
      ...(success ? { invalidates: Object.freeze([...(decl.invalidates ?? [])]) } : {})
    })
    // Install bookkeeping only after the whole replacement view validates,
    // before the first listener can dispatch another action.
    publish(
      changes,
      status,
      {
        kind: 'mutation',
        at: job.at,
        name: action + ' #' + id + ' · ' + labels[phase],
        mutation: event
      },
      () => {
        layers = next
        if (start) {
          live.set(id, job)
          latest.set(action, id)
        } else live.delete(id)
      }
    )
    notify(event)
  }
  async function dispatch({ action, decl, input, at, optimistic, confirmed, resolve }) {
    if (closed) return false
    const controller = new AbortController()
    const id = options.nextMutationId?.() ?? ++serial
    const job = {
      action,
      decl,
      id,
      at,
      controller,
      optimistic: !!optimistic,
      fields: new Set([...Object.keys(optimistic ?? {}), ...confirmed])
    }
    const signal = controller.signal
    const args = actionArguments(decl, input, check)
    transition(job, 'start', optimistic ?? {})
    if (closed) return false
    let error = 'Action failed',
      patch,
      cancel
    try {
      if (
        !Object.hasOwn(options.actions ?? {}, decl.name) ||
        typeof options.actions[decl.name] !== 'function'
      ) {
        error = 'No handler for ' + decl.name
      } else {
        const cancelled = new Promise((done) => {
          cancel = () => done(null)
          signal.addEventListener('abort', cancel, { once: true })
        })
        const reply = await Promise.race([
          cancelled,
          options.actions[decl.name](args, { signal, id, name: decl.name, action })
        ])
        if (closed) return false
        if (reply?.ok === true) patch = resolve(check(decl.result, reply.value))
        else if (reply?.ok === false && typeof reply.error === 'string' && reply.error.trim())
          error = reply.error.slice(0, 256)
      }
    } catch {
      // Transport exceptions may contain private details. Only explicit
      // public rejection messages are visible in UI and history.
    } finally {
      if (cancel) signal.removeEventListener('abort', cancel)
    }
    if (closed) return false
    if (patch) {
      try {
        transition(job, 'success', patch)
      } catch (err) {
        if (!live.has(id)) throw err
        transition(job, 'failure', {}, 'Could not apply the result')
        return false
      }
      for (const name of decl.invalidates ?? []) if (!closed) invalidate(name)
      return true
    }
    transition(job, 'failure', {}, error)
    return false
  }
  return {
    dispatch,
    supersede(keys) {
      for (const key of keys) layers.delete(key)
    },
    // Hot reload adopts only values that survive cancelling pending work.
    confirmed(state) {
      if (!layers.size) return state
      return Object.freeze({
        ...state,
        ...Object.fromEntries([...layers].map(([name, v]) => [name, v.base]))
      })
    },
    dispose() {
      closed = true
      for (const job of live.values()) job.controller.abort()
      live.clear()
      layers.clear()
    }
  }
}








const freeze = Object.freeze
function equal(a, b) {
  if (a === b) return true
  // Never walk React internals. Two independently produced Frame fragments
  // may close over different bindings even if their visible text is equal.
  if (isFragment(a) || isFragment(b))
    return isFragment(a) && isFragment(b) && !a.nodes && !b.nodes && Object.is(a.value, b.value)
  if (
    !a ||
    !b ||
    typeof a !== 'object' ||
    typeof b !== 'object' ||
    Array.isArray(a) !== Array.isArray(b) ||
    (a.kind === 'Paths' && Array.isArray(a.lines)) ||
    (b.kind === 'Paths' && Array.isArray(b.lines))
  )
    return false
  const keys = Object.keys(a)
  return (
    keys.length === Object.keys(b).length && keys.every((k) => Object.hasOwn(b, k) && equal(a[k], b[k]))
  )
}
function read(object, path) {
  for (const key of path)
    object = key?.[rowKey] ? object.find((x) => x[key.field] === key.key) : object[key]
  return object
}
// A row address follows its stable key, including when a stale control
// fires after the list has moved. An absent key can never edit its successor.
const rowKey = Symbol('row')
function setPath(obj, [k, ...tail], v) {
  if (k?.[rowKey]) {
    const i = obj.findIndex((x) => x[k.field] === k.key)
    if (i < 0) throw Error('This item is no longer in the list')
    const items = obj.slice()
    items[i] = setPath(obj[i], tail, v)
    return freeze(items)
  }
  return freeze({ ...obj, [k]: tail.length ? setPath(obj[k], tail, v) : v })
}
function pathName(path) {
  let name = ''
  for (const k of path) name += k?.[rowKey] ? '[' + JSON.stringify(k.key) + ']' : (name ? '.' : '') + k
  return name
}
function binary(op, a, b) {
  switch (op) {
    case '+':
      return typeof a === 'number' ? (a + b) | 0 : a + b
    case '-':
      return (a - b) | 0
    case '*':
      return Math.imul(a, b)
    case '/':
      if (!b) throw Error('Division by zero')
      return (a / b) | 0
    case '%':
      if (!b) throw Error('Division by zero')
      return a % b | 0
    case '<':
      return a < b
    case '<=':
      return a <= b
    case '>':
      return a > b
    case '>=':
      return a >= b
    case '==':
      return equal(a, b)
    case '!=':
      return !equal(a, b)
    case '..':
      if (a > b) throw Error('Range must ascend')
      return freeze([a, b])
  }
}
function listValue(xs) {
  if (xs.length > 2048) throw Error('List exceeds 2048 items')
  return freeze(xs)
}
function selectArm(node, value, env) {
  const arm = node.arms.find((a) => a.name === value.tag)
  const block = { ...env }
  arm.names.forEach((n, i) => {
    block[n] = value.values[i]
  })
  return { arm, block }
}
const lib = {
  filter: (xs, keep) => listValue(xs.filter((x) => keep(x))),
  map: (xs, transform) => listValue(xs.map((x) => transform(x))),
  reduce: (xs, initial, combine) => xs.reduce((acc, x) => combine(acc, x), initial),
  sortBy: (xs, key) => {
    const indexed = xs.map((value) => ({ value, k: key(value) }))
    indexed.sort((a, b) => (a.k < b.k ? -1 : a.k > b.k ? 1 : 0))
    return listValue(indexed.map((x) => x.value))
  },
  contains: (text, part) => text.includes(part),
  trim: (text) => text.trim(),
  lower: (text) => {
    const s = text.toLowerCase()
    if (s.length > 65536) throw Error('Text exceeds 65536 characters')
    return s
  },
  reverse: (xs) => freeze([...xs].reverse()),
  rotate: (xs) => (xs.length ? freeze([...xs.slice(1), xs[0]]) : xs),
  append: (xs, x) => listValue([...xs, x]),
  count: (xs) => xs.length,
  remove: (xs, x) => freeze(xs.filter((v) => !equal(v, x))),
  min: Math.min,
  max: Math.max,
  clamp: (x, lo, hi) => Math.min(hi, Math.max(lo, x)),
  trace
}
const scalarModules = new WeakMap()
function loadScalarModule(ir) {
  if (!ir.wasm) return null
  if (!scalarModules.has(ir)) {
    try {
      const bytes = Uint8Array.from(atob(ir.wasm.base64), (c) => c.charCodeAt(0))
      const module = new WebAssembly.Module(bytes)
      scalarModules.set(ir, new WebAssembly.Instance(module).exports)
    } catch {
      scalarModules.set(ir, null)
    }
  }
  return scalarModules.get(ir)
}
function engine(ir, extensions, useWasm) {
  const kernels = useWasm ? loadScalarModule(ir) : null
  const pure = { ...lib, ...extensions }
  const fns = new Map(ir.functions.map((f) => [f.name, f]))
  let fuel = 0
  function apply(f, args) {
    if (kernels && Object.hasOwn(kernels, f.name)) return kernels[f.name](...args)
    return evaluate(f.value, Object.fromEntries(f.params.map((p, i) => [p.name, args[i]])))
  }
  function evaluate(e, env, onRead) {
    if (--fuel < 0) throw Error('Work limit reached during this update')
    const run = (x) => evaluate(x, env, onRead)
    switch (e.k) {
      case 'function': {
        const f = fns.get(e.name)
        return (...args) => apply(f, args)
      }
      case 'lambda': {
        // Capture immutable roots once, tracking exact field reads even
        // when this closure escapes or the input collection is empty.
        const captured = {}
        for (const path of e.captures) {
          captured[path[0]] = env[path[0]]
          onRead?.(path, read(env, path))
        }
        return (...args) => {
          const local = { ...captured }
          e.params.forEach((p, i) => {
            local[p.name] = args[i]
          })
          return evaluate(e.body, local)
        }
      }
      case 'project':
        return run(e.base)[e.field]
      case 'invoke':
        return run(e.callee)(...e.args.map((a) => run(a.value)))
      case 'styleAtom':
        return styleAtom(e, run, ir.design)
      case 'compoundCSS': {
        const xs = e.vals.map((v) => v.css ?? styleScalar(v.type, run(v.expr)))
        return e.stroke ? xs[0] + ' solid ' + xs[1] : 'blur(' + xs[0] + ')'
      }
      case 'style':
        return Object.freeze({ kind: 'Style', items: Object.freeze(e.rules.map(run)) })
      case 'styleList':
        return mergeStyles(e.items.map(run))
      case 'request':
        return freeze(Object.fromEntries(e.args.map((a) => [a.name, run(a.value)])))
      case 'list':
        return listValue(e.items.map(run))
      case 'match': {
        const { arm, block } = selectArm(e, run(e.value), env)
        return evaluate(
          arm.body,
          block,
          onRead &&
            ((path, value) => {
              if (!arm.names.includes(path[0])) onRead(path, value)
            })
        )
      }
      case 'literal':
        return e.value
      case 'ref': {
        const v = read(env, e.path)
        onRead?.(e.path, v)
        return v
      }
      case 'format': {
        const s = e.parts
          .map((x) => (typeof x === 'string' ? x : String(run(x)) + (x.type === 'Length' ? 'px' : '')))
          .join('')
        if (s.length > 65536) throw Error('Text exceeds 65536 characters')
        return s
      }
      case 'bind': {
        let path = e.ref.path
        if (e.row) {
          const [item, ...tail] = path
          const field = e.row.field
          const step = freeze({ [rowKey]: true, field, key: env[item][field] })
          path = [...e.row.source, step, ...tail]
        }
        return { path: freeze(path), value: run(e.ref) }
      }
      case 'unary':
        return e.op === '!' ? !run(e.a) : -run(e.a) | 0
      case 'binary': {
        const a = run(e.a)
        if (e.op === '&&') return a && run(e.b)
        if (e.op === '||') return a || run(e.b)
        const result = binary(e.op, a, run(e.b))
        if (typeof result === 'string' && result.length > 65536)
          throw Error('Text exceeds 65536 characters')
        return result
      }
      case 'call': {
        const args = e.args.map((a) => run(a.value))
        if (e.target === 'variant') return freeze({ tag: e.name, values: freeze(args) })
        if (e.target === 'builtin') {
          if (e.name === 'trace') fuel -= Math.max(0, args[0]) * 150
          return pure[e.name](...args)
        }
        if (e.target === 'fn') return apply(fns.get(e.name), args)
        return freeze(Object.fromEntries(e.args.map((a, i) => [a.name, args[i]])))
      }
    }
  }
  function run(e, env, onRead) {
    try {
      return evaluate(e, env, onRead)
    } catch (err) {
      throw new FrameError('R0001', err.message, e.at)
    }
  }
  return {
    run,
    exports: kernels ? Object.keys(kernels) : [],
    reset: () => {
      fuel = 200000
    }
  }
}

function normalize(program, t, v, prior) {
  // Prior values of this same field have already passed this validation.
  if (prior !== undefined && v === prior) return prior
  if ((t === 'Int' || t === 'Length') && Number.isInteger(v) && v === (v | 0)) return v
  if (t === 'Bool' && typeof v === 'boolean') return v
  if ((t === 'Action' || t.startsWith('Action<')) && typeof v === 'function') return v
  if (t === 'String' && typeof v === 'string' && v.length <= 65536) return v
  if (t === 'Color' && typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v)) return v.toLowerCase()
  if (t === 'Paths' && v?.kind === 'Paths' && Array.isArray(v.lines)) return v
  const base = t.split('<')[0],
    arg = t.slice(base.length + 1, -1)
  if (base === 'Binding' && typeof v?.write === 'function')
    return freeze({ value: normalize(program, arg, v.value), write: v.write, current: v.current })
  if (base === 'List' && Array.isArray(v) && v.length <= 2048)
    return listValue(Array.from(v, (x, i) => normalize(program, arg, x, prior?.[i])))
  const sum = program.unions?.find((u) => u.name === base)
  if (sum && v && Array.isArray(v.values)) {
    const variant = sum.variants.find((a) => a.name === v.tag)
    if (variant && variant.types.length === v.values.length) {
      const values = variant.types.map((type, i) => {
        const actual = sum.param
          ? type.replace(/[a-zA-Z_]\w*/g, (k) => (k === sum.param ? arg : k))
          : type
        return normalize(program, actual, v.values[i])
      })
      return freeze({ tag: v.tag, values: freeze(values) })
    }
  }
  const def = program.records.find((d) => d.name === t)
  if (
    def &&
    v &&
    typeof v === 'object' &&
    !Array.isArray(v) &&
    Object.keys(v).length === def.params.length &&
    def.params.every((f) => Object.hasOwn(v, f.name))
  )
    return freeze(
      Object.fromEntries(
        def.params.map((f) => [f.name, normalize(program, f.type, v[f.name], prior?.[f.name])])
      )
    )
  throw TypeError('Expected a ' + t + ' value')
}
const initialStatus = freeze({ pending: false, error: null })

// One instance per mounted component. Snapshots remain stable until the next commit.
function mount(ir, options = {}) {
  if (![1, 2, 3, 4, 5, 6, 7, 8, 9].includes(ir.version)) throw Error('Unsupported Frame IR version')
  let c = ir.components.find((x) => x.name === (options.name || ir.entry))
  if (!c) throw Error('No component with that name')
  if (c.react) throw new FrameError('R1002', 'A React control must be rendered by the host', c.at)
  let { run, reset, exports: wasm } = engine(ir, options.builtins, options.wasm !== false)
  let props,
    state = freeze({}),
    status = freeze({}),
    snapshot,
    cache = new Map(),
    disposed = false
  const listeners = new Set(),
    writes = new Set(),
    signals = new Set()
  const forward = new Map()
  const slotOwner = freeze({ bind, dispatch })
  function eventRef(name, type) {
    if (!forward.has(name))
      forward.set(
        name,
        type === 'Action' ? () => dispatch(name) : (...payload) => dispatch(name, ...payload)
      )
    return forward.get(name)
  }
  let fields = c.fields.filter((x) => x.k === 'state')
  const bound = new Set(c.params.filter((p) => p.type.startsWith('Binding<')).map((p) => p.name))
  function values(input, latest = false) {
    if (!bound.size) return input
    const data = { ...input }
    for (const name of bound)
      data[name] = latest && input[name].current ? input[name].current() : input[name].value
    return data
  }
  function resolveProps(input) {
    const result = {}
    for (const p of c.params) {
      const v = Object.hasOwn(input, p.name) ? input[p.name] : p.init ? run(p.init, {}) : undefined
      if (p.type === 'View?' && v === undefined) {
        result[p.name] = null
        continue
      }
      if (v === undefined && !(p.type === 'View' && Object.hasOwn(input, p.name)))
        throw new FrameError(
          'R0002',
          'Missing input ' + p.name,
          p.at,
          'Supply props or give the parameter a default.'
        )
      result[p.name] =
        p.type === 'View' || p.type === 'View?' ? hostFragment(v) : normalize(ir, p.type, v)
    }
    for (const p of c.modelInputs || []) result[p.name] = run(p.value, values(result))
    return freeze(result)
  }
  reset()
  props = resolveProps(options.props || {})
  for (const a of c.actions) {
    // Checkpoints hold the visible values and public errors, never a live request.
    const failure = options.restoreResources && options.previous?.failures?.[a.name]
    status = setPath(
      status,
      [a.name],
      typeof failure === 'string' ? freeze({ pending: false, error: failure }) : initialStatus
    )
  }
  const defaults = {}
  for (const f of fields) {
    const prev = options.previous
    let v,
      used = false
    if (options.hot) defaults[f.name] = run(f.value, values(props))
    const pristine = options.hot && prev?.defaults && equal(prev.state[f.name], prev.defaults[f.name])
    if (
      !pristine &&
      prev?.name === c.name &&
      Object.hasOwn(prev.state, f.name) &&
      prev.types[f.name] === f.type
    ) {
      try {
        v = normalize(ir, f.type, prev.state[f.name])
        used = true
      } catch {
        /* shape changed */
      }
    }
    if (!used) v = options.hot ? defaults[f.name] : run(f.value, values(props))
    state = setPath(state, [f.name], v)
  }
  const types = freeze(Object.fromEntries(fields.map((f) => [f.name, f.type])))
  function updateResource(decl, value, details = {}) {
    if (disposed) return false
    const before = snapshot.resources[decl.name]?.value
    const after = details.revalidate ? before : (value ?? freeze({ tag: 'Loading', values: freeze([]) }))
    commit(
      state,
      status,
      props,
      {
        kind: 'resource',
        name:
          decl.name +
          ' · ' +
          (details.invalidation
            ? 'Invalidate'
            : details.revalidate
              ? 'Refresh'
              : (value?.tag ?? 'Retry')),
        at: c.fields.find((x) => x.name === decl.name).at,
        detail: { name: decl.name, before, after }
      },
      { name: decl.name, value, ...details }
    )
    return true
  }
  const manager = createResourceManager(
    options,
    equal,
    (type, value) => normalize(ir, type, value),
    updateResource
  )
  const mutations = ir.sources?.some((s) => s.mutation)
    ? createMutationManager(options, {
        snapshot: () => snapshot,
        check: (t, v) => normalize(ir, t, v),
        invalidate: (name) => manager.invalidate(name),
        publish(changes, next, event, install) {
          const stateAfter = Object.keys(changes).length ? freeze({ ...state, ...changes }) : state
          commit(
            stateAfter,
            setPath(status, [event.mutation.action], next),
            props,
            event,
            undefined,
            install
          )
        }
      })
    : null
  function retry(name) {
    const field = c.fields.find((x) => x.k === 'resource' && x.name === name)
    if (!field) throw Error('Unknown resource ' + name)
    return updateResource(field)
  }
  function callback(e, env, component) {
    if (e.target === 'retry') return () => retry(e.path[0])
    if (e.target === 'event') {
      const args = e.args.map((x) => run(x.value, env))
      return () => dispatch(e.name, ...args)
    }
    return component ? eventRef(e.path[0], e.type) : e.path[0]
  }
  let rendered, repaintNodes, repaintProgram
  function render(nodes, env, prefix = '') {
    const list = []
    // In live mode an unrelated label inserted above a child should not
    // change its mounting site. Count siblings of the same kind separately.
    const sites = new Map()
    nodes.forEach((v, i) => {
      const kind = v.k === 'widget' ? v.name : v.k
      const ordinal = sites.get(kind) || 0
      sites.set(kind, ordinal + 1)
      const id = prefix + (options.hot ? kind + '#' + ordinal : i)
      if (++rendered > 4096) throw new FrameError('R0601', 'View exceeds 4096 nodes', v.at)
      if (v.k === 'for') {
        if (v.binding) {
          const all = new Set()
          for (const x of read(env, v.binding.source)) {
            const id = x[v.binding.field]
            if (all.has(id))
              throw new FrameError(
                'R0602',
                'Duplicate list key ' + JSON.stringify(id) + ' in writable source',
                v.key.at
              )
            all.add(id)
          }
        }
        const keys = new Set()
        for (const item of run(v.list, env)) {
          const block = { ...env, [v.item]: item }
          const key = JSON.stringify(run(v.key, block))
          if (keys.has(key))
            throw new FrameError(
              'R0602',
              'Duplicate list key ' + key,
              v.key.at,
              'Choose a unique, stable key for each item.'
            )
          keys.add(key)
          list.push(...render(v.children, block, id + 'f' + key.length + ':' + key + '/'))
        }
        return
      }
      if (v.k === 'match') {
        const { arm, block } = selectArm(v, run(v.value, env), env)
        list.push(...render(arm.body, block, id + 'm' + arm.name + '/'))
        return
      }
      if (v.k === 'if') {
        const test = run(v.test, env),
          ok = v.capture ? test !== null : test
        const block = ok && v.capture ? { ...env, [v.capture]: test } : env
        list.push(...render(ok ? v.yes : v.no, block, id + (ok ? 'y' : 'n')))
        return
      }
      if (v.k === 'slot') {
        const fragment = env[v.name]
        if (fragment)
          list.push({
            kind: 'Slot',
            id,
            site: v.at,
            key: null,
            slot: fragment,
            slotName: v.name,
            args: {},
            children: fragment.nodes ?? []
          })
        return
      }
      const previousNode = repaintNodes?.get(id)
      const args = Object.fromEntries(
        v.args.map(({ name, value }) => {
          if (
            previousNode &&
            !(updateCaptions && displayArgument(v, name)) &&
            Object.hasOwn(previousNode.args, name) &&
            !value.type?.includes('Style<')
          )
            return [name, previousNode.args[name]]
          if (value.type === 'Action' || value.type?.startsWith('Action<'))
            return [name, callback(value, env, v.component)]
          const data = run(value, env)
          if (value.k === 'bind' && v.component) {
            const write = (next, gesture, tail = []) => bind([...data.path, ...tail], next, gesture)
            const current = () => {
              const [root, ...tail] = data.path
              if (!bound.has(root)) return read(state, data.path)
              const parent = props[root]
              return read(parent.current ? parent.current() : parent.value, tail)
            }
            return [name, freeze({ value: data.value, write, current })]
          }
          return [name, data]
        })
      )
      // Evaluate content where it is written. Its bindings and events keep
      // targeting this instance even when several layouts forward the slot.
      for (const slot of v.slots ?? []) {
        const nodes = render(slot.children, env, id + '@' + slot.name + '/')
        args[slot.name] = frameFragment(freeze(nodes), slotOwner, (repaintProgram ?? ir).design)
      }
      const appearance = v.appearance ? mergeStyles(v.appearance.map((x) => run(x, env))) : null
      for (const item of appearance?.items ?? [])
        if (!item.when && ['gap', 'height'].includes(item.name) && typeof item.value === 'number')
          args[item.name] = item.value
      const key = v.key ? JSON.stringify(run(v.key, env)) : null
      list.push({
        kind: v.name,
        site: v.at,
        insert: v.insert,
        hasParens: v.hasParens,
        trailing: v.trailing,
        arguments:
          v.args.length +
          (v.appearance?.length ?? 0) +
          (v.part ? 1 : 0) +
          (v.skin ? 1 : 0) +
          (v.mode ? 1 : 0),
        appearance,
        part: v.part,
        skin: v.skin,
        mode: v.mode,
        id,
        key,
        args,
        component: v.component || false,
        ...(v.react ? { react: true, hostName: v.hostName } : {}),
        children: v.children ? render(v.children, env, id + '.') : []
      })
    })
    return list
  }
  function commit(newState = state, newStatus = status, newProps = props, event, change, install) {
    if (disposed) return
    reset()
    const env = { ...values(newProps), ...newState, ...newStatus },
      derived = {},
      metrics = {},
      nextCache = new Map(),
      planned = new Map(),
      resources = {}
    for (const d of c.fields) {
      if (d.k === 'state') continue
      let item = cache.get(d.name)
      if (!item || item.deps.some((dep) => !equal(dep.value, read(env, dep.path)))) {
        const deps = []
        const value = run(d.value, env, (path, value) => deps.push({ path, value }))
        item = { value, deps, runs: (item?.runs || 0) + 1 }
      }
      nextCache.set(d.name, item)
      let value = item.value
      if (d.k === 'resource') {
        const slot = manager.plan(d, item.value, change)
        planned.set(d.name, slot)
        resources[d.name] = slot.data
        value = slot.data.value
      }
      env[d.name] = derived[d.name] = value
      metrics[d.name] = { runs: item.runs, reads: [...new Set(item.deps.map((x) => x.path.join('.')))] }
    }
    rendered = 0
    const view = render(c.views, env)
    const before = snapshot
    if (mutations && state !== newState && !install)
      mutations.supersede(Object.keys(newState).filter((k) => !equal(state[k], newState[k])))
    install?.()
    state = newState
    status = newStatus
    props = newProps
    cache = nextCache
    snapshot = freeze({
      name: c.name,
      design: ir.design,
      wasm,
      ...(options.hot ? { defaults: freeze(defaults) } : {}),
      state,
      props,
      types,
      derived: freeze(derived),
      resources: freeze(resources),
      metrics,
      status,
      view,
      revision: (snapshot?.revision ?? -1) + 1
    })
    manager.install(planned)
    // Only record successful transactions. Mounting, derived work and prop
    // forwarding are consequences of an event and don't create more steps.
    if (event) options.onStateChange?.(event, before, snapshot, options.instancePath)
    if (before && before.status !== status) options.onStatusChange?.()
    listeners.forEach((fn) => fn())
  }
  // Stage the new appearance before notifying any observers. A rejected
  // expression cannot replace the current program or start an operation.
  let updateCaptions = false
  function prepareStyles(next, captions = false) {
    const nextComponent = next.components.find((x) => x.name === c.name)
    const nextEngine = engine(next, options.builtins, options.wasm !== false)
    const env = { ...values(props), ...state, ...status, ...snapshot.derived }
    const derived = { ...snapshot.derived },
      updated = new Map(cache)
    const prior = run
    let view
    function remember(nodes) {
      for (const v of nodes) {
        repaintNodes.set(v.id, v)
        if (v.slot) continue
        remember(v.children)
        for (const value of Object.values(v.args))
          if (isFragment(value) && value.nodes) remember(value.nodes)
      }
    }
    try {
      updateCaptions = captions
      repaintProgram = next
      repaintNodes = new Map()
      remember(snapshot.view)
      run = nextEngine.run
      nextEngine.reset()
      for (const d of nextComponent.fields) {
        if (d.k !== 'let' || !d.type.includes('Style<')) continue
        const deps = []
        const value = run(d.value, env, (path, value) => deps.push({ path, value }))
        env[d.name] = derived[d.name] = value
        updated.set(d.name, { value, deps, runs: (cache.get(d.name)?.runs ?? 0) + 1 })
      }
      rendered = 0
      view = render(nextComponent.views, env)
    } finally {
      run = prior
      updateCaptions = false
      repaintNodes = null
      repaintProgram = null
    }
    return () => {
      ir = next
      c = nextComponent
      fields = c.fields.filter((x) => x.k === 'state')
      run = nextEngine.run
      reset = nextEngine.reset
      cache = updated
      snapshot = freeze({
        ...snapshot,
        design: next.design,
        derived: freeze(derived),
        view,
        revision: snapshot.revision + 1
      })
      return () => listeners.forEach((fn) => fn())
    }
  }
  commit()
  if (!options.deferResources) manager.activate()
  function bind(path, v, gesture) {
    if (disposed) return
    if (typeof path === 'string') path = path.split('.')
    const root = path[0]

    for (const k of path)
      if (
        !k?.[rowKey] &&
        (typeof k !== 'string' ||
          !/^[A-Za-z_]\w*(?:\$\w+)?$/.test(k) ||
          ['constructor', 'prototype', '__proto__'].includes(k))
      )
        throw Error('Invalid field')
    if (bound.has(root)) return props[root].write(v, gesture, path.slice(1))
    if (!Object.hasOwn(types, root)) throw Error('Not a writable field')
    const next = setPath(state, path, v)
    const value = normalize(ir, types[root], next[root], state[root])
    if (!equal(state[root], value))
      commit(setPath(state, [root], value), status, props, {
        kind: 'bind',
        name: pathName(path),
        detail: path.some((k) => k?.[rowKey])
          ? { before: read(state, path), after: read(value, path.slice(1)) }
          : undefined,
        at: fields.find((f) => f.name === root).at,
        gesture
      })
  }
  function sendMutation(a, step, start, locals) {
    const decl = ir.sources.find((s) => s.mutation && s.name === step.value.name)
    const proposed = a.steps.find((s) => s.k === 'optimistic')
    const accepted = a.steps.find((s) => s.k === 'edit')
    reset()
    for (const s of a.steps) if (s.k === 'let') locals[s.name] = run(s.value, { ...start, ...locals })
    const capture = { ...start, ...locals }
    const input = Object.fromEntries(step.value.args.map((p) => [p.name, run(p.value, capture)]))
    function patch(block, env) {
      const result = {}
      for (const x of block?.changes ?? []) {
        const field = x.target.path[0]
        result[field] = normalize(ir, types[field], run(x.value, { ...env, ...result }))
      }
      return result
    }
    const optimistic = proposed ? patch(proposed, capture) : undefined
    return mutations.dispatch({
      action: a.name,
      at: step.at,
      decl,
      input,
      optimistic,
      confirmed: accepted?.changes.map((x) => x.target.path[0]) ?? [],
      resolve(reply) {
        reset()
        const env = { ...capture, ...optimistic }
        if (step.name) env[step.name] = reply
        return patch(accepted, env)
      }
    })
  }
  async function dispatch(name, ...args) {
    if (disposed) return false
    const a = c.actions.find((x) => x.name === name)
    if (!a) {
      const input = c.params.find(
        (p) => p.name === name && (p.type === 'Action' || p.type.startsWith('Action<'))
      )
      if (!input) throw Error('Unknown action ' + name)
      if (args.length !== (input.type === 'Action' ? 0 : 1))
        throw TypeError('Wrong argument count for ' + name)
      const payload = args.length ? [normalize(ir, input.type.slice(7, -1), args[0])] : []
      return (await props[name](...payload)) !== false
    }
    if ((a.params?.length || 0) !== args.length) throw TypeError('Wrong argument count for ' + name)
    if (a.single && writes.has(name)) return false
    const start = { ...values(props), ...state, ...snapshot.derived, ...status },
      locals = {}
    for (const [i, p] of (a.params || []).entries()) locals[p.name] = normalize(ir, p.type, args[i])
    const step = a.steps.find((s) => s.k === 'await' && s.value.target === 'mutation')
    if (step) {
      if (a.single && status[name].pending) return false
      return sendMutation(a, step, start, locals)
    }
    const asyncAction = a.steps.some((s) => s.k === 'await')
    const controller = asyncAction ? new AbortController() : null
    if (a.single) writes.add(name)
    try {
      if (asyncAction) {
        signals.add(controller)
        commit(state, setPath(status, [name], freeze({ pending: true, error: null })))
      }
      for (const s of a.steps) {
        if (disposed) return false
        reset()
        if (s.k === 'let') locals[s.name] = run(s.value, { ...start, ...locals })
        else if (s.k === 'edit') {
          let next = state
          for (const x of s.changes) {
            const path = x.target.path
            const env = { ...values(props, true), ...status, ...next, ...locals }
            const right = run(x.value, env)
            const v = x.op === '=' ? right : binary(x.op[0], read(env, path), right)
            if (x.target.origin === 'binding') bind(path, v)
            else next = setPath(next, path, v)
          }
          if (!equal(next, state)) commit(next, status, props, { kind: 'action', name, at: a.at })
        } else {
          const sent = run(s.value.args[0].value, { ...start, ...locals })
          if (!options.store?.write) throw Error('Supply a store with a write method')
          await options.store.write(sent, { signal: controller.signal, action: name })
        }
      }
      if (asyncAction) commit(state, setPath(status, [name], initialStatus))
      return !disposed
    } catch (err) {
      if (disposed) return false
      if (!asyncAction) throw err
      commit(
        state,
        setPath(status, [name], freeze({ pending: false, error: err.message || String(err) }))
      )
      return false
    } finally {
      writes.delete(name)
      signals.delete(controller)
    }
  }
  return {
    getSnapshot: () => snapshot,
    getConfirmedState: () => mutations?.confirmed(state) ?? state,
    prepareStyles,
    subscribe(fn) {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    dispatch,
    retry,
    activate: manager.activate,
    focus: manager.focus,
    bind,
    setProps(next) {
      reset()
      const input = resolveProps(next)
      if (!equal(input, props)) commit(state, status, input)
      options.onPropagate?.(options.instancePath, snapshot)
    },
    dispose() {
      disposed = true
      mutations?.dispose()
      manager.dispose()
      listeners.clear()
      for (const c of signals) c.abort()
      signals.clear()
    }
  }
}

// A normal controlled React component supplied by the demo host. It receives
// plain data and an event handler through the same contract as a user control.
function createPaletteTabs(React) {
  const { createElement: h, useRef } = React
  const colors = { Ocean: '#68d8ed', Ember: '#ffae72', Iris: '#ceabff' }
  return function PaletteTabs({ label, options, value, onChange }) {
    const buttons = useRef([])
    const selected = options.indexOf(value)
    function choose(index) {
      if (index !== selected) return onChange(options[index])
    }
    function navigate(event, index) {
      if (event.altKey || event.ctrlKey || event.metaKey) return
      const n = options.length
      const next = {
        ArrowLeft: (index + n - 1) % n,
        ArrowUp: (index + n - 1) % n,
        ArrowRight: (index + 1) % n,
        ArrowDown: (index + 1) % n,
        Home: 0,
        End: n - 1
      }
      if (!Object.hasOwn(next, event.key)) return
      event.preventDefault()
      const target = next[event.key]
      buttons.current[target]?.focus()
      choose(target)
    }
    return h(
      'div',
      { role: 'radiogroup', 'aria-label': label, className: 'frame-palette-tabs' },
      options.map((option, index) =>
        h(
          'button',
          {
            key: index,
            type: 'button',
            role: 'radio',
            'aria-checked': selected === index,
            ref: (node) => {
              buttons.current[index] = node
            },
            tabIndex: index === Math.max(0, selected) ? 0 : -1,
            onKeyDown: (e) => navigate(e, index),
            onClick: () => choose(index),
            style: { '--frame-swatch': Object.hasOwn(colors, option) ? colors[option] : '#91efcf' }
          },
          h('span', { 'aria-hidden': true }),
          option
        )
      )
    )
  }
}








// React and storage are provided by the application. No global DOM or disk access on import.
function createReactHost(React, ir, defaults = {}) {
  const { createElement: h, useState, useEffect, useLayoutEffect, useSyncExternalStore, useRef } = React
  const PaletteTabs = createPaletteTabs(React)
  const layout = typeof window === 'undefined' ? useEffect : useLayoutEffect
  const inks = ['#67e8cb', '#6aabff', '#ae9aff', '#ff8878', '#ffc662']
  const names = ['Mint', 'Sky', 'Iris', 'Coral', 'Amber']
  function Drawing({ paths, ink, paper, onPaint, attrs }) {
    const canvas = useRef(null)
    layout(() => {
      paint(canvas.current, paths, ink, paper)
      onPaint?.()
    }, [paths, ink, paper, onPaint])
    return h('canvas', {
      ...attrs,
      ref: canvas,
      width: 1440,
      height: 630,

      role: 'img',
      'aria-label': paths.count + ' trails in ' + ink
    })
  }
  function TextInput({ p, bind, submit, attrs }) {
    const [draft, setDraft] = useState(null)
    const session = useRef(null)
    const field = useRef(null)
    const shown = p.commitOnBlur && draft !== null ? draft : p.value.value
    // Wrap editable labels on narrow screens without changing their single-line
    // data or Enter behavior. Limit oversized inputs to a scrollable area.
    layout(() => {
      const el = field.current
      if (!el || !p.commitOnBlur || globalThis.CSS?.supports?.('field-sizing', 'content')) return
      let previousWidth
      const measure = () => {
        if (el.clientWidth === previousWidth) return
        previousWidth = el.clientWidth
        el.style.height = 'auto'
        el.style.height = el.scrollHeight + 2 + 'px'
      }
      measure()
      if (typeof ResizeObserver === 'undefined') return
      const observer = new ResizeObserver(measure)
      observer.observe(el)
      return () => observer.disconnect()
    }, [shown, p.commitOnBlur])
    const start = () => (session.current ??= Symbol())
    function finish(value) {
      if (p.commitOnBlur && draft !== null && (!p.required || value.trim())) bind(value, start())
      setDraft(null)
      session.current = null
    }
    return h(p.commitOnBlur ? 'textarea' : 'input', {
      ref: field,
      ...(p.commitOnBlur ? { rows: 1, 'aria-multiline': false } : { type: 'text' }),
      ...attrs,
      'data-commit': p.commitOnBlur ? 'blur' : 'input',
      'aria-label': p.label,
      placeholder: p.placeholder ?? p.label,
      value: shown,
      autoComplete: 'off',
      maxLength: 65536,
      required: p.required ?? false,
      onChange: (e) => {
        if (p.commitOnBlur) setDraft(e.currentTarget.value.replace(/[\r\n]+/g, ' '))
        else bind(e.currentTarget.value, start())
      },
      onBlur: (e) => finish(e.currentTarget.value),
      onKeyDown: (e) => {
        if (e.nativeEvent.isComposing) return
        if (e.key === 'Escape' && p.commitOnBlur) {
          e.preventDefault()
          setDraft(null)
        }
        if (e.key === 'Enter') {
          e.preventDefault()
          const value = e.currentTarget.value
          finish(value)
          if (p.onSubmit && p.submitEnabled !== false && (!p.required || value.trim())) submit()
        }
      }
    })
  }
  function Owner({ name, inputs, config, host, path = ir.entry }) {
    const [instance] = useState(
      () =>
        config.staged?.get(path) ??
        mount(config.program?.current ?? ir, {
          ...config,
          name,
          props: inputs,
          ...(config.adoption && {
            previous: config.adoption.saved.get(path),
            restoreResources: config.adoption.replay
          }),
          instancePath: path,
          deferResources: true
        })
    )
    const mounted = useRef(false)
    layout(() => {
      if (!config.active) return
      config.staged.delete(path)
      config.active.set(path, instance)
      return () => {
        if (config.active.get(path) === instance) config.active.delete(path)
      }
    }, [instance, config, path])
    layout(() => {
      instance.setProps(inputs)
      instance.activate()
    }, [inputs, instance])
    useEffect(() => {
      mounted.current = true
      return () => {
        mounted.current = false
        // React may immediately reattach the same instance in development.
        queueMicrotask(() => {
          if (!mounted.current) instance.dispose()
        })
      }
    }, [instance])
    return h(Render, { instance, config, path, host })
  }
  function Render({ instance, config = defaults, path = ir.entry, host = {} }) {
    const gesture = useRef()
    const s = useSyncExternalStore(instance.subscribe, instance.getSnapshot, instance.getSnapshot)
    function report(e) {
      if (config.onError) config.onError(e)
      else console.error(e)
    }
    const root = path === ir.entry
    // Child layout effects run before this one. A later conditional mount
    // must start fresh, even if that path existed before hot reload.
    layout(() => {
      if (root && config.initialResources && (config.hot || config !== defaults))
        config.initialResources = undefined
      if (root && config.adoption) {
        config.adoption.saved.clear()
        config.adoption = null
      }
    }, [root, config])
    const design = s.design
    const theme =
      design && Object.hasOwn(design.themes, host.frameTheme) ? host.frameTheme : design?.primary
    const mode = ['light', 'dark', 'auto'].includes(host.frameMode) ? host.frameMode : undefined
    const registry = host.components ?? config.components
    if (root) checkHosts(config.program?.current ?? ir, registry)
    function content(slot, key, base) {
      return h(
        React.Fragment,
        { key },
        slot.nodes ? slot.nodes.map((v) => draw(v, slot.owner, base, slot.design)) : slot.value
      )
    }
    function draw(v, owner, base, design = s.design) {
      const p = v.args,
        key = viewKey(v)
      // An inert recorded child has already run. Draw its captured tree
      // without mounting the component or starting another provider request.
      if (v.recorded)
        return h(
          'div',
          { key, className: 'frame-component', 'data-frame': v.kind },
          v.children.map((child) => draw(child, owner, childPath(base, key), design))
        )
      if (v.slot) return content(v.slot, key, childPath(base, key))
      if (v.react) {
        const component =
          registry && Object.hasOwn(registry, v.hostName) ? registry[v.hostName] : PaletteTabs
        const inputs = { key }
        for (const [name, value] of Object.entries(p)) {
          inputs[name] = isFragment(value)
            ? content(value, name, childPath(childPath(base, key), name))
            : value
        }
        return h(component, inputs)
      }
      const part = v.part && Object.hasOwn(host.partProps ?? {}, v.part) ? host.partProps[v.part] : null
      const attrs = styleAttributes(design, v.appearance, v.skin ?? (v.mode ? theme : null), v.mode)
      attrs.className = ['frame-' + v.kind.toLowerCase(), attrs.className, part?.className]
        .filter(Boolean)
        .join(' ')
      attrs.style = { ...attrs.style, ...part?.style }
      attrs['data-frame-node'] = v.site
      attrs['data-frame-part'] = v.part
      attrs['data-frame-theme'] = v.skin ?? (v.mode ? theme : undefined)
      if (config.inspect) attrs['data-frame-select'] = config.inspect(v, path)
      if (!design && v.args.gap != null) attrs.style.gap = v.args.gap
      if (!design && v.args.height != null) attrs.style.height = v.args.height
      const bind = (value, group) => {
        try {
          owner.bind(
            p.value.path,
            value,
            group ?? (gesture.current?.key === key ? gesture.current.id : undefined)
          )
        } catch (e) {
          report(e)
        }
      }
      const fire = (event) => {
        try {
          Promise.resolve(typeof event === 'function' ? event() : owner.dispatch(event)).catch(report)
        } catch (error) {
          report(error)
        }
      }
      if (v.component)
        return h(Owner, {
          key,
          name: v.kind,
          inputs: p,
          config,
          host: { partProps: host.partProps, components: registry },
          path: childPath(base, key)
        })
      switch (v.kind) {
        case 'Grid':
        case 'Column':
        case 'Row':
          return h(
            'div',
            { key, ...attrs },
            v.children.map((child) => draw(child, owner, base, design))
          )
        case 'Spinner':
          return h(
            'span',
            { key, role: 'status', ...attrs },
            h('i', { 'aria-hidden': true }),
            p.label || 'Loading…'
          )
        case 'Title':
          return h('h2', { key, ...attrs }, p.text)
        case 'Text':
          return h('span', { key, ...attrs }, p.text)
        case 'ErrorText':
          return h('span', { key, role: 'alert', ...attrs }, p.text)
        case 'Button':
          return h(
            'button',
            {
              key,
              type: 'button',
              ...attrs,
              disabled: p.enabled === false,
              'data-quiet': p.quiet || undefined,
              onClick: () => fire(p.onPress)
            },
            p.label
          )
        case 'TextField':
          return h(TextInput, { key, p, bind, attrs, submit: () => fire(p.onSubmit) })
        case 'Slider':
          return h(
            'label',
            { key, ...attrs },
            h('span', {}, p.label),
            h('input', {
              type: 'range',
              onPointerDown: () => {
                gesture.current = { key, id: Symbol() }
              },
              onPointerUp: () => {
                gesture.current = null
              },
              onPointerCancel: () => {
                gesture.current = null
              },
              onBlur: () => {
                gesture.current = null
              },
              onKeyDown: () => {
                gesture.current = null
              },
              'aria-label': p.label,
              min: p.range[0],
              max: p.range[1],
              step: 1,
              value: p.value.value,
              onChange: (e) => bind(+e.target.value)
            }),
            h('output', {}, p.value.value)
          )
        case 'Toggle':
          return h(
            'label',
            { key, ...attrs },
            p.label,
            h('input', {
              type: 'checkbox',
              checked: p.value.value,
              onChange: (e) => bind(e.target.checked)
            })
          )
        case 'Palette':
          return h(
            'div',
            { key, ...attrs, role: 'group', 'aria-label': p.label },
            h('span', {}, p.label),
            ...inks.map((ink, i) =>
              h('button', {
                key: ink,
                'aria-label': names[i],
                title: names[i],
                type: 'button',
                style: {
                  backgroundColor: ink,
                  width: 24,
                  height: 24,
                  borderRadius: '50%',
                  outline: p.value.value === ink ? '2px solid currentColor' : undefined,
                  outlineOffset: 3
                },
                'aria-pressed': p.value.value === ink,
                onClick: () => bind(ink)
              })
            ),
            h('input', {
              type: 'color',
              'aria-label': 'Custom ' + p.label,
              value: p.value.value,
              onChange: (e) => bind(e.target.value)
            })
          )
        case 'Plot':
          return h(Drawing, {
            key,
            paths: p.paths,
            ink: p.ink,
            paper: p.paper,
            attrs,
            onPaint: config.onPaint
          })
      }
    }
    const classes = [
      'frame-component',
      root && design && design.scope + '-root',
      root && theme && design.scope + '-t-' + theme,
      host.className
    ].filter(Boolean)
    return h(
      'div',
      {
        className: classes.join(' '),
        'data-frame': s.name,
        'data-frame-mode': mode,
        'data-frame-theme': root ? theme : undefined,
        style: host.style
      },
      root && config.stylesheet !== false
        ? h('style', { 'data-frame-css': s.name }, frameLayout + (design?.css ?? ''))
        : null,
      s.view.map((v) => draw(v, instance, path))
    )
  }
  function App(props) {
    checkReactEntry(ir)
    const { className, style, partProps, frameTheme, frameMode } = props
    const [config] = useState(() => ({
      ...defaults,
      resourceCache: defaults.resourceCache ?? createResourceCache()
    }))
    return h(Owner, {
      name: ir.entry,
      inputs: props,
      config,
      host: { className, style, partProps, frameTheme, frameMode, components: props.components }
    })
  }
  // Keep private hydration props out of the user input namespace. A server
  // component can even supply a data field called key through this wrapper.
  function Boundary({ inputs, resources }) {
    const [config] = useState(() => ({
      ...defaults,
      initialResources: resources,
      resourceCache: defaults.resourceCache ?? createResourceCache()
    }))
    return h(Owner, { name: ir.entry, inputs, config, host: {} })
  }
  return { App, Render, Boundary }
}

function viewKey(v) {
  return v.kind + ':' + (v.key === null ? v.id : v.id + ':' + v.key)
}
function childPath(path, key) {
  return path + '/' + key.length + ':' + key
}

// Build the entire visible candidate before retiring the last working preview.
// A new React host adopts these instances on mount. Removed children leave the
// map on unmount, so reintroducing a key later starts fresh.
function createLivePreview(React, ir, options = {}, prior) {
  checkHosts(ir, options.components)
  // A React host can defer, omit, or reorder its JSX. Keep typed data
  // through the initial commit only. Never eagerly mount its children.
  const saved = new Map(prior?.checkpoint)
  if (prior?.active && !prior.checkpoint) {
    for (const [path, instance] of prior.active) {
      const { name, types, defaults } = instance.getSnapshot()
      const state = instance.getConfirmedState()
      saved.set(path, { name, types, state, defaults })
    }
  }
  const staged = new Map(),
    active = new Map()
  const config = {
    ...options,
    hot: true,
    adoption: prior ? { saved, replay: !!prior.checkpoint } : null,
    staged,
    active,
    program: { current: ir },
    resourceCache: options.resourceCache ?? createResourceCache()
  }
  function restyle(next) {
    if (!active.size) return false
    const captions = !sameBehavior(ir, next)
    if (captions && !canUpdateDisplay(ir, next)) return false
    const transaction = Array.from(active.values(), (m) => m.prepareStyles(next, captions))
    config.program.current = ir = next
    const notifications = transaction.map((install) => install())
    for (const send of notifications) send()
    return true
  }
  function stage(name, props, path) {
    if (active.size >= 512) throw Error('Live preview exceeds 512 components')
    const previous = saved.get(path)
    saved.delete(path)
    const m = mount(ir, {
      ...config,
      name,
      props,
      previous,
      instancePath: path,
      deferResources: true,
      restoreResources: !!prior?.checkpoint
    })
    active.set(path, m)
    if (path !== ir.entry) staged.set(path, m)
    function visit(nodes, base = path) {
      for (const v of nodes) {
        // The host decides whether its children actually mount. Eagerly
        // staging a hidden child here would start effects before mount.
        if (v.react) continue
        if (v.component) stage(v.kind, v.args, childPath(base, viewKey(v)))
        else visit(v.children, v.slot ? childPath(base, viewKey(v)) : base)
      }
    }
    visit(m.getSnapshot().view)
    return m
  }
  function dispose() {
    for (const m of active.values()) m.dispose()
    active.clear()
    staged.clear()
    config.adoption = null
  }
  try {
    const m = stage(ir.entry, options.props || {}, ir.entry)
    // Effects start only after every visible instance can be constructed.
    for (const instance of active.values()) instance.activate()
    const { Render } = createReactHost(React, ir, config)
    return { m, Render, active, dispose, restyle }
  } catch (err) {
    dispose()
    throw err
  }
}

const program = {"version":7,"themes":[],"sources":[],"records":[{"at":559,"name":"Preset","params":[{"at":579,"name":"name","type":"String","init":null},{"at":593,"name":"title","type":"String","init":null},{"at":608,"name":"seed","type":"Int","init":null},{"at":619,"name":"ink","type":"Color","init":null}]}],"functions":[],"components":[{"at":0,"name":"PaletteTabs","hostName":"PaletteTabs","react":true,"params":[{"at":33,"name":"label","type":"String","init":null},{"at":48,"name":"value","type":"String","init":null},{"at":67,"name":"options","type":"List\u003cString>","init":null},{"at":90,"name":"onChange","type":"Action\u003cString>","init":null}],"fields":[],"actions":[],"views":[],"owns":[]},{"at":269,"name":"Panel","params":[{"at":285,"name":"title","type":"String","init":null},{"at":300,"name":"children","type":"View","init":null},{"at":332,"name":"tools","type":"View?","init":null},{"at":346,"name":"footer","type":"View?","init":null}],"fields":[],"actions":[],"views":[{"k":"widget","at":382,"name":"Column","args":[],"key":null,"children":[{"k":"widget","at":414,"name":"Row","args":[],"key":null,"children":[{"k":"widget","at":436,"name":"Title","args":[{"at":442,"name":"text","value":{"k":"ref","at":442,"path":["title"],"origin":"param","type":"String"},"valueAt":442,"end":447}],"key":null,"children":null,"insert":447,"hasParens":true,"trailing":false},{"k":"slot","at":470,"name":"tools"}],"insert":417,"hasParens":false,"trailing":false},{"k":"slot","at":507,"name":"children"},{"k":"slot","at":533,"name":"footer"}],"insert":398,"hasParens":true,"trailing":false,"appearance":[{"k":"style","at":382,"rules":[{"k":"styleAtom","index":0,"at":394,"end":398,"origin":"gap"}],"type":"Style\u003cColumn>"}]}],"owns":[]},{"at":633,"name":"Studio","params":[{"at":650,"name":"heading","type":"String","init":{"k":"format","parts":["Preset studio"],"at":668,"type":"String"}},{"at":702,"name":"children","type":"View?","init":null}],"fields":[{"at":725,"name":"palette","annotation":null,"k":"state","value":{"k":"format","parts":["Ocean"],"at":741,"type":"String"},"type":"String"},{"at":753,"name":"density","annotation":null,"k":"state","value":{"k":"literal","at":769,"type":"Int","value":154},"type":"Int"},{"at":777,"name":"offset","annotation":null,"k":"state","value":{"k":"literal","at":792,"type":"Int","value":0},"type":"Int"},{"at":799,"name":"presets","annotation":null,"k":"let","value":{"k":"list","at":813,"items":[{"k":"call","at":823,"name":"Preset","args":[{"at":830,"name":"name","value":{"k":"format","parts":["Ocean"],"at":830,"type":"String"},"valueAt":830,"end":837},{"at":839,"name":"title","value":{"k":"format","parts":["Tidal glass"],"at":839,"type":"String"},"valueAt":839,"end":852},{"at":854,"name":"seed","value":{"k":"literal","at":854,"type":"Int","value":2},"valueAt":854,"end":855},{"at":857,"name":"ink","value":{"k":"literal","at":857,"type":"Color","value":"#66efcc"},"valueAt":857,"end":864}],"target":"record","type":"Preset"},{"k":"call","at":875,"name":"Preset","args":[{"at":882,"name":"name","value":{"k":"format","parts":["Ember"],"at":882,"type":"String"},"valueAt":882,"end":889},{"at":891,"name":"title","value":{"k":"format","parts":["Solar flare"],"at":891,"type":"String"},"valueAt":891,"end":904},{"at":906,"name":"seed","value":{"k":"literal","at":906,"type":"Int","value":5},"valueAt":906,"end":907},{"at":909,"name":"ink","value":{"k":"literal","at":909,"type":"Color","value":"#ff986f"},"valueAt":909,"end":916}],"target":"record","type":"Preset"},{"k":"call","at":927,"name":"Preset","args":[{"at":934,"name":"name","value":{"k":"format","parts":["Iris"],"at":934,"type":"String"},"valueAt":934,"end":940},{"at":942,"name":"title","value":{"k":"format","parts":["Lunar bloom"],"at":942,"type":"String"},"valueAt":942,"end":955},{"at":957,"name":"seed","value":{"k":"literal","at":957,"type":"Int","value":11},"valueAt":957,"end":959},{"at":961,"name":"ink","value":{"k":"literal","at":961,"type":"Color","value":"#b89aff"},"valueAt":961,"end":968}],"target":"record","type":"Preset"}],"type":"List\u003cPreset>"},"type":"List\u003cPreset>"}],"actions":[{"at":981,"name":"choose","params":[{"at":995,"name":"name","type":"String","init":null}],"single":false,"steps":[{"k":"edit","at":1019,"changes":[{"at":1026,"target":{"k":"ref","at":1026,"path":["palette"],"origin":"state","type":"String"},"op":"=","value":{"k":"ref","at":1036,"path":["name"],"origin":"local","type":"String"}}]}],"declared":null,"effects":["State"]},{"at":1054,"name":"remix","params":[],"single":false,"steps":[{"k":"edit","at":1079,"changes":[{"at":1086,"target":{"k":"ref","at":1086,"path":["offset"],"origin":"state","type":"Int"},"op":"=","value":{"k":"binary","at":1108,"op":"%","a":{"k":"binary","at":1103,"op":"+","a":{"k":"ref","at":1096,"path":["offset"],"origin":"state","type":"Int"},"b":{"k":"literal","at":1105,"type":"Int","value":3},"type":"Int"},"b":{"k":"literal","at":1110,"type":"Int","value":13},"type":"Int"}}]}],"declared":null,"effects":["State"]}],"views":[{"k":"widget","at":1141,"name":"Panel","args":[{"at":1147,"name":"title","value":{"k":"ref","at":1147,"path":["heading"],"origin":"param","type":"String"},"valueAt":1147,"end":1154}],"key":null,"children":null,"insert":1154,"hasParens":true,"trailing":false,"component":true,"slots":[{"name":"tools","at":1175,"children":[{"k":"widget","at":1199,"name":"Button","args":[{"at":1206,"name":"label","value":{"k":"format","parts":["Remix"],"at":1206,"type":"String"},"valueAt":1206,"end":1213},{"at":1215,"name":"onPress","value":{"k":"ref","at":1224,"path":["remix"],"origin":"action","type":"Action"},"valueAt":1224,"end":1229}],"key":null,"children":null,"insert":1229,"hasParens":true,"trailing":false}]},{"name":"footer","at":1960,"children":[{"k":"widget","at":1985,"name":"Slider","args":[{"at":1992,"name":"label","value":{"k":"format","parts":["Density"],"at":1992,"type":"String"},"valueAt":1992,"end":2001},{"at":2003,"name":"value","value":{"k":"bind","at":2003,"ref":{"k":"ref","at":2008,"path":["density"],"origin":"state","type":"Int"},"type":"Binding\u003cInt>"},"valueAt":2003,"end":2015},{"at":2017,"name":"range","value":{"k":"binary","at":2019,"op":"..","a":{"k":"literal","at":2017,"type":"Int","value":20},"b":{"k":"literal","at":2021,"type":"Int","value":300},"type":"Range"},"valueAt":2017,"end":2024}],"key":null,"children":null,"insert":2024,"hasParens":true,"trailing":false},{"k":"slot","at":2047,"name":"children"}]},{"name":"children","at":1258,"children":[{"k":"widget","at":1258,"name":"PaletteTabs","args":[{"at":1270,"name":"label","value":{"k":"format","parts":["Palette"],"at":1270,"type":"String"},"valueAt":1270,"end":1279},{"at":1281,"name":"value","value":{"k":"ref","at":1281,"path":["palette"],"origin":"state","type":"String"},"valueAt":1281,"end":1288},{"at":1306,"name":"options","value":{"k":"call","at":1323,"name":"map","args":[{"at":1315,"name":"items","value":{"k":"ref","path":["presets"],"at":1315,"origin":"let","type":"List\u003cPreset>"}},{"at":1327,"name":"transform","value":{"k":"lambda","at":1327,"params":[{"at":1327,"name":"p","type":"Preset"}],"body":{"k":"ref","at":1332,"path":["p","name"],"origin":"local","type":"String"},"captures":[],"type":"(Preset) -> String"},"valueAt":1327,"end":1338}],"target":"builtin","type":"List\u003cString>"},"valueAt":1315,"end":1339},{"at":1357,"name":"onChange","value":{"k":"ref","at":1367,"path":["choose"],"origin":"action","type":"Action\u003cString>"},"valueAt":1367,"end":1373}],"key":null,"children":null,"insert":1373,"hasParens":true,"trailing":false,"component":true,"react":true,"hostName":"PaletteTabs"},{"k":"for","at":1388,"item":"p","list":{"k":"call","at":1405,"name":"filter","args":[{"at":1397,"name":"items","value":{"k":"ref","path":["presets"],"at":1397,"origin":"let","type":"List\u003cPreset>"}},{"at":1412,"name":"keep","value":{"k":"lambda","at":1412,"params":[{"at":1412,"name":"p","type":"Preset"}],"body":{"k":"binary","at":1424,"op":"==","a":{"k":"ref","at":1417,"path":["p","name"],"origin":"local","type":"String"},"b":{"k":"ref","at":1427,"path":["palette"],"origin":"state","type":"String"},"type":"Bool"},"captures":[["palette"]],"type":"(Preset) -> Bool"},"valueAt":1412,"end":1434}],"target":"builtin","type":"List\u003cPreset>"},"key":{"k":"ref","at":1456,"path":["p","seed"],"origin":"local","type":"Int"},"children":[{"k":"widget","at":1481,"name":"Column","args":[],"key":null,"children":[{"k":"widget","at":1594,"name":"Plot","args":[{"at":1599,"name":"paths","value":{"k":"call","at":1599,"name":"trace","args":[{"at":1605,"name":"count","value":{"k":"ref","at":1605,"path":["density"],"origin":"state","type":"Int"},"valueAt":1605,"end":1612},{"at":1614,"name":"seed","value":{"k":"binary","at":1621,"op":"+","a":{"k":"ref","at":1614,"path":["p","seed"],"origin":"local","type":"Int"},"b":{"k":"ref","at":1623,"path":["offset"],"origin":"state","type":"Int"},"type":"Int"},"valueAt":1614,"end":1629}],"target":"builtin","type":"Paths"},"valueAt":1599,"end":1630},{"at":1657,"name":"ink","value":{"k":"ref","at":1662,"path":["p","ink"],"origin":"local","type":"Color"},"valueAt":1662,"end":1667}],"key":null,"children":null,"insert":1720,"hasParens":true,"trailing":false,"appearance":[{"k":"style","at":1594,"rules":[{"k":"styleAtom","index":8,"at":1677,"end":1682,"origin":"height"},{"k":"styleAtom","index":9,"at":1717,"end":1720,"origin":"radius"}],"type":"Style\u003cPlot>"}]},{"k":"widget","at":1742,"name":"Row","args":[],"key":null,"children":[{"k":"widget","at":1772,"name":"Title","args":[{"at":1778,"name":"text","value":{"k":"ref","at":1778,"path":["p","title"],"origin":"local","type":"String"},"valueAt":1778,"end":1785}],"key":null,"children":null,"insert":1817,"hasParens":true,"trailing":false,"appearance":[{"k":"style","at":1772,"rules":[{"k":"styleAtom","index":10,"at":1797,"end":1801,"origin":"fontSize"},{"k":"styleAtom","index":11,"at":1810,"end":1817,"origin":"color"}],"type":"Style\u003cTitle>"}]},{"k":"widget","at":1843,"name":"Text","args":[{"at":1848,"name":"text","value":{"k":"format","parts":["Seed ",{"k":"binary","at":1862,"op":"+","a":{"k":"ref","at":1855,"path":["p","seed"],"origin":"local","type":"Int"},"b":{"k":"ref","at":1864,"path":["offset"],"origin":"state","type":"Int"},"type":"Int"}],"at":1848,"type":"String"},"valueAt":1848,"end":1872}],"key":null,"children":null,"insert":1886,"hasParens":true,"trailing":false,"appearance":[{"k":"style","at":1843,"rules":[{"k":"styleAtom","index":12,"at":1881,"end":1886,"origin":"color","input":{"k":"ref","at":1881,"path":["p","ink"],"origin":"local","type":"Color"}}],"type":"Style\u003cText>"}]}],"insert":1745,"hasParens":false,"trailing":false}],"insert":1570,"hasParens":true,"trailing":false,"appearance":[{"k":"style","at":1481,"rules":[{"k":"styleAtom","index":1,"at":1493,"end":1497,"origin":"gap"},{"k":"styleAtom","index":2,"at":1508,"end":1512,"origin":"padding"},{"k":"styleAtom","index":3,"at":1508,"end":1512,"origin":"padding"},{"k":"styleAtom","index":4,"at":1508,"end":1512,"origin":"padding"},{"k":"styleAtom","index":5,"at":1508,"end":1512,"origin":"padding"},{"k":"styleAtom","index":6,"at":1549,"end":1556,"origin":"background"},{"k":"styleAtom","index":7,"at":1566,"end":1570,"origin":"radius"}],"type":"Style\u003cColumn>"}]}]}]}]}],"owns":[]}],"unions":[],"models":[],"entry":"Studio","design":{"primary":"Default","themes":{"Default":{"values":{"colors.primary":"#6750a4","colors.onPrimary":"#ffffff","colors.primaryHover":"#523a92","colors.brand":"#6750a4","colors.neutral":"#555b6a","colors.destructive":"#b42334","colors.accent":"#236757","colors.surface":"#ffffff","colors.text":"#191919","colors.muted":"#505568","colors.border":"#d2d8e0","colors.focus":"#235eb7","space.none":0,"space.xs":4,"space.sm":8,"space.md":16,"space.lg":24,"space.xl":32,"radius.none":0,"radius.sm":4,"radius.md":8,"radius.lg":16,"radius.pill":999},"dark":{"colors.surface":"#151720","colors.text":"#f5f6fb","colors.border":"#41465a","colors.muted":"#bcc4d5","colors.focus":"#96bbff"}}},"rules":[{"name":"gap","type":"Length","when":"","context":[],"literal":16,"css":"16px","dynamic":false,"atom":"a0"},{"name":"gap","type":"Length","when":"","context":[],"literal":12,"css":"12px","dynamic":false,"atom":"a1"},{"name":"paddingTop","type":"Length","when":"","context":[],"literal":14,"css":"14px","dynamic":false,"atom":"a2"},{"name":"paddingRight","type":"Length","when":"","context":[],"literal":14,"css":"14px","dynamic":false,"atom":"a3"},{"name":"paddingBottom","type":"Length","when":"","context":[],"literal":14,"css":"14px","dynamic":false,"atom":"a4"},{"name":"paddingLeft","type":"Length","when":"","context":[],"literal":14,"css":"14px","dynamic":false,"atom":"a5"},{"name":"background","type":"Color","when":"","context":[],"literal":"#20242e","css":"#20242e","dynamic":false,"atom":"a6"},{"name":"radius","type":"Length","when":"","context":[],"literal":16,"css":"16px","dynamic":false,"atom":"a7"},{"name":"height","type":"Length","when":"","context":[],"literal":194,"css":"194px","dynamic":false,"atom":"a8"},{"name":"radius","type":"Length","when":"","context":[],"literal":9,"css":"9px","dynamic":false,"atom":"a9"},{"name":"fontSize","type":"Length","when":"","context":[],"literal":18,"css":"18px","dynamic":false,"atom":"aa"},{"name":"color","type":"Color","when":"","context":[],"literal":"#f6f2e8","css":"#f6f2e8","dynamic":false,"atom":"ab"},{"name":"color","type":"Color","when":"","context":[],"css":null,"dynamic":true,"atom":"ac"}],"scope":"fr1xwinqr","css":"@layer frame{.fr1xwinqr-t-Default{--frame-colors-primary:#6750a4;--frame-colors-onPrimary:#ffffff;--frame-colors-primaryHover:#523a92;--frame-colors-brand:#6750a4;--frame-colors-neutral:#555b6a;--frame-colors-destructive:#b42334;--frame-colors-accent:#236757;--frame-colors-surface:#ffffff;--frame-colors-text:#191919;--frame-colors-muted:#505568;--frame-colors-border:#d2d8e0;--frame-colors-focus:#235eb7;--frame-space-none:0px;--frame-space-xs:4px;--frame-space-sm:8px;--frame-space-md:16px;--frame-space-lg:24px;--frame-space-xl:32px;--frame-radius-none:0px;--frame-radius-sm:4px;--frame-radius-md:8px;--frame-radius-lg:16px;--frame-radius-pill:999px}\n@media(prefers-color-scheme:dark){.fr1xwinqr-t-Default:not([data-frame-mode=light]){--frame-colors-primary:#6750a4;--frame-colors-onPrimary:#ffffff;--frame-colors-primaryHover:#523a92;--frame-colors-brand:#6750a4;--frame-colors-neutral:#555b6a;--frame-colors-destructive:#b42334;--frame-colors-accent:#236757;--frame-colors-surface:#151720;--frame-colors-text:#f5f6fb;--frame-colors-muted:#bcc4d5;--frame-colors-border:#41465a;--frame-colors-focus:#96bbff;--frame-space-none:0px;--frame-space-xs:4px;--frame-space-sm:8px;--frame-space-md:16px;--frame-space-lg:24px;--frame-space-xl:32px;--frame-radius-none:0px;--frame-radius-sm:4px;--frame-radius-md:8px;--frame-radius-lg:16px;--frame-radius-pill:999px}}\n.fr1xwinqr-t-Default[data-frame-mode=dark],:where([data-frame-mode=dark]) .fr1xwinqr-t-Default:not([data-frame-mode]){--frame-colors-primary:#6750a4;--frame-colors-onPrimary:#ffffff;--frame-colors-primaryHover:#523a92;--frame-colors-brand:#6750a4;--frame-colors-neutral:#555b6a;--frame-colors-destructive:#b42334;--frame-colors-accent:#236757;--frame-colors-surface:#151720;--frame-colors-text:#f5f6fb;--frame-colors-muted:#bcc4d5;--frame-colors-border:#41465a;--frame-colors-focus:#96bbff;--frame-space-none:0px;--frame-space-xs:4px;--frame-space-sm:8px;--frame-space-md:16px;--frame-space-lg:24px;--frame-space-xl:32px;--frame-radius-none:0px;--frame-radius-sm:4px;--frame-radius-md:8px;--frame-radius-lg:16px;--frame-radius-pill:999px}\n.fr1xwinqr-t-Default[data-frame-mode=light],:where([data-frame-mode=light]) .fr1xwinqr-t-Default:not([data-frame-mode]){--frame-colors-primary:#6750a4;--frame-colors-onPrimary:#ffffff;--frame-colors-primaryHover:#523a92;--frame-colors-brand:#6750a4;--frame-colors-neutral:#555b6a;--frame-colors-destructive:#b42334;--frame-colors-accent:#236757;--frame-colors-surface:#ffffff;--frame-colors-text:#191919;--frame-colors-muted:#505568;--frame-colors-border:#d2d8e0;--frame-colors-focus:#235eb7;--frame-space-none:0px;--frame-space-xs:4px;--frame-space-sm:8px;--frame-space-md:16px;--frame-space-lg:24px;--frame-space-xl:32px;--frame-radius-none:0px;--frame-radius-sm:4px;--frame-radius-md:8px;--frame-radius-lg:16px;--frame-radius-pill:999px}\n.fr1xwinqr-a0{gap:16px}\n.fr1xwinqr-a1{gap:12px}\n.fr1xwinqr-a2{padding-top:14px}\n.fr1xwinqr-a3{padding-right:14px}\n.fr1xwinqr-a4{padding-bottom:14px}\n.fr1xwinqr-a5{padding-left:14px}\n.fr1xwinqr-a6{background-color:#20242e}\n.fr1xwinqr-a7{border-radius:16px}\n.fr1xwinqr-a8{height:194px}\n.fr1xwinqr-a9{border-radius:9px}\n.fr1xwinqr-aa{font-size:18px}\n.fr1xwinqr-ab{color:#f6f2e8}\n.fr1xwinqr-ac{color:var(--fr1xwinqr-ac)}}"}}

export {jsonSource}
export {querySource}
export {createResourceCache}
export const cssText=emitCSS(program)
export function configure(options={}) {return createReactHost(React,program,{sources:{'api.search':searchPresets},...options}).App}
export default configure()
