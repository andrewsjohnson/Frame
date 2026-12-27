// An optional type is stored as ?<T>, which no program can spell. Values are
// either null or a plain T. Show people the T? that they wrote.
export function showType(text) {
  let shown = text
  for (let at; (at = shown.lastIndexOf('?<')) >= 0;) {
    let depth = 0,
      i = at + 1
    for (; i < shown.length; i++) {
      if (shown[i] === '<') depth++
      if (shown[i] === '>' && shown[i - 1] !== '-' && !--depth) break
    }
    shown = shown.slice(0, at) + shown.slice(at + 2, i) + '?' + shown.slice(i + 1)
  }
  return shown
}
// All offsets refer to UTF-16 positions in the original source, including within interpolations.
export class FrameError extends Error {
  constructor(code, message, at = 0, hint = '') {
    super(typeof message === 'string' ? showType(message) : message)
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
// One compile reports every independent problem it finds. The first is thrown
// and carries the rest, so a caller that shows one error keeps working.
export const allErrors = (error) => [error, ...(error?.additional ?? [])]
export function collectErrors() {
  const found = []
  const seen = new Set()
  let depended = null
  return {
    get failed() {
      return !!(found.length || depended)
    },
    add(error) {
      // This problem follows from another one that is already listed.
      if (error.code === 'E_DEPENDS') {
        depended ??= error
        return
      }
      for (const e of allErrors(error)) {
        const same = e.file + '\n' + e.at + '\n' + e.message
        if (!seen.has(same)) found.push(e)
        seen.add(same)
      }
      delete error.additional
    },
    finish() {
      const [first, ...more] = found
      if (!first) {
        if (depended) throw depended
        return
      }
      if (more.length) first.additional = more
      throw first
    }
  }
}
export function fail(node, message, code = 'E0100', hint = '') {
  throw new FrameError(code, message, node.at, hint)
}
const forbidden = new Set(['prototype', 'constructor', '__proto__'])
// Strings may hold quoted text inside an interpolation, as in
// "{if open { "Close" } else { "Open" }}" or "{"Hi " + name}". A brace is also
// ordinary text, so "open {" must still end at its next quote. Only accept
// inner quotes when the braces balance on this line around a complete
// expression, and the quoted parts do not read as code between two strings.
// A string ends past its interpolations, and an interpolation ends past its
// strings, so the two are found together. Each answer depends only on where
// it starts, and is worked out once. The work in progress is held on a stack
// of its own, not the host's, so text nested to any depth on a line is read
// in time that grows with its length.
const STRING = 0, // where the string opened at this quote ends, or -1
  BRACES = 1, // where the brace opened here closes, or 0
  INTERPOLATION = 2, // the same, when what the braces hold is code with quoted text
  QUOTED = 3, // whether the braces hold a string
  OUTCOME = 4, // what reading an accepted interpolation's code came to
  CHECKED = 5, // what reading a string's own interpolations came to
  PARSED = 6, // what judging the expression that starts here came to
  LAMBDA = 7, // whether the parenthesis opened here heads a lambda
  REST = 8 // where a string that is read through this place ends, or -1
function resolve(source, kind, at, memo) {
  const asked = at * 16 + kind
  if (memo.has(asked)) return memo.get(asked)
  const stack = [[kind, at, at + 1, false, []]]
  while (stack.length) {
    const frame = stack[stack.length - 1]
    const [kind, at] = frame
    let i = frame[2]
    // An answer ends this frame. Otherwise it waits for the one it names.
    let answer
    let wait = 0
    if (kind === INTERPOLATION) {
      const end = memo.get(at * 16 + BRACES)
      if (end === undefined) wait = at * 16 + BRACES
      else answer = end && memo.get(at * 16 + QUOTED) && accepts(source, at, end, memo) ? end : 0
    } else
      for (;;) {
        const c = source[i]
        if (c === undefined || c === '\n') {
          answer = kind === STRING ? -1 : 0
          break
        }
        if (kind === STRING) {
          // Two strings read through the same place end together, so the
          // second takes the first one's answer and reads no further.
          const rest = memo.get(i * 16 + REST)
          if (rest !== undefined) {
            answer = rest
            break
          }
          frame[4].push(i)
          if (c === '"') {
            answer = i + 1
            break
          }
          if (c === '\\') i += source[i + 1] === '\n' ? 1 : 2
          else if (c === '{') {
            const end = memo.get(i * 16 + INTERPOLATION)
            if (end === undefined) {
              wait = i * 16 + INTERPOLATION
              break
            }
            i = end || i + 1
          } else i++
        } else if (c === '}') {
          answer = i + 1
          break
        } else if (c === '"' || c === '{') {
          const key = i * 16 + (c === '"' ? STRING : BRACES)
          const end = memo.get(key)
          if (end === undefined) {
            wait = key
            break
          }
          // What never closes inside the braces keeps them from closing.
          if (end <= 0) {
            answer = 0
            break
          }
          if (c === '"' || memo.get(i * 16 + QUOTED)) frame[3] = true
          i = end
        } else i++
      }
    if (answer === undefined) {
      frame[2] = i
      const next = Math.floor(wait / 16)
      stack.push([wait % 16, next, next + 1, false, []])
    } else {
      if (kind === BRACES) memo.set(at * 16 + QUOTED, frame[3])
      if (kind === STRING) for (const place of frame[4]) memo.set(place * 16 + REST, answer)
      memo.set(at * 16 + kind, answer)
      stack.pop()
    }
  }
  return memo.get(asked)
}
export const stringEnd = (source, at, memo = new Map()) => resolve(source, STRING, at, memo)
export const quotedInterpolation = (source, at, memo = new Map()) =>
  resolve(source, INTERPOLATION, at, memo)
// In "{" + name + "}" the text between the inner quotes is ` + name + `. It
// joins two strings, so keep reading those as separate. Parts that are only
// punctuation, as in {", " + name}, join nothing if a name stands outside them.
// Each test looks at the ends of a part, or stops at the first letter, so
// reading a part does not cost more the longer it is.
const space = /\s/
const word = /\w/
function joins(source, start, stop) {
  let i = start
  while (i < stop && space.test(source[i])) i++
  const two = source.slice(i, i + 2)
  if (i >= stop || !(two === '==' || two === '!=' || '+,.)]}'.includes(source[i]))) return false
  let j = stop
  while (j > start && space.test(source[j - 1])) j--
  return j > start && '+=,([>{'.includes(source[j - 1])
}
function hasWord(source, start, stop) {
  for (let i = start; i < stop; i++) if (word.test(source[i])) return true
  return false
}
function separateStrings(source, from, to, inner) {
  if (inner.every(([start, stop]) => joins(source, start, stop))) {
    if (inner.some(([start, stop]) => hasWord(source, start, stop))) return true
    // Is there a name outside the quoted parts?
    let at = from
    let outside = false
    for (const [start, stop] of inner) {
      outside ||= hasWord(source, at, start - 1)
      at = stop + 1
    }
    if (!outside && !hasWord(source, at, to)) return true
  }
  // One quoted part alone, as between "{" and "}", needs to look like a word.
  if (inner.length !== 1) return false
  let a = from
  let b = to
  while (a < to && (source[a] === '(' || space.test(source[a]))) a++
  while (b > a && (source[b - 1] === ')' || space.test(source[b - 1]))) b--
  const [start, stop] = inner[0]
  return a === start - 1 && b === stop + 1 && !/^\w[^(){}]*$/.test(source.slice(start, stop))
}
// Braces that hold quoted text are an interpolation when the text between
// them is a whole expression and the quoted parts are not separate strings.
// The text is read where it stands, with the answers already found for the
// strings inside it, so each level of nesting is read once.
function accepts(source, at, end, memo) {
  const from = at + 1
  const to = end - 1
  let outcome = null
  try {
    const parser = new Parser(source, 0, null, memo, from, to, true)
    parser.expr()
    if (parser.t.k !== 'end') return false
  } catch (error) {
    if (error instanceof RangeError) return false
    if (!(error instanceof FrameError)) throw error
    // A specific complaint, such as a missing else, means this was code. The
    // text around it meets the same complaint when it reads this far.
    if (error.code === 'E0100') return false
    outcome = error
  }
  // Text that is not an expression was refused after a token or two. Only
  // now is the whole of it read for its quoted parts.
  const inner = []
  for (let i = from; i < to;) {
    if (source[i] === '"') {
      const close = resolve(source, STRING, i, memo)
      inner.push([i + 1, close - 1])
      i = close
    } else i++
  }
  if (separateStrings(source, from, to, inner)) return false
  memo.set(at * 16 + OUTCOME, outcome)
  return true
}
// An interpolation without quotes ends at the next brace. A conditional value
// has braces of its own, so follow those pairs. Other nested braces stay text.
// The text is the part of the source from one place to another, read with
// the answers the scan already found there.
function* interpolationsIn(source, from, to, memo) {
  const simple = /\{([^{}]*)\}/y,
    branches = /\{[^{}]*\b(?:if|match)\b[^{}]*\{/y
  // Where each brace closes, found for the whole text in one pass when first
  // needed. A brace that never closes has no entry.
  let closes = null
  const closeOf = (at) => {
    if (!closes) {
      closes = new Map()
      const open = []
      for (let j = from; j < to; j++)
        if (source[j] === '{') open.push(j)
        else if (source[j] === '}' && open.length) closes.set(open.pop(), j + 1)
    }
    return closes.get(at) ?? 0
  }
  for (let i = from; i < to;) {
    if (source[i] === '\\') {
      i += 2
      continue
    }
    if (source[i] !== '{') {
      i++
      continue
    }
    simple.lastIndex = branches.lastIndex = i
    let end = resolve(source, INTERPOLATION, i, memo)
    if (end > to) end = 0
    if (!end && simple.test(source) && simple.lastIndex <= to) end = simple.lastIndex
    if (!end && branches.test(source) && branches.lastIndex <= to) end = closeOf(i)
    if (end) yield { index: i, end, source: source.slice(i + 1, end - 1) }
    i = end || i + 1
  }
}
export const interpolations = (text) => interpolationsIn(text, 0, text.length, new Map())
// JSON has no escape for a brace. "\{" and "\}" spell literal braces.
export const unescapeString = (s) =>
  JSON.parse('"' + s.replace(/\\([^])/g, (pair, c) => (c === '{' || c === '}' ? c : pair)) + '"')
// Text that cannot be read normally stops the scan. Given a list, the scan
// notes the problem there, leaves a token in its place and carries on, so the
// declarations around it can still be checked.
// The tokens of a part of the source, from one place to another, read with
// the answers already found for its strings. Each step reads one token, so a
// reader that stops early does not pay for the rest.
function scanner(source, offset, unreadable, memo, from, to) {
  const tokens = []
  const lex =
    /(\s+|\/\/[^\n]*)|([A-Za-z_][\w]*)|([0-9]+\.[0-9]+)|([0-9]+)|(#[a-fA-F0-9]{6}\b)|("(?:[^"\\\n]|\\.)*")|(=>|->|==|!=|<=|>=|\+=|-=|\*=|&&|\|\||\?\?|\.\.|[(){}\[\]|:,.!?<>=+*%\/-])/y
  const bad = (at, end, message) => {
    const error = new FrameError('E0100', message, offset + at)
    if (!unreadable) throw error
    unreadable.push(error)
    tokens.push({ at: offset + at, v: source.slice(at, end), k: 'unreadable' })
    return end
  }
  let i = from
  let done = false
  const step = () => {
    if (i >= to) {
      tokens.push({ at: offset + i, k: 'end', v: '<end>' })
      done = true
      return
    }
    lex.lastIndex = i
    const m = lex.exec(source)
    if (m?.[6] || source[i] === '"') {
      const end = stringEnd(source, i, memo)
      if (end < 0 || end > to) {
        // A string ends on its own line, so the next line can be read again.
        const line = source.indexOf('\n', i)
        i = bad(i, line < 0 || line > to ? to : line, 'Unclosed string')
        return
      }
      tokens.push({ at: offset + i, v: source.slice(i, end), k: 'string' })
      i = end
      return
    }
    if (!m) {
      // Several such characters in a row are one problem.
      let end = i + 1
      for (lex.lastIndex = end; end < to && source[end] !== '"' && !lex.test(source);)
        lex.lastIndex = ++end
      // Name the whole character. Half of an emoji is not text.
      i = bad(i, end, `Unexpected character '${String.fromCodePoint(source.codePointAt(i))}'`)
      return
    }
    // Only a comment can run past the end of a part.
    const next = Math.min(lex.lastIndex, to)
    const t = {
      at: offset + i,
      v: next === lex.lastIndex ? m[0] : source.slice(i, next),
      k: m[1]
        ? 'space'
        : m[2]
          ? 'id'
          : m[3]
            ? 'float'
            : m[4]
              ? 'int'
              : m[5]
                ? 'color'
                : m[6]
                  ? 'string'
                  : 'punc'
    }
    i = next
    if (t.k === 'id' && forbidden.has(t.v)) bad(t.at - offset, i, 'Reserved identifier ' + t.v)
    else if (!m[1]) tokens.push(t)
  }
  // Carry on from a later place, for a reader that already knows what lies
  // between.
  const seek = (at) => {
    if (at > i) i = at
  }
  return { tokens, step, seek, finished: () => done }
}
export function scan(
  source,
  offset = 0,
  unreadable = null,
  memo = new Map(),
  from = 0,
  to = source.length
) {
  const { tokens, step, finished } = scanner(source, offset, unreadable, memo, from, to)
  while (!finished()) step()
  return tokens
}
// Tokens that are read when first asked for, by their place in the list.
function scanAsNeeded({ tokens, step, finished }) {
  return new Proxy(tokens, {
    get(list, key) {
      if (key === 'length') while (!finished()) step()
      else if (typeof key === 'string' && key.charCodeAt(0) < 58)
        while (list.length <= +key && !finished()) step()
      return list[key]
    }
  })
}
// Whole milliseconds in each unit a duration can be written in.
const spans = { ms: 1, s: 1000, min: 60000, h: 3600000 }

const precedence = new Map([
  ['..', 1],
  ['||', 2],
  ['??', 2],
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
// One operator is a binary node. A run of them is a chain, whose links apply
// in order to everything before them.
const joined = (first, links) =>
  links.length === 1
    ? { k: 'binary', at: links[0].at, op: links[0].op, a: first, b: links[0].b }
    : { k: 'chain', at: links.at(-1).at, first, links }
// Turn an early return, or a last branch that awaits, into a guard on one line
// of steps. Local renderers can only run that shape. Other branches keep their
// own steps, and an action follows the ones that it takes.
const awaits = (steps) =>
  steps.some(
    (s) =>
      ['await', 'parallel', 'optimistic'].includes(s.k) ||
      (s.k === 'branch' && (awaits(s.yes) || awaits(s.no)))
  )
const returns = (steps) => steps.length === 1 && steps[0].k === 'return'
function lowerSteps(steps, top = false) {
  const out = []
  for (const [i, s] of steps.entries()) {
    const last = i === steps.length - 1
    if (s.k === 'return') {
      if (!last) fail(steps[i + 1], 'This step can never run after return', 'E0415')
      if (!top) out.push(s)
      continue
    }
    if (s.k !== 'branch') {
      out.push(s)
      continue
    }
    const guard = (stop) => ({
      k: 'guard',
      at: s.at,
      capture: stop ? null : s.capture,
      test: s.test,
      stop
    })
    // if x { return } continues with whatever follows. An else block does too.
    if (top && returns(s.yes) && (!s.no.length || last)) {
      out.push({ ...guard(true), present: !!s.capture }, ...lowerSteps(s.no, true))
      continue
    }
    if (top && last && awaits(s.yes) && (!s.no.length || returns(s.no))) {
      out.push(guard(false), ...lowerSteps(s.yes, true))
      continue
    }
    out.push({ ...s, yes: lowerSteps(s.yes), no: lowerSteps(s.no) })
  }
  return out
}
const declarationStart = /^(?:component|server|client|react|style|theme|model|type|source|js|fn|record)$/
export class Parser {
  // Where strings and their interpolations end is found while scanning, and
  // those answers are kept for every parser that reads a part of the same
  // source. A judging parser only finds whether its part reads as an
  // expression. It builds nothing, and what it learns about each string and
  // interpolation is kept, so text nested inside other text is read once.
  constructor(
    source,
    offset = 0,
    unreadable = null,
    memo = new Map(),
    from = 0,
    to = source.length,
    judging = false
  ) {
    this.memo = memo
    this.judging = judging
    this.reader = judging ? scanner(source, offset, null, memo, from, to) : null
    this.ts = judging ? scanAsNeeded(this.reader) : scan(source, offset, unreadable, memo, from, to)
    this.unreadable = unreadable
    this.i = 0
    this.source = source
    this.offset = offset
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
    const type = this.baseType()
    return !type.startsWith('?') && type !== 'View?' && this.eat('?') ? '?<' + type + '>' : type
  }
  baseType() {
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
    if (this.t.v === '{' && this.ts[this.i + 1]?.k === 'string') return this.textCases(value, view)
    return { k: 'match', at, value, arms: this.cases(view) }
  }
  // Matching text for a value is a table: the subject is read once and its
  // case is looked up. In a view it is lowered to the equivalent if and else,
  // which every renderer already draws.
  textCases(value, view) {
    this.need('{')
    const seen = new Set()
    let fallback = false
    const arms = this.many('}', () => {
      const t = this.t
      if (fallback) fail(t, 'Put else last in a text match', 'E0603')
      let pattern = null
      if (this.eat('else')) fallback = true
      else {
        if (t.k !== 'string') fail(t, "Expected a quoted case or else, found '" + t.v + "'", 'E0603')
        this.i++
        pattern = this.string(t)
        if (pattern.parts.some((part) => typeof part !== 'string'))
          fail(t, 'A text case cannot contain an interpolation', 'E0603')
        const text = pattern.parts.join('')
        if (seen.has(text)) fail(t, 'Repeated case ' + t.v, 'E0603')
        seen.add(text)
      }
      this.need('=>')
      const body = view ? (this.t.v === '{' ? this.views() : [this.viewNode()]) : this.expr()
      return { at: t.at, pattern, body }
    })
    if (!fallback)
      fail(
        arms.at(-1),
        'A text match needs an else case',
        'E0604',
        'Any other String can arrive here. Add else => with a fallback.'
      )
    if (!view)
      return {
        k: 'cases',
        at: arms[0].at,
        value,
        arms: arms
          .slice(0, -1)
          .map(({ at, pattern, body }) => ({ at, text: pattern.parts.join(''), body })),
        no: arms.at(-1).body
      }
    return arms.reduceRight((no, { at, pattern, body }) => {
      if (!pattern) return body
      const test = { k: 'binary', at, op: '==', a: structuredClone(value), b: pattern }
      return { k: 'if', at, capture: null, test, yes: body, no: Array.isArray(no) ? no : [no] }
    }, null)
  }
  // An if in expression position always produces a value, so it needs both
  // branches. Views use a separate node because their branches hold lists.
  choosing(at) {
    let capture = null
    if (this.eat('let')) {
      capture = this.name()
      this.need('=')
    }
    const test = this.expr(),
      yes = this.branch()
    if (this.t.v !== 'else')
      fail(
        this.t,
        'An if value needs an else branch',
        'E0605',
        'Add else { ... } with a value of the same type.'
      )
    this.i++
    const next = this.t.at
    const no = this.eat('if') ? this.choosing(next) : this.branch()
    return { k: 'choose', at, ...(capture && { capture }), test, yes, no }
  }
  branch() {
    this.need('{')
    const value = this.expr()
    this.need('}')
    return value
  }
  cases(view, recovery = false) {
    this.need('{')
    return this.many('}', () => {
      const at = this.t.at,
        name = this.name()
      const names = this.eat('(') ? this.many(')', () => this.name(), true) : []
      this.need('=>')
      const policy = {}
      if (recovery && this.t.v === 'retry' && this.ts[this.i + 1].k === 'int') {
        this.i++
        const count = this.t
        this.i++
        this.need('after')
        const n = this.t,
          unit = this.ts[this.i + 1]
        const scale = unit?.v === 'ms' ? 1 : unit?.v === 's' ? 1000 : 0
        const delay = Number(n.v) * scale
        if (
          n.k !== 'int' ||
          !scale ||
          delay < 1 ||
          delay > 2147483647 ||
          Number(count.v) < 1 ||
          Number(count.v) > 2147483647
        )
          fail(
            count,
            'Use a positive Int retry count and a delay in ms or s that fits an Int in milliseconds',
            'E2404'
          )
        this.i += 2
        this.need('else')
        policy.retry = { count: Number(count.v), delay }
      }
      if (recovery && this.eat('fail')) policy.fail = true
      const valueAt = this.t.at
      const body = view ? (this.t.v === '{' ? this.views() : [this.viewNode()]) : this.expr()
      return { name, names, body, at, valueAt, end: this.end(), ...policy }
    })
  }
  recovery() {
    const site = this.t
    if (!this.eat('recover')) return {}
    return { recover: { k: 'recover', at: site.at, arms: this.cases(false, true) } }
  }
  awaited(at, name) {
    const value = this.expr()
    return { k: 'await', at, ...(name && { name }), value, ...this.recovery() }
  }
  params(open, close, defaults = false, labels = false) {
    this.need(open)
    const params = this.many(
      close,
      () => {
        const marker =
          labels && ['_', 'named'].includes(this.t.v) && this.ts[this.i + 1]?.k === 'id'
            ? this.name()
            : null
        const at = this.t.at,
          name = this.name()
        this.need(':')
        const type = this.typeName(),
          init = defaults && this.eat('=') ? this.expr() : null
        return { at, name, type, init, ...(marker && { marker }) }
      },
      open === '('
    )
    // Unmarked RC2 signatures retain their original calling convention.
    if (params.some((p) => p.marker)) {
      let named = false
      for (const p of params) {
        if (['View', 'View?'].includes(p.type)) {
          if (p.marker) fail(p, 'Slots use their declared names', 'E0302')
          continue
        }
        p.positional = p.marker === '_'
        if (named && p.positional) fail(p, 'Declare positional parameters first', 'E0302')
        if (!p.positional) named = true
      }
    }
    return params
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
        if (name && [',', ')'].includes(this.t.v))
          return {
            at,
            name,
            value: { k: 'ref', path: [name], at },
            valueAt: at,
            end: this.end(),
            shorthand: true
          }
        const valueAt = this.t.at
        const value = widget && name ? this.propertyValue(name) : this.expr()
        return { at, name, value, valueAt, end: this.end() }
      },
      true
    )
  }
  string(token) {
    const parts = []
    // The text between the quotes, where it stands in the source.
    const { source, memo, judging } = this
    const start = token.at - this.offset + 1
    const stop = start + token.v.length - 2
    const checked = (start - 1) * 16 + CHECKED
    if (judging && memo.has(checked)) {
      if (memo.get(checked)) throw memo.get(checked)
      return { k: 'format', parts, at: token.at }
    }
    const add = (s) => {
      if (s) {
        try {
          parts.push(unescapeString(s))
        } catch {
          fail(token, 'Invalid string escape')
        }
      }
    }
    try {
      let i = start
      for (const m of interpolationsIn(source, start, stop, memo)) {
        add(source.slice(i, m.index))
        const known = judging && memo.has(m.index * 16 + OUTCOME)
        if (known && memo.get(m.index * 16 + OUTCOME)) throw memo.get(m.index * 16 + OUTCOME)
        if (!known) {
          const nested = new Parser(source, this.offset, null, memo, m.index + 1, m.end - 1, judging)
          parts.push(nested.expr())
          nested.need('<end>')
        }
        i = m.end
      }
      add(source.slice(i, stop))
    } catch (error) {
      if (judging && error instanceof FrameError) memo.set(checked, error)
      throw error
    }
    if (judging) memo.set(checked, null)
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
    if (this.eat('if')) return this.choosing(at)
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
      const joined = this.t.at === at + t.v.length
      const length = joined && this.eat('px')
      // 90min is a length of time. The unit follows the number with no space.
      const unit = joined && !length && this.t.k === 'id' && spans[this.t.v]
      if (unit) {
        this.i++
        return { k: 'literal', at, type: 'Duration', value: +t.v * unit }
      }
      return { k: 'literal', at, type: length ? 'Length' : 'Int', value: +t.v }
    }
    if (t.k === 'float') {
      // A decimal literal is a finite 64-bit Float. `1..10` stays a range.
      if (!Number.isFinite(+t.v)) fail(t, 'Float literal is out of range')
      this.i++
      return { k: 'literal', at, type: 'Float', value: +t.v }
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
    if (t.v === 'perform' && this.ts[this.i + 1]?.k === 'id') {
      this.i++
      const op = this.path()
      return { k: 'perform', at: op.at, name: op.path.join('.'), args: this.args() }
    }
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
  // A parenthesis heads a lambda when => follows the one that closes it. One
  // pass answers for every parenthesis inside as well, so parentheses nested
  // to any depth are each matched once.
  lambdaHead() {
    if (this.t.k === 'id' && this.ts[this.i + 1]?.v === '=>') return true
    if (this.t.v !== '(') return false
    const { memo, offset } = this
    const key = (this.t.at - offset) * 16 + LAMBDA
    if (!memo.has(key)) {
      const open = []
      for (let n = this.i; this.ts[n] && this.ts[n].k !== 'end'; n++) {
        const t = this.ts[n]
        if (t.v === '(') open.push(t.at - offset)
        else if (t.v === ')' && open.length) {
          memo.set(open.pop() * 16 + LAMBDA, this.ts[n + 1]?.v === '=>')
          if (!open.length) break
        }
      }
      for (const at of open) memo.set(at * 16 + LAMBDA, false)
    }
    return memo.get(key)
  }
  // Make the token that starts at a place in the source the next one read.
  skipTo(place) {
    const { tokens, seek } = this.reader
    const at = place + this.offset
    if (tokens.length && tokens[tokens.length - 1].at >= at) {
      let low = this.i
      let high = tokens.length - 1
      while (low < high) {
        const middle = (low + high) >> 1
        if (tokens[middle].at < at) low = middle + 1
        else high = middle
      }
      this.i = low
    } else {
      seek(place)
      this.i = tokens.length
    }
  }
  // When judging, what an expression came to is kept by where it starts. Text
  // tried again from inside itself, as each brace of a deep nest is, finds
  // the answer waiting and does not read the same code twice.
  expr(min = 1) {
    if (!this.judging || min !== 1) return this.exprNow(min)
    const { memo, offset } = this
    const key = (this.t.at - offset) * 16 + PARSED
    const known = memo.get(key)
    if (known !== undefined) {
      if (known instanceof Error) throw known
      this.skipTo(known.end)
      return known.node
    }
    try {
      const node = this.exprNow(1)
      memo.set(key, { node, end: this.t.at - offset })
      return node
    } catch (error) {
      if (error instanceof FrameError || error instanceof RangeError) memo.set(key, error)
      throw error
    }
  }
  exprNow(min = 1) {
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
    return precedence.get(this.t.v) >= min ? this.operators(a, min) : a
  }
  // The operators after a value. This is apart from exprNow so that code which
  // only nests, such as parentheses, pays for none of it at each level.
  operators(a, min) {
    let run = null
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
      // Operators of one strength apply from the left. Two or more in a row
      // are kept side by side, so a long sum is a list and not a tower.
      if (run && precedence.get(op) === precedence.get(run.at(-1).op)) run.push({ at, op, b })
      else {
        if (run) a = joined(a, run)
        run = [{ at, op, b }]
      }
    }
    return run ? joined(a, run) : a
  }
  views() {
    this.need('{')
    return this.many('}', () => this.viewNode())
  }
  viewNode() {
    const at = this.t.at
    if (this.t.k === 'string') {
      const value = this.atom()
      return {
        k: 'widget',
        name: 'Text',
        at,
        bare: true,
        args: [{ at, name: null, value, valueAt: at, end: this.end() }],
        children: null,
        key: null,
        insert: this.end(),
        hasParens: false,
        trailing: false
      }
    }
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
      const index = this.eat(',') ? this.name() : null
      if (this.t.v === 'of')
        fail(this.t, "Expected 'in', found 'of'", 'E0100', 'Frame loops use in, which gives each item.')
      this.need('in')
      const list = this.expr()
      if (!this.eat('key'))
        fail(
          this.t,
          'A list view needs a stable key',
          'E0602',
          'Use for ' + item + (index ? ', ' + index : '') + ' in items key ' + item + '.id { ... }'
        )
      const key = this.expr()
      return { k: 'for', at, item, ...(index && { index }), list, key, children: this.views() }
    }
    if (this.eat('if')) {
      let capture = null
      if (this.eat('let')) {
        capture = this.name()
        this.need('=')
      }
      const test = this.expr(),
        yes = this.views(),
        no = this.eat('else') ? (this.t.v === 'if' ? [this.viewNode()] : this.views()) : []
      return { k: 'if', at, capture, test, yes, no }
    }
    const name = this.name()
    const hasParens = this.t.v === '('
    const args = hasParens ? this.args(true) : []
    const insert = hasParens ? this.ts[this.i - 1].at : this.end()
    const trailing = hasParens && this.ts[this.i - 2]?.v === ','
    // In a sibling list, key { ... } starts a named block, not a key expression.
    const key = this.ts[this.i + 1]?.v !== '{' && this.eat('key') ? this.expr() : null
    const children = this.t.v === '{' ? this.views() : null
    return { k: 'widget', at, name, args, key, children, insert, hasParens, trailing }
  }
  action() {
    const at = this.t.at,
      single = this.eat('single'),
      latest = !single && this.eat('latest')
    this.need('action')
    const name = this.name()
    const params = this.params('(', ')')
    let declared = null
    if (this.eat('!')) {
      this.need('{')
      declared = this.many('}', () => this.name(), true)
    }
    const steps = lowerSteps(this.actionSteps(latest), true)
    return { at, name, params, single, ...(latest && { latest }), steps, declared }
  }
  actionSteps(latest) {
    this.need('{')
    return this.many('}', () => {
      const at = this.t.at
      if (this.eat('parallel')) {
        if (!latest) fail({ at }, 'A parallel block requires a latest action', 'E2301')
        this.need('{')
        const reads = this.many('}', () => {
          const site = this.t
          const name = this.eat('let') ? this.name() : undefined
          if (name) this.need('=')
          if (!this.eat('try') || !this.eat('await'))
            fail(
              site,
              'A parallel block accepts only source reads',
              'E2302',
              'Use let value = try await source(...) or move this step outside the block.'
            )
          return this.awaited(site.at, name)
        })
        if (!reads.length) fail({ at }, 'A parallel block needs at least one read', 'E2302')
        return { k: 'parallel', at, reads }
      }
      if (this.eat('if')) return this.actionBranch(at, latest)
      if (this.eat('return')) return { k: 'return', at }
      if (this.eat('let')) {
        const name = this.name()
        this.need('=')
        if (this.t.v === 'perform' && this.ts[this.i + 1]?.k === 'id') {
          this.i++
          const op = this.path()
          const performed = op.path.length === 1
          const value = {
            k: performed ? 'call' : 'perform',
            at: op.at,
            name: op.path.join('.'),
            args: this.args()
          }
          return { k: 'let', at, name, value, ...(performed && { performed }) }
        }
        if (this.eat('try')) {
          this.need('await')
          return this.awaited(at, name)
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
        return this.awaited(at)
      }
      fail(
        this.t,
        'An action expects let, if, return, optimistic, edit or try await',
        'E0401',
        'Place state changes inside edit { ... }.'
      )
    })
  }
  actionBranch(at, latest) {
    let capture = null
    if (this.eat('let')) {
      capture = this.name()
      this.need('=')
    }
    const test = this.expr(),
      yes = this.actionSteps(latest)
    let no = []
    if (this.eat('else')) {
      const next = this.t.at
      no = this.eat('if') ? [this.actionBranch(next, latest)] : this.actionSteps(latest)
    }
    return { k: 'branch', at, capture, test, yes, no }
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
        // A timer holds a wait of up to 2,147,483,647 ms, a little under 25 days.
        const max = 2147483647
        if (
          n.k !== 'int' ||
          !unit ||
          unit.at !== n.at + n.v.length ||
          !Object.hasOwn(units, unit.v) ||
          Number(n.v) * units[unit.v] > max
        )
          fail(
            n,
            op + ' needs a whole duration from 0ms, up to the 596h a timer can wait',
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
      ...this.recovery(),
      ...(shared ? { shared: true, cacheFor, staleAfter, refreshOnFocus } : {})
    }
  }
  component(at, name, model = false) {
    const params = this.params('(', ')', true, true),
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
      } else if (['single', 'latest', 'action'].includes(t.v)) actions.push(this.action())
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
    if (['opacity', 'scale'].includes(name) && t.k === 'float') {
      this.i++
      return { k: 'literal', at, type: 'Scalar', value: Number(t.v) }
    }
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
        this.ts[this.i + 1]?.v !== 'ms' ||
        this.ts[this.i + 1].at !== n.at + n.v.length
      )
        fail(n, 'Use a whole duration in ms, such as 200ms', 'E0805')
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
  // Resume at the next declaration that starts its own line. A missing brace
  // is noticed there, so look again at the whole line that failed. The module
  // reader blanks a leading export, which leaves seven spaces.
  skipDeclaration(start) {
    // Where each line starts, found once. Searching back from each token
    // would cost the length of its line every time.
    if (!this.lines) {
      this.lines = [0]
      for (let at = this.source.indexOf('\n'); at >= 0; at = this.source.indexOf('\n', at + 1))
        this.lines.push(at + 1)
    }
    const lineOf = (token) => {
      const place = token.at - this.offset
      let low = 0
      let high = this.lines.length - 1
      while (low < high) {
        const middle = (low + high + 1) >> 1
        if (this.lines[middle] <= place) low = middle
        else high = middle - 1
      }
      return this.lines[low]
    }
    const failed = lineOf(this.t)
    const initial = this.source.slice(lineOf(this.ts[start]), this.ts[start].at - this.offset)
    let i = Math.max(this.i, start + 1)
    while (i > start + 1 && lineOf(this.ts[i - 1]) === failed) i--
    for (; this.ts[i].k !== 'end'; i++) {
      const token = this.ts[i],
        line = lineOf(token)
      const indent = this.source.slice(line, token.at - this.offset)
      // Indented top-level declarations are legal too; recover at a peer.
      if (
        (/^(?: {7})?$/.test(indent) ||
          (/^[ \t]*$/.test(initial) && (indent === initial || indent === initial + '       '))) &&
        declarationStart.test(token.v)
      )
        break
    }
    this.i = i
  }
  program(module = false) {
    const themes = [],
      records = [],
      sources = [],
      functions = [],
      components = [],
      unions = [],
      models = []
    const declaration = () => {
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
        const failureType = this.eat('throws') ? this.typeName() : null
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
          sources.push({
            at,
            name,
            params,
            result,
            mutation: true,
            invalidates,
            invalidationSites,
            ...(failureType && { failureType })
          })
        } else {
          sources.push({ at, name, ...qualifier, params, result, ...(failureType && { failureType }) })
        }
      } else if (this.eat('type')) unions.push(this.union(at))
      else if (this.eat('model')) models.push(this.component(at, this.name(), true))
      else if (this.eat('record')) records.push({ at, name: this.name(), params: this.params('{', '}') })
      else if (this.eat('js')) {
        this.need('fn')
        const name = this.name()
        const params = this.params('(', ')')
        this.need('->')
        const result = this.typeName()
        const contract = jsContract(
          (v) => this.eat(v),
          (v) => this.need(v),
          () => this.name()
        )
        this.need('from')
        const token = this.t
        if (token.k !== 'string') fail(token, 'Expected a quoted JavaScript module', 'E1701')
        this.i++
        const specifier = token.v.slice(1, -1)
        const local = /^\.\/(?:[\w.-]+\/)*[\w.-]+\.(?:mjs|js)$/.test(specifier)
        const pkg = /^(?:@[\w-]+\/)?[\w-][\w.-]*(?:\/[\w.-]+)*$/.test(specifier)
        if ((!local && !pkg) || specifier.split('/').some((s, i) => s === '..' || (s === '.' && i > 0)))
          fail(token, 'Expected an npm package or a local ./file.mjs or ./file.js', 'E1701')
        functions.push({
          at,
          name,
          params,
          result,
          param: null,
          js: { specifier, exportName: name, ...contract }
        })
      } else if (this.eat('fn')) {
        const name = this.name(),
          param = this.generic(true),
          params = this.params('(', ')', false, true)
        this.need('->')
        const result = this.typeName()
        let hostEffects
        if (this.eat('!')) {
          this.need('{')
          hostEffects = this.many('}', () => this.name(), true)
        }
        const block = !this.eat('=')
        if (block) {
          this.need('{')
          this.eat('return')
        }
        const value = this.expr()
        if (block) this.need('}')
        functions.push({
          at,
          name,
          ...qualifier,
          param,
          params,
          result,
          value,
          ...(hostEffects && { hostEffects })
        })
      } else if (this.eat('react')) {
        this.need('component')
        const name = this.name()
        const params = this.params('(', ')', true, true)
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
    const errors = collectErrors()
    // The first unreadable text is the first problem, as it was when the scan
    // stopped there.
    if (this.unreadable?.length) errors.add(this.unreadable[0])
    // A declaration that holds unreadable text reports that text alone.
    // Whatever else goes wrong inside it follows from the gap.
    let next = 0
    const unread = (from) => {
      while (next < this.unreadable?.length && this.unreadable[next].at < this.ts[from].at) next++
      const error = this.unreadable?.[next]
      return error && error.at < this.t.at ? error : null
    }
    while (this.t.k !== 'end') {
      const start = this.i
      let failure = null
      try {
        declaration()
      } catch (error) {
        if (!(error instanceof FrameError)) throw error
        failure = error
        this.skipDeclaration(start)
      }
      const gap = unread(start)
      if (gap ?? failure) errors.add(gap ?? failure)
    }
    errors.finish()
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
export function parse(source, { module = false } = {}) {
  return new Parser(source, 0, []).program(module)
}

// Both explicit signatures and type-inferred imports use this grammar.
export function jsContract(eat, need, id) {
  if (eat('assume')) {
    need('pure')
    return { evidence: 'assumed', effects: [] }
  }
  if (eat('pure')) return { evidence: 'checked', effects: [] }
  if (!eat('!')) return null
  need('{')
  const effects = []
  if (!eat('}')) {
    do {
      effects.push(id())
    } while (eat(','))
    need('}')
  }
  return { evidence: 'declared', effects }
}
