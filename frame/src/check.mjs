import { allSteps } from './values.mjs'
import { timeFormat, patternFormat, relativeFormat } from './time-format.mjs'
import { isTimeZone } from './controls.mjs'
import { webAddress } from './controls.mjs'
import { callbackEffects } from './callback-effects.mjs'
import { designChecker } from './style-check.mjs'
import { checkPlacement } from './graph.mjs'
import { linkScalars } from './wasm.mjs'
import { sortLanguages, withCollations } from './collation-plan.mjs'
import { withClocks, withNumbers } from './time-plan.mjs'
import { numberFormat } from './number-format.mjs'
import { collectErrors, parse, fail, FrameError } from './parser.mjs'

// These signatures are shared by the checker, editor and hosts. '?' here means an optional argument.
const controls = {
  Column: ['gap:Length?'],
  Grid: [],
  Table: [
    'label:String',
    'headers:List<String>',
    'showLabel:Bool?',
    'rowHeader:Bool?',
    'stickyHeader:Bool?',
    'sort:Binding<String>?',
    'descending:Binding<Bool>?',
    'selected:Binding<List<T>>?',
    'selectLabel:String?',
    'selectAllLabel:String?'
  ],
  // The last two reach a row from its table and are not written on a row.
  TableRow: ['pin:String?', 'id:T?', 'selected:Binding<List<T>>?', 'selectLabel:String?'],
  // The page is counted from 1.
  Pager: [
    'label:String',
    'value:Binding<Int>',
    'pages:Int',
    'previous:String?',
    'next:String?',
    'status:String?'
  ],
  TableColumn: [
    'name:String',
    'align:String?',
    'numeric:Bool?',
    'pin:String?',
    'width:Length?',
    'sortable:Bool?',
    'sortKey:String?'
  ],
  Row: ['gap:Length?'],
  Title: ['text:String', 'level:Int?'],
  Text: ['text:String'],
  ErrorText: ['text:String'],
  Spinner: ['label:String?'],
  TextField: [
    'label:String',
    'value:Binding<String>',
    'placeholder:String?',
    'onSubmit:Action?',
    'submitEnabled:Bool?',
    'commitOnBlur:Bool?',
    'required:Bool?',
    'kind:String?',
    'autofill:String?',
    'lines:Int?',
    'showLabel:Bool?',
    'sensitive:Bool?',
    'enabled:Bool?',
    'error:?<String>?',
    'maxLength:Int?'
  ],
  Button: ['label:String', 'onPress:Action', 'enabled:Bool?', 'quiet:Bool?'],
  Slider: ['label:String', 'value:Binding<Int>', 'range:Range', 'enabled:Bool?'],
  Palette: ['label:String', 'value:Binding<Color>', 'enabled:Bool?'],
  Plot: ['paths:Paths', 'ink:Color', 'height:Length?', 'paper:Color?'],
  Toggle: ['label:String', 'value:Binding<Bool>', 'enabled:Bool?'],
  // T is an option and V the bound value. key turns one into the other.
  Select: [
    'label:String',
    'value:Binding<V>',
    'options:List<T>',
    'key:(T) -> V?',
    'text:(T) -> String?',
    'placeholder:String?',
    'enabled:Bool?',
    'showLabel:Bool?',
    'error:?<String>?'
  ],
  Link: ['text:String', 'to:String', 'newTab:Bool?', 'current:Bool?'],
  Image: ['src:String', 'alt:String', 'contain:Bool?', 'eager:Bool?'],
  // T is a Date or an Instant.
  Time: [
    'value:T',
    'zone:String?',
    'locale:String?',
    'date:String?',
    'time:String?',
    'pattern:String?',
    'relative:Bool?'
  ]
}
// Controls added after 1.0. A program's own declaration of the name wins.
// Controls added after 1.0. A program's own declaration of the same name wins.
const numberStyles = { numberText: 'decimal', currencyText: 'currency', percentText: 'percent' }
const settling = ['Select', 'Link', 'Image', 'Time']
export const newerWidgets = new Set([...settling, 'Table', 'TableRow', 'TableColumn', 'Pager'])
export const serverWidgets = Object.freeze([
  'Row',
  'Column',
  'Grid',
  'Text',
  'Title',
  'ErrorText',
  'Spinner',
  'Link',
  'Image',
  'Time',
  'Table',
  'TableRow'
])
export const widgets = Object.fromEntries(
  Object.entries(controls).map(([name, params]) => [
    name,
    params.map((s) => {
      const [key, t] = s.split(':')
      return { name: key, type: t.replace(/\?$/, ''), optional: t.endsWith('?') }
    })
  ])
)
export const builtins = {
  filter: { param: 'T', args: ['items:List<T>', 'keep:(T) -> Bool'], result: 'List<T>' },
  map: { param: 'T,U', args: ['items:List<T>', 'transform:(T) -> U'], result: 'List<U>' },
  reduce: { param: 'T,U', args: ['items:List<T>', 'initial:U', 'combine:(U, T) -> U'], result: 'U' },
  sortBy: { param: 'T,K', args: ['items:List<T>', 'key:(T) -> K', 'locale:String?'], result: 'List<T>' },
  contains: { args: ['text:String', 'part:String'], result: 'Bool' },
  lower: { args: ['text:String'], result: 'String' },
  trim: { args: ['text:String'], result: 'String' },
  reverse: { param: 'T', args: ['items:List<T>'], result: 'List<T>' },
  rotate: { param: 'T', args: ['items:List<T>'], result: 'List<T>' },
  append: { param: 'T', args: ['items:List<T>', 'value:T'], result: 'List<T>' },
  remove: { param: 'T', args: ['items:List<T>', 'value:T'], result: 'List<T>' },
  count: { param: 'T', args: ['items:List<T>'], result: 'Int' },
  sum: { param: 'T', args: ['items:List<T>'], result: 'T' },
  numberText: { param: 'T', args: ['value:T', 'decimals:Int?', 'locale:String?'], result: 'String', numbers: true },
  currencyText: {
    param: 'T',
    args: ['value:T', 'currency:String', 'decimals:Int?', 'locale:String?'],
    result: 'String',
    numbers: true
  },
  percentText: { param: 'T', args: ['value:T', 'decimals:Int?', 'locale:String?'], result: 'String', numbers: true },
  trace: { args: ['count:Int', 'seed:Int?'], result: 'Paths' },
  min: { args: ['a:Int', 'b:Int'], result: 'Int' },
  max: { args: ['a:Int', 'b:Int'], result: 'Int' },
  clamp: { args: ['value:Int', 'low:Int', 'high:Int'], result: 'Int' },
  float: { args: ['value:Int'], result: 'Float' },
  round: { args: ['value:Float'], result: 'Int' },
  floor: { args: ['value:Float'], result: 'Int' },
  ceil: { args: ['value:Float'], result: 'Int' },
  fixed: { args: ['value:Float', 'digits:Int'], result: 'String' },
  length: { args: ['text:String'], result: 'Int' },
  upper: { args: ['text:String'], result: 'String' },
  startsWith: { args: ['text:String', 'part:String'], result: 'Bool' },
  endsWith: { args: ['text:String', 'part:String'], result: 'Bool' },
  replace: { args: ['text:String', 'part:String', 'other:String'], result: 'String' },
  toInt: { args: ['text:String'], result: '?<Int>' },
  toFloat: { args: ['text:String'], result: '?<Float>' },
  split: { args: ['text:String', 'separator:String'], result: 'List<String>' },
  join: { args: ['items:List<String>', 'separator:String'], result: 'String' },
  first: { param: 'T', args: ['items:List<T>'], result: '?<T>' },
  last: { param: 'T', args: ['items:List<T>'], result: '?<T>' },
  at: { param: 'T', args: ['items:List<T>', 'index:Int'], result: '?<T>' },
  take: { param: 'T', args: ['items:List<T>', 'count:Int'], result: 'List<T>' },
  pageOf: { param: 'T', args: ['items:List<T>', 'page:Int', 'size:Int'], result: 'List<T>' },
  pageCount: { param: 'T', args: ['items:List<T>', 'size:Int'], result: 'Int' },
  drop: { param: 'T', args: ['items:List<T>', 'count:Int'], result: 'List<T>' },
  find: { param: 'T', args: ['items:List<T>', 'matches:(T) -> Bool'], result: '?<T>' },
  any: { param: 'T', args: ['items:List<T>', 'matches:(T) -> Bool'], result: 'Bool' },
  all: { param: 'T', args: ['items:List<T>', 'matches:(T) -> Bool'], result: 'Bool' },
  lookup: { param: 'T,K', args: ['items:List<T>', 'key:(T) -> K', 'value:K'], result: '?<T>' },
  date: { args: ['year:Int', 'month:Int', 'day:Int'], result: 'Date' },
  toDate: { args: ['text:String'], result: '?<Date>' },
  toInstant: { args: ['text:String'], result: '?<Instant>' },
  dateText: { args: ['date:Date'], result: 'String' },
  instantText: { args: ['instant:Instant'], result: 'String' },
  year: { args: ['date:Date'], result: 'Int' },
  month: { args: ['date:Date'], result: 'Int' },
  day: { args: ['date:Date'], result: 'Int' },
  weekday: { args: ['date:Date'], result: 'Int' },
  addDays: { args: ['date:Date', 'count:Int'], result: 'Date' },
  addMonths: { args: ['date:Date', 'count:Int'], result: 'Date' },
  addYears: { args: ['date:Date', 'count:Int'], result: 'Date' },
  daysBetween: { args: ['from:Date', 'to:Date'], result: 'Int' },
  addSeconds: { args: ['instant:Instant', 'count:Int'], result: 'Instant' },
  addMinutes: { args: ['instant:Instant', 'count:Int'], result: 'Instant' },
  addHours: { args: ['instant:Instant', 'count:Int'], result: 'Instant' },
  secondsBetween: { args: ['from:Instant', 'to:Instant'], result: 'Int' },
  timeOfDay: { args: ['hour:Int', 'minute:Int', 'second:Int?'], result: 'TimeOfDay' },
  toTimeOfDay: { args: ['text:String'], result: '?<TimeOfDay>' },
  timeOfDayText: { args: ['time:TimeOfDay'], result: 'String' },
  hour: { args: ['time:TimeOfDay'], result: 'Int' },
  minute: { args: ['time:TimeOfDay'], result: 'Int' },
  second: { args: ['time:TimeOfDay'], result: 'Int' },
  dateTime: { args: ['date:Date', 'time:TimeOfDay'], result: 'DateTime' },
  toDateTime: { args: ['text:String'], result: '?<DateTime>' },
  dateTimeText: { args: ['dateTime:DateTime'], result: 'String' },
  dateOf: { args: ['dateTime:DateTime'], result: 'Date' },
  timeOf: { args: ['dateTime:DateTime'], result: 'TimeOfDay' },
  dateTimeIn: { args: ['instant:Instant', 'zone:String'], result: '?<DateTime>' },
  instantIn: { args: ['dateTime:DateTime', 'zone:String'], result: '?<Instant>' },
  duration: { args: ['hours:Int', 'minutes:Int', 'seconds:Int'], result: 'Duration' },
  inHours: { args: ['duration:Duration'], result: 'Int' },
  inMinutes: { args: ['duration:Duration'], result: 'Int' },
  inSeconds: { args: ['duration:Duration'], result: 'Int' },
  inMilliseconds: { args: ['duration:Duration'], result: 'Int' },
  // These two also take a DateTime or a TimeOfDay in place of the Instant.
  addDuration: { args: ['value:Instant', 'duration:Duration'], result: 'Instant', moments: true },
  durationBetween: { args: ['from:Instant', 'to:Instant'], result: 'Duration', moments: true }
}
// Time types came after 1.0, so a project's own type with one of these names wins.
export const timeTypes = ['Date', 'Instant', 'TimeOfDay', 'DateTime', 'Duration']
// How to turn each into text, for the hint when one is put straight into text.
const timeText = {
  Date: 'dateText(value)',
  Instant: 'instantText(value)',
  TimeOfDay: 'timeOfDayText(value)',
  DateTime: 'dateTimeText(value)',
  Duration: 'inSeconds(value)'
}
const timeMaths = {
  Date: 'Use addDays or daysBetween.',
  Instant: 'Use addDuration or durationBetween.',
  TimeOfDay: 'Use addDuration or durationBetween.',
  DateTime: 'Use addDuration or durationBetween.',
  Duration: 'A Duration adds, subtracts, and multiplies or divides by an Int.'
}
// map also accepts a callback that takes each item's position.
const indexedMap = { ...builtins.map, args: ['items:List<T>', 'transform:(T, Int) -> U'] }
// Built-ins added after 1.0 yield to a project's own declaration of the same
// name, so an existing `fn round` keeps compiling and keeps its meaning.
const original =
  'filter map reduce sortBy contains lower trim reverse rotate append remove count trace min max clamp'
export const yielding = new Set(
  Object.keys(builtins).filter((name) => !original.split(' ').includes(name))
)
// Input kinds that browsers support without changing the bound String.
const inputKinds = ['text', 'email', 'password', 'search', 'tel', 'url', 'date', 'time', 'datetime', 'number', 'decimal']
// Resource states are observed via match. They have no public constructors.
export const resourceType = {
  name: 'Resource',
  param: 'T',
  variants: [
    { name: 'Loading', types: [] },
    { name: 'Failed', types: ['String'] },
    { name: 'Ready', types: ['T'] }
  ]
}
const basic = ['Int', 'Float', 'String', 'Bool', 'Color', 'Length', ...timeTypes]
const dataTypes = new Set([...basic, 'Paths'])
// The names a block adds to those around it. A copy of the names around it
// would cost their number each time, and a component with thousands of
// fields has thousands of blocks. This keeps only what the block adds and
// asks the outer scope for the rest. It reads as a Map does, in the order a
// copy would have: the outer names first, then the new ones.
class Scope {
  constructor(outer) {
    this.outer = outer
    this.own = new Map()
  }
  has(name) {
    return this.own.has(name) || this.outer.has(name)
  }
  get(name) {
    return this.own.has(name) ? this.own.get(name) : this.outer.get(name)
  }
  set(name, value) {
    this.own.set(name, value)
    return this
  }
  *[Symbol.iterator]() {
    for (const entry of this.outer)
      yield this.own.has(entry[0]) ? [entry[0], this.own.get(entry[0])] : entry
    for (const entry of this.own) if (!this.outer.has(entry[0])) yield entry
  }
  entries() {
    return this[Symbol.iterator]()
  }
  *keys() {
    for (const [name] of this) yield name
  }
  *values() {
    for (const [, value] of this) yield value
  }
  forEach(visit) {
    for (const [name, value] of this) visit(value, name, this)
  }
  get size() {
    let count = 0
    for (const _ of this) count++
    return count
  }
}
function unique(map, decl, data = decl) {
  if (map.has(decl.name)) fail(decl, 'Duplicate declaration of ' + decl.name, 'E0201')
  map.set(decl.name, data)
}
const isOptional = (t) => !!t?.startsWith('?<')
const optional = (t) => (isOptional(t) ? t : '?<' + t + '>')
const present = (t) => (isOptional(t) ? t.slice(2, -1) : t)
const missingHint =
  'This value can be missing. Use if let value = ... to unwrap it, or ?? to supply a fallback.'
// A present value is accepted wherever an optional one is expected.
const accepts = (expected, actual) => expected === actual || expected === optional(actual)
const join = (a, b) => (accepts(a, b) ? a : accepts(b, a) ? b : null)
function expect(node, actual, expected) {
  if (!accepts(expected, actual))
    fail(
      node,
      `Expected ${expected}, found ${actual}`,
      'E0301',
      actual === optional(expected) ? missingHint : ''
    )
}
// Function types use one canonical spelling. Split only at the outermost
// parameter boundary, so nested callbacks and their results work recursively.
const isView = (t) => t === 'View' || t === 'View?'

// Resolve only direct child blocks. A matching slot wins over a component
// with the same spelling. Parentheses or a key always request the component.
// Resolve before module qualification so aliases retain their source spelling.
export function resolveSlotBlocks(call, params, isComponent) {
  if (!call.children) return
  for (const [i, node] of call.children.entries()) {
    if (node.k !== 'widget' || !node.children || node.hasParens || node.key || !/^[a-z]/.test(node.name))
      continue
    const { name, at, children } = node
    if (!params.some((p) => p.name === name && isView(p.type)) && isComponent(name)) continue
    call.children[i] = { k: 'slot', name, at, children }
  }
}
const isAction = (t) => t === 'Action' || t?.startsWith('Action<')
const callable = (t) => t?.startsWith('(')
const fnType = (args, result) => '(' + args.join(', ') + ') -> ' + result
// The first free read of an outer name, respecting expression-local bindings.
function readsName(e, name) {
  if (!e || typeof e !== 'object') return null
  if (e.k === 'ref' && e.path[0] === name) return e
  if (e.k === 'lambda' && e.params.some((p) => p.name === name)) return null
  if (e.k === 'choose' && e.capture === name)
    return readsName(e.test, name) ?? readsName(e.no, name)
  if (e.k === 'match') {
    const subject = readsName(e.value, name)
    if (subject) return subject
    for (const arm of e.arms) {
      if (arm.names?.includes(name)) continue
      const found = readsName(arm.body, name)
      if (found) return found
    }
    return null
  }
  for (const child of Object.values(e)) {
    const found = readsName(child, name)
    if (found) return found
  }
  return null
}
function signature(t) {
  if (!callable(t)) return null
  let depth = 0,
    start = 1
  const args = []
  for (let i = 1; i < t.length; i++) {
    if (t[i] === '(') depth++
    if (t[i] === ')' && !depth) {
      if (i > start) args.push(t.slice(start, i))
      return { args, result: t.slice(i + 5) }
    }
    if (t[i] === ')') depth--
    if (t[i] === ',' && !depth) {
      args.push(t.slice(start, i))
      start = i + 2
    }
  }
}
const outer = (t) => (callable(t) ? t : t.split('<')[0])
const inner = (t) => (!callable(t) && t.includes('<') ? t.slice(t.indexOf('<') + 1, -1) : null)
const variables = (param) => (param ? param.split(',') : [])
function applyType(t, param, actual) {
  if (!param || !actual) return t
  return t.replace(/[a-zA-Z_]\w*/g, (name) => (name === param ? actual : name))
}
// Marks a type variable that has no binding yet.
const unknown = '*'
function checkArgs(call, params, infer, { param, result, hint, mapCallback } = {}) {
  const names = new Set(variables(param))
  const bindings = new Map()
  function substitute(t, partial = false) {
    const type = t?.replace(/[a-zA-Z_]\w*/g, (k) =>
      names.has(k) ? (bindings.get(k) ?? (partial ? unknown : k)) : k
    )
    // The first item of a List<Int?> is still an Int?.
    return isOptional(type) && isOptional(present(type)) ? present(type) : type
  }
  function context(t) {
    const known = substitute(t, true)
    if (!known.includes(unknown)) return known
    // map knows its input before its callback determines the output.
    if (callable(known)) return known
    return undefined
  }
  function unify(formal, actual, node) {
    if (names.has(formal)) {
      if (!bindings.has(formal)) bindings.set(formal, actual)
      expect(node, actual, bindings.get(formal))
    } else if (isOptional(formal) && !isOptional(actual)) unify(present(formal), actual, node)
    else if (callable(formal) && callable(actual)) {
      const a = signature(formal),
        b = signature(actual)
      if (a.args.length !== b.args.length)
        fail(node, 'Expected ' + formal + ', found ' + actual, 'E0301')
      a.args.forEach((t, i) => unify(t, b.args[i], node))
      unify(a.result, b.result, node)
    } else if (inner(formal) && outer(formal) === outer(actual) && inner(actual))
      unify(inner(formal), inner(actual), node)
    else expect(node, actual, formal)
  }
  if (isOptional(hint) && !names.has(result) && !isOptional(result)) hint = present(hint)
  if (hint && result && !hint.includes(unknown) && substitute(result, true).includes(unknown))
    unify(result, hint, call)
  const used = new Set()
  let named = false
  for (const [i, a] of call.args.entries()) {
    if (named && !a.name) fail(a, 'Put positional arguments before named arguments')
    if (a.name) named = true
    const slot = a.name ? params.find((p) => p.name === a.name) : params[i]
    if (!slot || used.has(slot.name))
      fail(a, 'Unknown or repeated argument ' + (a.name || i + 1) + ' in ' + call.name, 'E0302')
    if (slot.positional === false && !a.name && !a.implicit)
      fail(
        a,
        'Name argument ' + slot.name + ' in ' + call.name,
        'E0302',
        'Use ' + slot.name + ': before this value.'
      )
    if (slot.positional && a.name)
      fail(a, 'Pass ' + slot.name + ' positionally in ' + call.name, 'E0302')
    used.add(slot.name)
    a.name = slot.name
    // Context for generic callbacks comes from earlier formal parameters,
    // even when the caller lists labels in reverse order.
  }
  for (const p of params)
    if (!p.init && !p.optional && !used.has(p.name))
      fail(call, `Missing ${p.name} in ${call.name}`, 'E0302')
  call.args.sort(
    (a, b) => params.findIndex((x) => x.name === a.name) - params.findIndex((x) => x.name === b.name)
  )
  for (const a of call.args) {
    const slot = params.find((p) => p.name === a.name)
    const actual = infer(a.value, context(slot.type))
    if (mapCallback && slot.name === 'transform') {
      // The inferred type, not the syntax used to obtain the callback, decides
      // which calling convention is emitted. Keep unary IR byte-for-byte stable.
      if (signature(actual)?.args.length === 2) call.indexed = true
      else delete call.indexed
      unify(call.indexed ? '(T, Int) -> U' : '(T) -> U', actual, a.value)
    } else unify(slot.type, actual, a.value)
  }
  for (const param of names)
    if (!bindings.has(param))
      fail(
        call,
        'Cannot infer ' + param + ' for ' + call.name,
        'E0305',
        'Supply a concrete type on the receiving field.'
      )
  return substitute(result)
}
// min, max and clamp work on one number type at a time. They are Int unless
// the context or an argument is a Float. Whole literals adapt to a Float.
function checkNumeric(call, params, infer, hint) {
  let type = hint === 'Float' ? 'Float' : 'Int'
  const seen = []
  const retype = () => params.forEach((p) => (p.type = type))
  retype()
  checkArgs(call, params, (e, expected) => {
    const actual = infer(e, expected)
    if (actual === 'Float' && type === 'Int') {
      type = 'Float'
      retype()
      for (const earlier of seen) {
        if (earlier.k !== 'literal') mixedNumbers(earlier, 'Float', 'Int')
        earlier.type = 'Float'
      }
    } else if (actual === 'Int' && type === 'Float') mixedNumbers(e, 'Float', 'Int')
    seen.push(e)
    return actual
  })
  return type
}
// addDuration and durationBetween work on any value that reads a clock: an
// Instant, a DateTime or a TimeOfDay. The first one given decides which.
const moments = ['Instant', 'DateTime', 'TimeOfDay']
function checkMoment(call, params, infer, result, owned) {
  let type = 'Instant'
  let settled = false
  const reads = params.filter((p) => p.name !== 'duration')
  const retype = () => reads.forEach((p) => (p.type = type))
  retype()
  checkArgs(call, params, (e, expected) => {
    const actual = infer(e, expected)
    if (expected === 'Duration') return actual
    if (!moments.includes(actual) || owned(actual))
      fail(
        e,
        call.name + ' needs an Instant, a DateTime or a TimeOfDay, found ' + actual,
        'E0301',
        actual === 'Date' ? 'For a Date, use addDays or daysBetween.' : undefined
      )
    if (!settled) {
      type = actual
      settled = true
      retype()
    }
    return actual
  })
  return result === 'Duration' ? result : type
}
function mixedNumbers(node, expected, found) {
  fail(
    node,
    `Expected ${expected}, found ${found}`,
    'E0301',
    'Convert an Int with float(n). Convert a Float with round(x), floor(x) or ceil(x).'
  )
}
function boundScope(def) {
  const scope = new Map()
  for (const p of def.params)
    unique(
      scope,
      p,
      outer(p.type) === 'Binding'
        ? { type: inner(p.type), kind: 'binding' }
        : { type: p.type, kind: 'param' }
    )
  return scope
}
// Models have a separate lexical scope. The '$' separator is inaccessible to source.
function expandModels(c, models, scope, infer) {
  const owners = new Map(),
    fields = [],
    actions = [],
    inputs = []
  const params = new Map(scope)
  function walk(x, ref, call, bound = new Set()) {
    if (!x || typeof x !== 'object') return
    // A host operation has its own namespace. Only its arguments can
    // refer to an owned model, even if the operation has the same prefix.
    if (x.k === 'await' && x.value.k === 'call' && !x.value.receiver) {
      for (const arm of x.recover?.arms ?? [])
        walk(arm.body, ref, call, new Set([...bound, ...arm.names]))
      return walk(x.value.args, ref, call, bound)
    }
    if (x.k === 'lambda') {
      const inner = new Set([...bound, ...x.params.map((p) => p.name)])
      walk(x.body, ref, call, inner)
      return
    }
    if (x.k === 'ref' && !bound.has(x.path[0])) x.path = ref(x.path)
    if (x.k === 'call' && !bound.has(x.name.split('.')[0])) x.name = call(x.name)
    for (const child of Object.values(x)) walk(child, ref, call, bound)
  }
  for (const own of c.owns) {
    const m = models.get(own.from)
    if (!m) fail(own, 'Unknown model ' + own.from, 'E0202')
    unique(scope, own, { kind: 'model', type: 'Model' })
    owners.set(own.name, m)
    checkArgs(own, m.params, (e, t) => infer(e, params, 'render', t))
    const qualify = (n) => own.name + '$' + n
    const visible = new Set([...m.params, ...m.fields, ...m.actions].map((d) => d.name))
    for (const p of m.params) {
      const name = qualify(p.name),
        value = own.args.find((a) => a.name === p.name)?.value || p.init
      inputs.push({ name, value })
      scope.set(name, { type: p.type, kind: 'param' })
    }
    for (const d of [...m.fields, ...m.actions]) {
      const copy = structuredClone(d)
      copy.name = qualify(d.name)
      walk(
        copy,
        ([root, ...rest]) => [visible.has(root) ? qualify(root) : root, ...rest],
        (n) => n
      )
      if (d.k) fields.push(copy)
      else actions.push(copy)
    }
  }
  function member(path) {
    const [obj, k, ...rest] = path,
      m = owners.get(obj)
    if (!m) return path
    if (![...m.fields, ...m.actions].some((x) => x.name === k))
      fail(c, 'Unknown model member ' + path.join('.'), 'E0204')
    return [obj + '$' + k, ...rest]
  }
  walk([c.fields, c.actions, c.views], member, (n) => member(n.split('.')).join('.'))
  c.fields.unshift(...fields)
  c.actions.unshift(...actions)
  c.modelInputs = inputs
}
// A source can change shape even when its result type keeps its name.
// Snapshot hydration and shared reads both depend on the complete schema.
function readContract(src, types) {
  const seen = new Set(),
    shapes = []
  function collect(t) {
    if (seen.has(t)) return
    seen.add(t)
    if (inner(t)) collect(inner(t))
    const def = types.get(outer(t))
    if (!def) return
    const fields =
      def.params?.map((p) => [p.name, p.type]) ?? def.variants.map((v) => [v.name, ...v.types])
    shapes.push([def.name, def.param, fields])
    for (const [, ...fieldTypes] of fields) for (const type of fieldTypes) collect(type)
  }
  const inputs = src.params.map((p) => [p.name, p.type])
  for (const [, type] of inputs) collect(type)
  collect(src.result)
  if (src.failureType) collect(src.failureType)
  return JSON.stringify([inputs, src.result, shapes, ...(src.failureType ? [src.failureType] : [])])
}
// Keep overlapping writes predictable. The runtime owns one optimistic
// layer per invocation and can reconcile each local field independently.
export const hostOperations = {
  'clock.now': { effect: 'Time', result: 'String', params: [] },
  // clock.now keeps returning text under the 1.x contract.
  'clock.instant': { effect: 'Time', result: 'Instant', params: [] },
  'random.int': {
    effect: 'Random',
    result: 'Int',
    params: [
      { name: 'min', type: 'Int' },
      { name: 'max', type: 'Int' }
    ]
  }
}
const foreignEffects = ['Time', 'Random', 'Storage', 'Network', 'Log', 'DOM', 'Foreign']
function prepareJS(ir, verifyJS) {
  const eager = new Set()
  for (const f of ir.functions) {
    const js = f.js
    if (!js) continue
    const file = ir.project?.files.find((unit) => unit.start <= f.at && f.at <= unit.end)?.file
    const dir = file?.slice(0, file.lastIndexOf('/') + 1) ?? ''
    const key = js.specifier.startsWith('./') ? './' + dir + js.specifier.slice(2) : js.specifier
    if (!js.evidence) {
      js.evidence = 'unknown'
      js.effects = ['Foreign']
    }
    if (
      js.evidence === 'declared' &&
      (!js.effects.length ||
        js.effects.some((e, i) => !foreignEffects.includes(e) || js.effects.indexOf(e) !== i))
    )
      fail(
        f,
        'Expected a nonempty set of distinct JavaScript effects',
        'E1902',
        'Use ' + foreignEffects.join(', ') + '. For purity, request pure or explicitly assume pure.'
      )
    if (js.evidence === 'checked' || js.evidence === 'assumed') {
      if (js.async) fail(f, 'A promise-returning import requires an action', 'E1902')
      if (js.evidence === 'checked') {
        if (!verifyJS) fail(f, 'Use the Frame CLI to check a local JavaScript implementation', 'E1903')
        js.plan = verifyJS(f, file)
      } else eager.add(key)
    }
    js.moduleKey = key
  }
  return eager
}
function requirePure(f, node) {
  if (f?.js?.effects.length)
    fail(
      node,
      'Cannot use ' +
        f.js.exportName +
        ' as a pure function. JavaScript effects are ' +
        (f.js.evidence === 'unknown' ? 'unknown' : f.js.effects.join(', ')) +
        '.',
      'E1901',
      'Use try await in a single action. For a pure adapter, request pure or explicitly assume pure after reviewing the module.'
    )
}

// Follow every path through an action. step returns the next state for one
// state and one step. A return ends its path, so later steps never see it.
function followPaths(steps, states, step) {
  for (const [i, s] of steps.entries()) {
    if (s.k === 'return') return new Set()
    if (s.k === 'branch')
      states = new Set([...followPaths(s.yes, states, step), ...followPaths(s.no, states, step)])
    else states = new Set([...states].map((state) => step(state, s, steps[i + 1])))
  }
  return states
}

// An interruptible chain can send reads and publish one final local change.
// Externally visible writes cannot be retracted by aborting a request.
function checkLatest(action, sources) {
  let reads = 0
  for (const s of allSteps(action.steps)) {
    if (['let', 'guard', 'branch', 'return', 'edit'].includes(s.k)) continue
    if (s.k !== 'await' && s.k !== 'parallel')
      fail(s, 'A latest action can only edit state at the end', 'E2202')
    for (const step of s.k === 'parallel' ? s.reads : [s]) {
      const call = step.value
      const decl = call.k === 'call' && !call.receiver && sources.get(call.name)
      if (!decl || decl.mutation || call.name === 'store.write')
        fail(
          call,
          'A latest action can await only a source read',
          'E2201',
          'Use a source for reads. Keep storage, JavaScript calls and server writes in separate actions.'
        )
      reads++
    }
  }
  if (!reads)
    fail(
      action,
      'A latest action needs at least one source read',
      'E2201',
      'Use try await with a source or remove latest.'
    )
  let edit
  followPaths(action.steps, new Set(['reading']), (state, s) => {
    if (s.k === 'edit') {
      edit ??= s
      return 'edited'
    }
    if (state === 'edited' && (s.k === 'await' || s.k === 'parallel'))
      fail(
        edit,
        'A latest action can only edit state at the end',
        'E2202',
        'Another read can follow this edit. Capture values with let and edit after the last read.'
      )
    return state
  })
}
function mutationSteps(action, sources, foreign) {
  const steps = allSteps(action.steps)
  const awaited = steps.filter((s) => s.k === 'await')
  const write = awaited.find((s) => !foreign.has(s) && s.value.name !== 'store.write')
  if (!write) {
    const invalid = steps.find(
      (s) => s.k === 'optimistic' || (s.k === 'await' && s.name && !foreign.has(s))
    )
    if (invalid)
      fail(
        invalid,
        'This step needs a server action call',
        'E1205',
        'Use an optional optimistic block followed by try await and the server action name.'
      )
    return
  }
  const shape = (node, hint) =>
    fail(
      node,
      'A server action needs one write with an optional optimistic block and final edit',
      'E1205',
      hint ??
        'Capture values with let, optionally update state in optimistic, then use try await and an optional edit.'
    )
  for (const s of awaited) {
    const call = s.value
    if (sources.has(call.name) && !sources.get(call.name).mutation && call.name !== 'store.write')
      fail(
        call,
        'Awaited source reads require a latest action',
        'E1204',
        'Use latest action for interruptible reads or declare a resource.'
      )
    if (foreign.has(s) || call.name === 'store.write')
      shape(s, 'Keep storage writes and JavaScript calls in a separate single action.')
    if (call.k !== 'call' || call.receiver || !sources.get(call.name)?.mutation)
      fail(
        call,
        'Expected a server action call' + (call.name ? ', found ' + call.name : ''),
        'E1204',
        'Declare a server action and call it directly with try await.'
      )
  }
  // Different branches can send different writes. Each path sends at most one,
  // because a second write could not be rolled back together with the first.
  followPaths(action.steps, new Set(['start']), (state, s, next) => {
    if (s.k === 'optimistic' || s.k === 'await') {
      if (state === 'sent')
        shape(s, 'Another write has already run on this path. Send one request from each branch.')
      if (state === 'edited')
        shape(s, 'An edit runs before this write. Move that change into optimistic or a final edit.')
    }
    if (s.k === 'optimistic') {
      if (next?.k !== 'await') shape(next ?? s, 'Put try await directly after optimistic.')
      return 'start'
    }
    if (s.k === 'await') return 'sent'
    if (s.k !== 'edit') return state
    // This edit is part of a confirmation on at least one path.
    if (state === 'sent') s.confirms = true
    return state === 'sent' ? 'sent' : 'edited'
  })
  return new Set(awaited)
}
// A name whose own declaration failed has no type. Stop checking whatever uses
// it, without reporting a second problem.
const dependsOn = (node, name) => fail(node, 'Depends on ' + name, 'E_DEPENDS')
function validate(ir, probeAt, verifyJS, editor) {
  // A completion probe needs the first answer. Everything else can continue
  // past a problem to the next independent one.
  const recover = probeAt == null
  const eager = prepareJS(ir, verifyJS)
  let usesRecovery = false,
    usesHost = false,
    effectZone = false,
    usesCallbacks = false,
    owner = null
  const closures = [],
    missingTypes = new Set()
  // A misspelled type is one problem, not one for every value that uses it.
  function relate(e) {
    if (e.code === 'E0301' && [...missingTypes].some((name) => e.message.split(/\W+/).includes(name)))
      e.code = 'E_DEPENDS'
    return e
  }
  function checkReference(f, e) {
    requirePure(f, e)
    if (f?.hostEffects && !effectZone)
      fail(
        e,
        'Function ' + f.name + ' requires ' + f.hostEffects.join(', '),
        'E2101',
        'Use let result = perform helper(...) inside an action. Keep renders and edits pure.'
      )
  }
  let extended = false
  const hasReact = ir.components.some((c) => c.react)
  let composition = hasReact
  const design = designChecker(ir, widgets)
  const globalNames = new Map(
    [
      ...[...dataTypes].filter((name) => !timeTypes.includes(name)),
      ...Object.keys(widgets).filter((name) => !newerWidgets.has(name)),
      ...Object.keys(builtins).filter((name) => !yielding.has(name)),
      'List',
      'Binding',
      'Resource',
      'Style',
      'store.write',
      'store',
      'Action',
      'View',
      'Range'
    ].map((k) => [k, 1])
  )
  const records = new Map(),
    fns = new Map(),
    comps = new Map(),
    sums = new Map(),
    constructors = new Map(),
    models = new Map()
  for (const u of ir.unions) {
    unique(globalNames, u)
    sums.set(u.name, u)
    u.links = []
    for (const v of u.variants) {
      unique(globalNames, v)
      constructors.set(v.name, { u, v })
    }
  }
  for (const [defs, map] of [
    [ir.records, records],
    [ir.functions, fns],
    [ir.components, comps],
    [ir.models, models]
  ]) {
    for (const def of defs) {
      unique(globalNames, def)
      map.set(def.name, def)
      boundScope(def)
      def.links = []
    }
  }
  const types = new Map([...records, ...sums])
  // A program that declares one of these names keeps its own meaning for it,
  // and does without the built-in functions that would return the other one.
  const ownsTimeType = (signature) => timeTypes.some((t) => types.has(t) && signature.includes(t))
  // typeExists recursively enforces the data-only invariant inside lists,
  // records and sum types. A top-level component parameter normally has
  // additional choices such as Paths, Action and Binding.
  const wireData = (t) => (isOptional(t) ? wireData(present(t)) : dataShape(t))
  const dataShape = (t) => basic.includes(t) || outer(t) === 'List' || types.has(outer(t))
  function typeExists(type, node, param = null, container = null) {
    if (callable(type)) {
      if (container) fail(node, 'Functions cannot be stored as data', 'E0311')
      const fn = signature(type)
      for (const t of [...fn.args, fn.result]) typeExists(t, node, param)
      return
    }
    const name = outer(type),
      arg = inner(type)
    if (name === 'Style') {
      if (container || !arg || !Object.hasOwn(widgets, arg))
        fail(node, 'Expected a style for a built-in control, outside stored data', 'E0802')
      return
    }
    if (name === '?') {
      if (callable(arg) || ['?', 'Style', 'Paths'].includes(outer(arg)))
        fail(node, 'Only data can be optional, found ' + arg, 'E0305')
      return typeExists(arg, node, param, container || { links: [] })
    }
    const generic = name === 'List' || sums.get(name)?.param
    if (!dataTypes.has(name) && !types.has(name) && !variables(param).includes(name) && !generic) {
      missingTypes.add(name)
      fail(node, 'Unknown type ' + name, 'E0203')
    }
    if (!!arg !== !!generic) fail(node, 'Wrong number of type arguments for ' + name, 'E0305')
    if (container && type === 'Paths') fail(node, 'Paths cannot be stored inside a data type', 'E0305')
    if (container && types.has(name)) container.links.push(name)
    if (arg) typeExists(arg, node, param, container || { links: [] })
  }
  // An optional component input can be left out, like an optional React prop.
  for (const c of [...ir.components, ...ir.models])
    if (!c.react)
      for (const p of c.params)
        if (isOptional(p.type) && !p.init) p.init = { k: 'literal', at: p.at, type: p.type, value: null }
  const checkSignature = (def) => {
    const seen = new Set()
    for (const p of variables(def.param)) {
      if (globalNames.has(p) || seen.has(p)) fail(def, 'Type parameter conflicts with ' + p, 'E0201')
      seen.add(p)
    }
    for (const v of def.variants || []) for (const t of v.types) typeExists(t, v, def.param, def)
    for (const p of def.params || []) {
      if (comps.has(def.name)) {
        if (def.placement === 'server' && !wireData(p.type))
          fail(
            p,
            'Server component ' + def.name + ' cannot receive ' + p.type,
            'E1103',
            'Use a scalar, record, variant or list. Keep controls and handlers in a client component.'
          )
        if (def.react && (p.name === 'key' || p.name === 'ref'))
          fail(p, 'React reserves the prop ' + p.name, 'E1005')
        if (hasReact && def.name === ir.entry && p.name === 'components')
          fail(p, 'The host supplies React controls through the components prop', 'E1005')
        if (isView(p.type)) {
          if (p.init)
            fail(p, 'A slot cannot have an initializer', 'E1004', 'Use View? for an optional slot.')
          composition = true
          continue
        }
        if (isAction(p.type) && !p.init) {
          if (inner(p.type)) {
            typeExists(inner(p.type), p, null, { links: [] })
            composition = true
          }
          continue
        }
        if (outer(p.type) === 'Binding' && inner(p.type) && !p.init) {
          if (def.react)
            fail(
              p,
              'React controls cannot receive bindings',
              'E1005',
              'Pass a value and an Action<T> callback.'
            )
          typeExists(inner(p.type), p, null, { links: [] })
          continue
        }
      }
      if (callable(p.type) && !fns.has(def.name))
        fail(
          p,
          'Use an Action for component events. Only pure functions take function parameters.',
          'E0311'
        )
      typeExists(p.type, p, def.param, records.has(def.name) ? def : null)
    }
    if (def.result) typeExists(def.result, def, def.param)
    if (comps.has(def.name) || models.has(def.name)) {
      for (const p of def.params)
        if (p.type.includes('Style<'))
          fail(p, 'Pass styles to built-in controls or pure functions', 'E0802')
    }
  }
  const signatures = [...ir.unions, ...ir.records, ...ir.functions, ...ir.components, ...ir.models]
  independent(signatures, checkSignature)
  const sources = new Map(),
    contracts = new Map()
  const checkSource = (src) => {
    unique(globalNames, src)
    sources.set(src.name, src)
    boundScope(src)
    if (src.mutation) {
      for (const p of src.params)
        if (!wireData(p.type)) fail(p, 'A server action requires data inputs, found ' + p.type, 'E1201')
      if (!wireData(src.result))
        fail(src, 'A server action must return data, found ' + src.result, 'E1201')
    }
    for (const p of src.params) typeExists(p.type, p, null, { links: [] })
    typeExists(src.result, src, null, { links: [] })
    if (src.failureType) {
      if (!sums.has(outer(src.failureType)) || src.placement === 'server')
        fail(src, 'Declare a variant failure type on a client source or server action', 'E2401')
      typeExists(src.failureType, src, null, { links: [] })
    }
  }
  independent(ir.sources, checkSource)
  // Resolve invalidations after collecting signatures so forward references
  // work. The browser must never receive a private source identifier.
  for (const src of ir.sources)
    if (src.mutation) {
      const seen = new Set()
      for (const [i, name] of src.invalidates.entries()) {
        const read = sources.get(name)
        const site = src.invalidationSites?.[i] ?? src
        if (!read || read.mutation || read.placement === 'server')
          fail(
            site,
            'Expected a public source to invalidate, found ' + name,
            'E1202',
            'Use the name of a source available to the client.'
          )
        if (seen.has(name)) fail(site, 'Repeated invalidation of ' + name, 'E1202')
        seen.add(name)
      }
      delete src.invalidationSites
    }
  function checkMatch(e, scope, phase, view, hint, failureType) {
    const type = failureType ?? infer(e.value, scope, phase),
      sum = outer(type) === 'Resource' ? resourceType : sums.get(outer(type))
    if (!sum) fail(e, 'match needs a variant type, found ' + type, 'E0603')
    const remaining = new Map(sum.variants.map((v) => [v.name, v]))
    let result = hint?.includes(unknown) ? undefined : hint
    // A bare none takes its type from the other cases, so look at it last.
    const arms =
      view || hint ? e.arms : [...e.arms].sort((a, b) => isNone(a.body, scope) - isNone(b.body, scope))
    for (const a of arms) {
      const v = remaining.get(a.name)
      if (!v) fail(a, 'Unknown or repeated case ' + a.name + ' in ' + type, 'E0603')
      remaining.delete(a.name)
      if (v.types.length !== a.names.length)
        fail(a, a.name + ' expects ' + v.types.length + ' bindings', 'E0603')
      const block = new Scope(scope)
      a.names.forEach((name, i) =>
        unique(
          block,
          { name, at: a.at },
          { kind: 'local', type: applyType(v.types[i], sum.param, inner(type)) }
        )
      )
      if (view) views(a.body, block)
      else if (a.fail) expect(a.body, infer(a.body, block, phase, 'String'), 'String')
      else {
        const actual = infer(a.body, block, phase, result ?? hint)
        result = (!hint && result && join(result, actual)) || (result ?? actual)
        expect(a.body, actual, result)
        if (isAction(actual) || actual.startsWith('Binding<'))
          fail(e, 'Match on data or views, not callbacks or bindings', 'E0603')
      }
    }
    if (remaining.size)
      fail(
        e,
        'Missing case ' + [...remaining.keys()].join(', '),
        'E0604',
        'Handle every case of ' + type + '.'
      )
    return result
  }
  // Preserve a writable root only for operations that retain each input row.
  // The key is resolved against the current source at write time.
  function rowSource(e, scope) {
    if (e.k === 'ref') {
      const b = scope.get(e.path[0])
      if (['state', 'binding'].includes(b?.kind)) return e.path
      if (e.path.length === 1) return b?.source
    }
    if (e.target === 'builtin' && ['filter', 'sortBy', 'rotate', 'reverse'].includes(e.name))
      return rowSource(e.args[0].value, scope)
    if (e.k === 'match') {
      const paths = e.arms.map((a) => rowSource(a.body, scope))
      if (paths[0] && paths.every((x) => x?.join('.') === paths[0].join('.'))) return paths[0]
    }
    if (e.k === 'choose') {
      const yes = rowSource(e.yes, scope),
        no = rowSource(e.no, scope)
      if (yes && no?.join('.') === yes.join('.')) return yes
    }
    if (e.k === 'cases') {
      const paths = [...e.arms.map((a) => a.body), e.no].map((x) => rowSource(x, scope))
      if (paths[0] && paths.every((x) => x?.join('.') === paths[0].join('.'))) return paths[0]
    }
    return null
  }
  // if let tests an optional value and names it inside the first branch.
  function condition(node, scope, phase) {
    const type = infer(node.test, scope, phase)
    const block = new Scope(scope)
    if (!node.capture) expect(node.test, type, 'Bool')
    else {
      if (!isOptional(type))
        fail(node.test, 'if let needs a value that can be missing, found ' + type, 'E0301')
      unique(block, { ...node, name: node.capture }, { type: present(type), kind: 'local' })
    }
    return block
  }
  const isNone = (e, scope) =>
    e.k === 'ref' && e.path.length === 1 && e.path[0] === 'none' && !scope.has('none')
  const arithmeticOps = ['+', '-', '*', '/']
  // What an operator's own hint says about the value on its left.
  const leftHint = (op, hint) =>
    op === '??' ? hint && optional(hint) : arithmeticOps.includes(op) && hint === 'Float' ? hint : undefined
  // One operator. A chain hands in the type of everything before the operator
  // as known, since it has already worked that out.
  function operator(e, scope, phase, hint, known) {
    const sub = (x, t) => infer(x, scope, phase, t)
    const op = e.op,
      arithmetic = arithmeticOps.includes(op)
    if (op === '??') {
      const a = known ?? sub(e.a, hint && optional(hint))
      if (!isOptional(a))
        fail(
          e.a,
          '?? needs a value that can be missing, found ' + a,
          'E0301',
          'Remove the fallback.'
        )
      const b = sub(e.b, isOptional(hint) ? hint : present(a))
      expect(e.b, b, a)
      e.type = b
      return
    }
    const equality = op === '==' || op === '!='
    let a, b
    if (isNone(e.a, scope)) {
      b = sub(e.b)
      a = sub(e.a, b)
    } else {
      a = known ?? sub(e.a, leftHint(op, hint))
      b = sub(e.b, a)
    }
    if (equality && a !== b && join(a, b)) a = b = join(a, b)
    if (!equality && isOptional(a))
      fail(e.a, 'Expected a present value, found ' + a, 'E0301', missingHint)
    const temporal = timeTypes.includes(a) && !types.has(a)
    // A Duration is scaled by an Int, and two of them divide to a count.
    const span = (t) => t === 'Duration' && !types.has('Duration')
    if ((op === '*' || op === '/') && (span(a) || span(b))) {
      if (span(a) && span(b) && op === '/') {
        e.type = 'Int'
        e.float = 'count'
      } else if ((span(a) && b === 'Int') || (op === '*' && a === 'Int' && span(b))) {
        e.type = 'Duration'
        e.float = 'span'
      } else
        fail(
          e,
          op === '*' ? 'A Duration multiplies by an Int' : 'A Duration divides by an Int or a Duration',
          'E0301'
        )
      return
    }
    // Adding a Duration to a date or a time is a function, which says so.
    if (temporal && !span(a) && span(b) && ['+', '-'].includes(op))
      fail(e, 'Arithmetic does not apply to ' + a, 'E0301', timeMaths[a])
    if (a === 'Int' && b === 'Float' && e.a.k === 'literal') a = e.a.type = 'Float'
    if ((a === 'Int' && b === 'Float') || (a === 'Float' && b === 'Int')) mixedNumbers(e.b, a, b)
    expect(e.b, b, a)
    if (['==', '!='].includes(op)) {
      if (!(
        basic.includes(present(a)) ||
        types.has(outer(present(a))) ||
        outer(present(a)) === 'List' ||
        variables(owner?.param).includes(present(a))
      ))
        fail(e, 'Cannot compare ' + a)
      e.type = 'Bool'
    } else if (op === '||' || op === '&&') {
      expect(e.a, a, 'Bool')
      e.type = 'Bool'
    } else if (a === 'Duration' && temporal && ['+', '-'].includes(op)) {
      // Whole milliseconds, kept within what a number holds exactly.
      e.type = 'Duration'
      e.float = 'span'
    } else if (temporal) {
      if (!['<', '>', '<=', '>='].includes(op))
        fail(
          e,
          'Arithmetic does not apply to ' + a,
          'E0301',
          timeMaths[a]
        )
      e.type = 'Bool'
    } else if (op === '+' && a === 'String') e.type = 'String'
    else if (a === 'Length' && ['+', '-'].includes(op)) e.type = 'Length'
    else if (a === 'Float') {
      if (op === '%' || op === '..')
        fail(
          e,
          (op === '%' ? 'Remainder' : 'A range') + ' needs Int values',
          'E0301',
          'Use round(x) first.'
        )
      e.type = arithmetic ? 'Float' : 'Bool'
      if (arithmetic) e.float = true
    } else {
      expect(e.a, a, 'Int')
      e.type = op === '..' ? 'Range' : ['<', '>', '<=', '>='].includes(op) ? 'Bool' : 'Int'
    }
  }
  // A run of operators. The hint travels from the last operator back to the
  // first, then the types are worked out from the first to the last. Neither
  // walk calls itself, so a chain can be any length. This and the text match
  // below are kept out of infer, whose every local is paid for at each level
  // of nested code.
  function chainType(e, scope, phase, hint) {
    const { links } = e
    const hints = Array(links.length)
    let h = hint
    for (let i = links.length - 1; i >= 0; i--) {
      hints[i] = h
      h = leftHint(links[i].op, h)
      if (i && isOptional(h) && links[i - 1].op !== '??') h = present(h)
    }
    let left = e.first,
      known
    for (let i = 0; i < links.length; i++) {
      const link = links[i]
      const step = { k: 'binary', at: link.at, op: link.op, a: left, b: link.b }
      operator(step, scope, phase, hints[i], known)
      link.type = known = step.type
      if (step.float !== undefined) link.float = step.float
      // Stands for everything so far, where a message points at it.
      left = { k: 'chain', at: link.at, type: known }
    }
    e.type = known
  }
  // A text match for a value. The subject is checked once, the way its first
  // test used to be. The cases then follow the rules of an if value with else
  // if arms, without one arm holding the next.
  function casesType(e, scope, phase, hint) {
    const sub = (x, t) => infer(x, scope, phase, t)
    const { arms } = e
    const test = {
      k: 'binary',
      at: e.at,
      op: '==',
      a: e.value,
      b: { k: 'format', at: e.at, parts: [arms[0].text] }
    }
    expect(test, sub(test), 'Bool')
    const found = Array(arms.length)
    let h = hint
    for (let i = 0; i < arms.length; i++) {
      if (isNone(arms[i].body, scope) && !h) continue
      found[i] = sub(arms[i].body, h)
      h ??= found[i]
    }
    let no = sub(e.no, h),
      after = e.no
    for (let i = arms.length - 1; i >= 0; i--) {
      const arm = arms[i]
      let yes = found[i] ?? sub(arm.body, no)
      // Match arithmetic, where a whole literal adapts to a Float.
      if (yes === 'Int' && no === 'Float' && arm.body.k === 'literal') yes = arm.body.type = 'Float'
      const type = join(yes, no)
      if (!type)
        fail(
          after,
          'Both branches of an if value need one type. Expected ' + yes + ', found ' + no,
          'E0301'
        )
      if (isAction(yes) || yes.startsWith('Binding<'))
        fail(arm, 'Choose between data or views, not callbacks or bindings', 'E0605')
      no = type
      after = arm
    }
    e.type = no
  }
  function infer(e, scope, phase = 'render', hint) {
    if (isNone(e, scope) && !constructors.has('none') && !fns.has('none')) {
      if (!hint || hint.includes(unknown) || isAction(hint) || hint.startsWith('Binding<'))
        fail(
          e,
          'Cannot infer the type of none',
          'E0305',
          'Add an annotation, such as state choice: Int? = none.'
        )
      delete e.path
      return Object.assign(e, { k: 'literal', value: null, type: optional(hint) }).type
    }
    if (
      isOptional(hint) &&
      !['choose', 'cases', 'match', 'call'].includes(e.k) &&
      !(e.k === 'binary' && e.op === '??') &&
      !(e.k === 'chain' && e.links.at(-1).op === '??')
    )
      hint = present(hint)
    const sub = (x, t) => infer(x, scope, phase, t)
    switch (e.k) {
      case 'styleToken':
        break
      case 'style':
        return design.literal(e, hint && outer(hint) === 'Style' ? inner(hint) : null, sub)
      case 'perform': {
        if (!effectZone)
          fail(e, 'A host read requires an action capture or an effect declaration', 'E2101')
        if (!Object.hasOwn(hostOperations, e.name)) fail(e, 'Unknown host operation ' + e.name, 'E2001')
        const def = hostOperations[e.name]
        if (timeTypes.includes(def.result) && types.has(def.result))
          fail(e, `${e.name} is not available beside a project's own ${def.result} type`, 'E2001')
        e.effect = def.effect
        // Inputs to a single primitive operation are pure.
        effectZone = false
        checkArgs(e, def.params, sub)
        effectZone = true
        const [min, max] = e.args.map((a) => a.value)
        if (min?.k === 'literal' && max?.k === 'literal' && min.value > max.value)
          fail(e, 'random.int needs min <= max', 'E2002')
        e.type = def.result
        break
      }
      case 'function': // Already resolved in a model before expansion.
        checkReference(fns.get(e.name), e)
        break
      case 'lambda': {
        const expected = signature(hint)
        if (expected && expected.args.length !== e.params.length)
          fail(
            e,
            'Expected ' + expected.args.length + ' callback parameters, found ' + e.params.length,
            'E0310'
          )
        const args = new Map(),
          block = new Scope(scope)
        for (const [i, p] of e.params.entries()) {
          const t = expected?.args[i]
          const known = t && !t.includes(unknown)
          if (!p.type && !known)
            fail(
              p,
              'Cannot infer the type of ' + p.name,
              'E0310',
              'Give the parameter a type, e.g. (x: Int) => x + 1.'
            )
          p.type ??= t
          if (known) expect(p, p.type, t)
          typeExists(p.type, p, owner?.param)
          unique(args, p, { type: p.type, kind: 'local' })
          block.set(p.name, args.get(p.name))
        }
        const closure = { scope, captures: new Map() }
        closures.push(closure)
        const target = expected?.result
        const output = infer(e.body, block, phase, target?.includes(unknown) ? undefined : target)
        closures.pop()
        const exact = target && !target.includes(unknown)
        if (exact) expect(e.body, output, target)
        e.captures = [...closure.captures.values()]
        e.type = fnType(
          e.params.map((p) => p.type),
          exact ? target : output
        )
        typeExists(e.type, e, owner?.param)
        break
      }
      case 'project': {
        const type = sub(e.base)
        const field = records.get(type)?.params.find((p) => p.name === e.field)
        if (!field)
          fail(e, `${type} has no field '${e.field}'`, 'E0204', isOptional(type) ? missingHint : '')
        e.type = field.type
        extended = true
        break
      }
      case 'invoke': {
        const type = sub(e.callee)
        const fn = signature(type)
        if (!fn) fail(e, 'Cannot call ' + type, 'E0310')
        checkArgs(
          e,
          fn.args.map((type, i) => ({ type, name: 'arg' + i })),
          sub
        )
        e.type = fn.result
        break
      }
      case 'match':
        e.type = checkMatch(e, scope, phase, false, hint)
        break
      case 'choose': {
        const block = condition(e, scope, phase)
        let yes, no
        const first = (h) => infer(e.yes, block, phase, h)
        if (isNone(e.yes, block) && !hint) {
          no = sub(e.no)
          yes = first(no)
        } else {
          yes = first(hint)
          no = sub(e.no, hint ?? yes)
        }
        // Match arithmetic, where a whole literal adapts to a Float.
        if (yes === 'Int' && no === 'Float' && e.yes.k === 'literal') yes = e.yes.type = 'Float'
        e.type = join(yes, no)
        if (!e.type)
          fail(
            e.no,
            'Both branches of an if value need one type. Expected ' + yes + ', found ' + no,
            'E0301'
          )
        if (isAction(yes) || yes.startsWith('Binding<'))
          fail(e, 'Choose between data or views, not callbacks or bindings', 'E0605')
        break
      }
      case 'cases':
        casesType(e, scope, phase, hint)
        break
      case 'list': {
        if (hint && outer(hint) === 'Style') {
          for (const item of e.items) expect(item, sub(item, hint), hint)
          e.k = 'styleList'
          e.type = hint
          break
        }
        let type = hint && outer(hint) === 'List' ? inner(hint) : null
        const given = !!type
        for (const x of e.items) {
          const actual = sub(x, type)
          type = (type && !given && join(type, actual)) || (type ?? actual)
          expect(x, actual, type)
        }
        if (!type) fail(e, 'Cannot infer an empty list', 'E0305', 'Add an annotation such as List<Int>.')
        typeExists(type, e, owner?.param, { links: [] })
        e.type = 'List<' + type + '>'
        break
      }
      case 'literal':
        if (e.value === null) break
        if (e.type === 'Duration' && types.has('Duration'))
          fail(e, "A written duration is not available beside a project's own Duration type", 'E0301')
        // A whole-number literal can stand where a Float is expected.
        if (hint === 'Float' && e.type === 'Int') e.type = 'Float'
        break
      case 'format':
        for (const part of e.parts)
          if (typeof part !== 'string') {
            const t = sub(part)
            const temporal = timeTypes.includes(t) && !types.has(t)
            // A project's own Date is a record, so it is rejected here as well.
            if (!basic.includes(t) || timeTypes.includes(t))
              fail(
                part,
                'Only scalar values can be interpolated',
                'E0304',
                isOptional(t) ? missingHint : temporal ? `Use ${timeText[t]}.` : ''
              )
          }
        e.type = 'String'
        break
      case 'ref': {
        const [root, ...fields] = e.path
        const b = scope.get(root)
        if (b?.kind === 'joining')
          fail(
            e,
            root + ' is unavailable until the parallel block finishes',
            'E2303',
            'Move the dependent read after the block, or await ' + root + ' before it.'
          )
        if (!b && !fields.length && fns.has(root)) {
          const f = fns.get(root)
          checkReference(f, e)
          if (owner?.result) owner.links.push(root)
          if (f.namedStyle) {
            Object.assign(e, { k: 'call', target: 'fn', name: root, args: [], type: f.result })
            delete e.path
            break
          }
          let type = fnType(
            f.params.map((p) => p.type),
            f.result
          )
          if (f.param) {
            const expected = signature(hint)
            if (!expected || expected.args.some((t) => t.includes(unknown)))
              fail(
                e,
                'Cannot infer the input types for ' + root,
                'E0310',
                'Add a function type annotation or wrap it in a lambda.'
              )
            const args = expected.args.map((type) => ({
              at: e.at,
              implicit: true,
              value: { at: e.at, type }
            }))
            const result = checkArgs({ at: e.at, name: root, args }, f.params, (x) => x.type, {
              param: f.param,
              result: f.result,
              hint: expected.result
            })
            type = fnType(expected.args, result)
          }
          Object.assign(e, { k: 'function', name: root, type })
          delete e.path
          break
        }
        if (!b && !fields.length && constructors.has(root)) {
          delete e.path
          Object.assign(e, { k: 'call', args: [], name: root })
          return sub(e, hint)
        }
        if (!b) fail(e, 'Unknown name ' + root, 'E0202')
        if (b.kind === 'broken') dependsOn(e, root)
        if (
          phase === 'resumed' &&
          ['state', 'let', 'param', 'binding', 'action', 'resource'].includes(b.kind)
        )
          fail(
            e,
            'Ambiguous read of ' + root + ' after await',
            'E0521',
            'Capture its value before await or read current state inside edit.'
          )
        if (phase === 'edit' && ['let', 'resource'].includes(b.kind))
          fail(
            e,
            'Derived value ' + root + ' cannot be read during edit',
            'E0410',
            'Refer to the state directly or call a pure function.'
          )
        if (b.kind === 'action' && fields[0] === 'cancel') {
          if (
            !b.decl?.latest ||
            fields.length !== 1 ||
            phase !== 'view' ||
            hint !== 'Action' ||
            closures.length
          )
            fail(e, 'Use .cancel as an event on a latest action', 'E2203')
          e.type = 'Action'
          e.target = 'cancel'
          break
        }
        if (b.kind === 'resource' && fields.length) {
          if (fields.length === 1 && ['refreshing', 'refreshError'].includes(fields[0])) {
            if (owner?.placement === 'server')
              fail(e, 'Refresh status belongs to a client resource', 'E0704')
            usesRecovery = true
            b.resource.observeStatus = true
            e.type = fields[0] === 'refreshing' ? 'Bool' : optional('String')
            for (const closure of closures)
              if (closure.scope.get(root) === b) closure.captures.set(e.path.join('.'), e.path)
            break
          }
          if (fields.length !== 1 || fields[0] !== 'retry')
            fail(e, 'Read ' + root + ' with match, or use ' + root + '.retry as an event', 'E0704')
          if (phase !== 'view' || hint !== 'Action' || closures.length)
            fail(e, 'Retry needs an event input such as onPress', 'E0704')
          e.type = 'Action'
          e.target = 'retry'
          break
        }
        if (isView(b.type))
          fail(e, 'A slot cannot be used as data', 'E1004', 'Render slot ' + root + ' in a view.')
        if (callable(hint) && isAction(b.type) && !fields.length)
          fail(
            e,
            'An action cannot be a pure callback',
            'E0414',
            'Use a pure fn or a lambda without effects.'
          )
        if (b.decl?.params.length && !fields.length) {
          // A bare action is a handler, not a call. Preserve the actual payload
          // type for diagnostics if it differs from the requested signature.
          if (phase !== 'view' || !hint?.startsWith('Action<') || b.decl.params.length !== 1)
            fail(e, 'Supply arguments to ' + root, 'E0302')
          e.origin = b.kind
          e.type = 'Action<' + b.decl.params[0].type + '>'
          break
        }
        for (const closure of closures)
          if (closure.scope.get(root) === b) closure.captures.set(e.path.join('.'), e.path)
        e.origin = b.kind
        let t = b.type
        for (const field of fields) {
          const next =
            t === 'Action' && b.kind === 'action'
              ? field === 'pending'
                ? 'Bool'
                : field === 'error'
                  ? optional('String')
                  : null
              : records.get(t)?.params.find((p) => p.name === field)?.type
          if (!next) fail(e, `${t} has no field '${field}'`, 'E0204', isOptional(t) ? missingHint : '')
          t = next
        }
        e.type = t
        break
      }
      case 'bind': {
        const t = sub(e.ref)
        const [root, field] = e.ref.path
        const row = scope.get(root)?.row
        if (
          phase !== 'view' ||
          closures.length ||
          (!row && !['state', 'binding'].includes(e.ref.origin))
        )
          fail(e, 'Only writable state can be bound to a control', 'E0402')
        if (row) {
          if (!row.source)
            fail(
              e,
              'Cannot bind a computed row',
              'E0402',
              'Use a state list, filter or sortBy. A mapped row has no writable source.'
            )
          if (!row.field || !field || field === row.field)
            fail(
              e,
              'Bind a non-key field of a row keyed by a stable field',
              'E0402',
              'Use key ' + root + '.id and bind ' + root + '.title.'
            )
          row.loop.binding = { source: row.source, field: row.field }
          e.row = row.loop.binding
        }
        e.type = `Binding<${t}>`
        break
      }
      case 'unary': {
        const operand = sub(e.a, hint === 'Float' ? hint : undefined)
        // A duration is a plain number of milliseconds and can be negative.
        const span = operand === 'Duration' && !types.has('Duration')
        e.type = e.op === '!' ? 'Bool' : operand === 'Float' || span ? operand : 'Int'
        if (e.type !== 'Bool' && e.type !== 'Int') e.float = true
        expect(e.a, operand, e.type)
        break
      }
      case 'binary':
        operator(e, scope, phase, hint)
        break
      case 'chain':
        chainType(e, scope, phase, hint)
        break
      case 'call': {
        if (sources.get(e.name)?.mutation)
          fail(
            e,
            'Server action ' + e.name + ' must be awaited in an action',
            'E1203',
            'Use try await ' + e.name + '(...) in the action body.'
          )
        if (sources.has(e.name))
          fail(
            e,
            'Source reads require a resource or a latest action',
            'E0703',
            'Declare a resource or use try await ' + e.name + '(...) inside a latest action.'
          )
        if (e.name === 'store.write')
          fail(
            e,
            'Storage access requires an action',
            'E0412',
            'Use try await store.write(value) outside edit and view.'
          )
        // Preserve qualified sources, storage calls and flattened model actions.
        // A remaining dotted call has an implicit first argument. Lower it once
        // before checking so every backend sees the ordinary call representation.
        let receiver = e.receiver
        const chainSpelling = e.chainSpelling
        delete e.chainSpelling
        if (!receiver && e.name.includes('.')) {
          const path = e.name.split('.')
          e.name = path.pop()
          receiver = { k: 'ref', path, at: e.at }
          e.at = e.methodAt ?? e.at
        }
        delete e.methodAt
        delete e.receiver
        const binding = scope.get(e.name)
        if (receiver) {
          if (probeAt != null && e.at === probeAt) {
            const probe = new FrameError('E_PROBE', 'Completion probe', e.at)
            probe.receiverType = sub(receiver)
            probe.locals = [...scope].map(([name, b]) => ({ name, type: b.type, kind: b.kind }))
            probe.functions = ir.functions
            throw probe
          }
          if (e.name === 'with' && !fns.has('with') && !callable(binding?.type)) {
            const type = sub(receiver)
            const record = records.get(type)
            if (!record)
              fail(
                e,
                'with copies a record, found ' + type,
                'E0313',
                isOptional(type) ? missingHint : 'Call it on a record value.'
              )
            if (!e.args.length || e.args.some((a) => !a.name))
              fail(e, 'Name the fields to change', 'E0302', 'Write item.with(done: true).')
            checkArgs(
              e,
              record.params.map((p) => ({ ...p, optional: true })),
              sub
            )
            Object.assign(e, { k: 'with', base: receiver, type })
            break
          }
          const isFn = Object.hasOwn(builtins, e.name) || fns.has(e.name)
          if (isAction(binding?.type) || (callable(binding?.type) && isFn))
            fail(
              e,
              'Ambiguous chain target ' + e.name,
              'E0314',
              'Use an explicit call or rename the local binding.'
            )
          if (!isFn && !callable(binding?.type)) {
            sub(receiver)
            fail(
              e,
              'Unknown chain function ' + e.name,
              'E0313',
              'Chain a pure function with the receiver as its first argument.'
            )
          }
          if (fns.get(e.name)?.params.length === 0 || signature(binding?.type)?.args.length === 0)
            fail(e, 'A chained function needs a first parameter', 'E0313')
          e.args.unshift({ at: receiver.at, name: null, value: receiver })
        }
        if (callable(binding?.type)) {
          e.k = 'invoke'
          e.callee = { k: 'ref', path: [e.name], at: e.at }
          return sub(e, hint)
        }
        if (isAction(binding?.type)) {
          if (closures.length) fail(e, 'An action cannot run inside a pure callback', 'E0414')
          if (phase !== 'view' || hint !== 'Action')
            fail(
              e,
              'An action call needs an event input',
              'E0414',
              hint?.startsWith('Action<')
                ? 'Pass the action name without calling it.'
                : 'Use an event input such as onPress.'
            )
          const payload = inner(binding.type)
          const params = binding.decl?.params ?? (payload ? [{ name: 'value', type: payload }] : [])
          checkArgs(e, params, sub)
          e.target = 'event'
          e.type = 'Action'
          break
        }
        const item = constructors.get(e.name)
        let def
        if (item) {
          const { u, v } = item
          def = {
            param: u.param,
            result: u.param ? u.name + '<' + u.param + '>' : u.name,
            params: v.types.map((type, i) => ({ type, name: 'value' + i }))
          }
          e.target = 'variant'
        } else if (
          Object.hasOwn(builtins, e.name) &&
          !ownsTimeType([...builtins[e.name].args, builtins[e.name].result].join()) &&
          (e.builtin || !(yielding.has(e.name) && (fns.has(e.name) || records.has(e.name))))
        ) {
          // Pass a position only to a callback that declares one, so every other
          // callback is called exactly as before.
          const sig = e.name === 'map' && callbackSize(e, scope) > 1 ? indexedMap : builtins[e.name]
          def = {
            ...sig,
            params: sig.args.map((s) => {
              const [name, t] = s.split(':')
              return {
                name,
                type: t.replace('?', ''),
                optional: t.endsWith('?'),
                ...(name === 'locale' && { positional: false })
              }
            })
          }
          e.target = 'builtin'
        } else {
          const f = fns.get(e.name)
          checkReference(f, e)
          def = f || records.get(e.name)
          if (!def) fail(e, 'Unknown function or record ' + e.name, 'E0202')
          if (f && owner?.result) owner.links.push(f.name)
          e.target = f ? 'fn' : 'record'
        }
        const numeric = e.target === 'builtin' && ['min', 'max', 'clamp'].includes(e.name)
        if (numeric) e.type = checkNumeric(e, def.params, sub, hint)
        else if (e.target === 'builtin' && builtins[e.name].moments)
          e.type = checkMoment(e, def.params, sub, def.result, (t) => types.has(t))
        else
          e.type = checkArgs(e, def.params, sub, {
            param: def.param,
            result: def.result || def.name,
            hint,
            mapCallback: e.target === 'builtin' && e.name === 'map'
          })
        // A sum is of whole numbers or of decimals, and adds as + does.
        if (e.target === 'builtin' && e.name === 'sum') {
          if (e.type !== 'Int' && e.type !== 'Float')
            fail(e.args[0], 'sum adds a List<Int> or a List<Float>, found List<' + e.type + '>', 'E0301')
          if (e.type === 'Float') e.float = true
        }
        if (
          receiver &&
          records.get(receiver.type)?.params.some((p) => p.name === (chainSpelling ?? e.name))
        )
          fail(
            e,
            'Ambiguous field and chain function ' + (chainSpelling ?? e.name),
            'E0314',
            'Use ' + e.name + '(value) to call the function.'
          )
        if (def.param) {
          typeExists(e.type, e, owner?.param)
          for (const a of e.args)
            typeExists(a.value.type, a, owner?.param, callable(a.value.type) ? null : { links: [] })
        }
        if (
          e.target === 'builtin' &&
          e.name === 'sortBy' &&
          !['String', 'Int', 'Float', ...timeTypes.filter((t) => !types.has(t))].includes(
            signature(e.args[1].value.type).result
          )
        )
          fail(e.args[1], 'sortBy requires a String, Int, Float, date or time key', 'E0312')
        if (e.target === 'builtin' && e.name === 'sortBy' && e.args[2]) checkLocale(e)
        if (e.target === 'builtin' && Object.hasOwn(numberStyles, e.name)) checkNumberText(e)
        if (e.target === 'builtin' && e.name === 'lookup') {
          const key = e.args[1].value
          if (!['String', 'Int'].includes(signature(key.type).result))
            fail(e.args[1], 'lookup requires a String or Int key', 'E0312')
          // The index is kept with the list, so its key can only read the item.
          if (key.captures?.length)
            fail(
              e.args[1],
              'A lookup key can only read its item',
              'E0312',
              'Use find for other conditions.'
            )
        }
        break
      }
      default:
        fail(e, 'Unknown expression')
    }
    return e.type
  }
  // The rules for each language are part of the program, so its name has to be
  // known while compiling. Regions such as en-US share their language's order.
  // How a language writes a number is part of the program, so the language,
  // the currency and the number of decimals are written in it.
  function checkNumberText(call) {
    const [value, ...rest] = call.args
    if (!['Int', 'Float'].includes(value.value.type))
      fail(value, call.name + ' writes an Int or a Float, found ' + value.value.type, 'E0301')
    const style = numberStyles[call.name]
    const names = builtins[call.name].args.slice(1).map((a) => a.split(':')[0])
    const given = Object.fromEntries(rest.map((a, i) => [a.name ?? names[i], a]))
    const quoted = (a) =>
      a.value.k === 'format' && a.value.parts.every((p) => typeof p === 'string')
        ? a.value.parts.join('')
        : null
    let decimals
    if (given.decimals) {
      decimals = given.decimals.value.k === 'literal' ? given.decimals.value.value : null
      if (!Number.isInteger(decimals) || decimals < 0 || decimals > 20)
        fail(given.decimals, 'decimals must be written as a whole number from 0 to 20', 'E0312')
    } else if (style === 'decimal') decimals = value.value.type === 'Int' ? 0 : 2
    else if (style === 'percent') decimals = 0
    let currency
    if (style === 'currency') {
      currency = quoted(given.currency)
      if (!currency || !/^[A-Z]{3}$/.test(currency))
        fail(given.currency, 'Write the currency as its three-letter code, such as "USD"', 'E0312')
    }
    let locale = 'en-US'
    if (given.locale) {
      locale = quoted(given.locale)
      if (!locale)
        fail(given.locale, 'locale needs a quoted language', 'E0312', 'Write the language, as in locale: "en-US".')
    }
    const rules = numberFormat(locale, style, decimals, currency)
    if (!rules) fail(given.locale ?? call, 'Unsupported language ' + locale, 'E0312')
    call.number = rules
    call.args = [value]
  }
  function checkLocale(call) {
    const [, key, { value }] = call.args
    const name =
      value.k === 'format' && value.parts.every((p) => typeof p === 'string') && value.parts.join('')
    if (!name)
      fail(value, 'locale needs a quoted language', 'E0312', 'Write the language, as in locale: "en".')
    if (!sortLanguages.includes(name)) {
      const near = /^zh-(TW|HK|MO)$/i.test(name) ? 'zh-Hant' : name.split('-')[0].toLowerCase()
      fail(
        value,
        'Unsupported sort language ' + name,
        'E0312',
        sortLanguages.includes(near)
          ? 'Use locale: "' + near + '".'
          : 'Supported languages: ' + sortLanguages.join(', ') + '.'
      )
    }
    if (signature(key.value.type).result !== 'String')
      fail(call.args[2], 'A locale applies to a String key', 'E0312')
    call.locale = name
  }
  // Supply contextual types for lambdas and generic function references. For
  // computed callbacks, declared return types and branches supply the same
  // arity hint; checkArgs always verifies the actual inferred callable type.
  function callbackSize(call, scope) {
    const value = (call.args.find((a) => a.name === 'transform') ?? call.args[1])?.value
    function typeOfRef(node) {
      if (node?.k === 'function') {
        const f = fns.get(node.name)
        return (
          f &&
          fnType(
            f.params.map((p) => p.type),
            f.result
          )
        )
      }
      if (node?.k !== 'ref' || node.path.length !== 1) return
      const local = scope.get(node.path[0])
      if (local) return local.type
      const f = fns.get(node.path[0])
      return (
        f &&
        fnType(
          f.params.map((p) => p.type),
          f.result
        )
      )
    }
    function size(node) {
      if (!node) return
      if (node.k === 'lambda') return node.params.length
      if (node.k === 'choose') return size(node.yes) ?? size(node.no)
      if (node.k === 'cases')
        return [...node.arms.map((a) => a.body), node.no].map(size).find((n) => n != null)
      if (node.k === 'match') return node.arms.map((a) => size(a.body)).find((n) => n != null)
      if (node.k === 'call') {
        const local = scope.get(node.name)
        const f = fns.get(node.name)
        const result = local ? signature(local.type)?.result : f?.result
        const arity = signature(result)?.args.length
        if (arity != null) return arity
        // A generic identity-like function can return one of its arguments.
        if (!local && f && variables(f.param).includes(result)) {
          const i = f.params.findIndex((p) => p.type === result)
          if (i >= 0) {
            const argument =
              node.args.find((a) => a.name === f.params[i].name) ??
              (node.receiver && i === 0
                ? { value: node.receiver }
                : node.args[i - (node.receiver ? 1 : 0)])
            return size(argument?.value)
          }
        }
      }
      if (node.k === 'invoke') return signature(signature(typeOfRef(node.callee))?.result)?.args.length
      return signature(typeOfRef(node))?.args.length
    }
    return size(value) ?? 1
  }
  // Group content at the call site. Only a direct named block supplies a
  // slot. Bare placeholders still render in the caller's lexical scope.
  function checkTextField(v) {
  const longest = v.args.find((a) => a.name === 'maxLength')
  if (longest) {
    const n = longest.value.k === 'literal' ? longest.value.value : null
    if (!Number.isInteger(n) || n < 1 || n > 65536)
      fail(longest, 'maxLength must be written as a whole number from 1 to 65536', 'E0416')
  }
    const arg = (name) => v.args.find((a) => a.name === name)
    const kind = arg('kind'),
      lines = arg('lines')
    if (kind) {
      const value = kind.value.k === 'format' ? kind.value.parts.join('') : null
      if (!inputKinds.includes(value))
        fail(kind, 'Expected a known input kind', 'E0416', 'Use a quoted ' + inputKinds.join(', ') + '.')
      if (lines || arg('commitOnBlur'))
        fail(kind, 'A field with a kind has one line and updates at once', 'E0416')
    }
    if (lines && lines.value.k === 'literal' && lines.value.value < 1)
      fail(lines, 'lines must be 1 or more', 'E0416')
    // The development tools decide what to hide from the program alone, before
    // anyone types, so the mark cannot depend on a value.
    const sensitive = arg('sensitive')
    if (sensitive && (sensitive.value.k !== 'literal' || typeof sensitive.value.value !== 'boolean'))
      fail(sensitive, 'sensitive: must be written as true or false', 'E0416')
  }
  // A fixed address is checked now. Any other one is checked as it renders.
  function checkAddress(v, name, image) {
    const arg = v.args.find((a) => a.name === name)
    if (arg?.value.k !== 'format') return
    const [start] = arg.value.parts
    if (typeof start === 'string' && webAddress(start, image) === null)
      fail(
        arg,
        v.name + ' cannot use this address',
        'E0417',
        image
          ? 'Use a path, an http or https address, or image data.'
          : 'Use a path, or an http, https, mailto, tel or sms address.'
      )
  }
  // A table is its rows, and a row is one cell for each column. Rows come from
// the loops and branches the language already has, so they keep their keys.
function checkTable(v) {
  const fixed = (x) =>
    x.k === 'format' && x.parts.every((part) => typeof part === 'string') ? x.parts.join('') : null
  const isColumn = (node) => node.k === 'widget' && node.name === 'TableColumn'
  const described = (v.children ?? []).filter(isColumn)
  if (described.length) {
    const named = v.args.find((a) => a.name === 'headers' || (!a.name && a === v.args[1]))
    if (named)
      fail(named, 'Name the columns with headers: or with TableColumn, not with both', 'E0417')
    const first = v.children.findIndex((node) => !isColumn(node))
    const late = first < 0 ? null : v.children.slice(first).find(isColumn)
    if (late) fail(late, 'Write every TableColumn before the rows', 'E0417')
    v.cols = tableColumns(described, fixed)
    // The names become the headers, and the rest is fixed when compiled.
    const at = described[0].at
    v.args.splice(1, 0, {
      at,
      name: 'headers',
      value: { k: 'list', items: described.map((node) => node.name_), at },
      valueAt: at,
      end: at
    })
    for (const node of described) delete node.name_
    v.children = v.children.filter((node) => !isColumn(node))
  }
  const columns = v.args.find((a) => a.name === 'headers' || a === v.args[1])?.value
  if (columns?.k !== 'list' || !columns.items.length)
    fail(columns ?? v, 'Write the headers as a list, such as ["Drug", "Dose"]', 'E0417')
  const header = v.args.find((a) => a.name === 'rowHeader')
  if (header && header.value.k !== 'literal')
    fail(header, 'rowHeader is written as true or false', 'E0417')
  const count = columns.items.length
  // The program holds which column is sorted and which way, and sorts the rows.
  const sort = v.args.find((a) => a.name === 'sort')
  const descending = v.args.find((a) => a.name === 'descending')
  if (!sort !== !descending)
    fail(sort ?? descending, 'Bind both sort: and descending: on a table that sorts', 'E0417')
  const keys = (v.cols ?? []).map((col) => col.sort).filter(Boolean)
  if (keys.length && !sort)
    fail(v, 'A table with a sortable column binds sort: and descending:', 'E0417')
  if (sort && !keys.length)
    fail(sort, 'Mark a column with sortable: true for sort: to follow', 'E0417')
  if (new Set(keys).size !== keys.length)
    fail(v, 'Two sortable columns share a name. Give one a sortKey:', 'E0417')
  const sticky = v.args.find((a) => a.name === 'stickyHeader')
  // Pinned columns stay in view only inside a box that scrolls, and a table
  // given a height scrolls inside it.
  if (
    v.cols?.some((col) => col.pin) ||
    v.args.some((a) => a.name === 'height' || a.name === 'maxHeight') ||
    v.appearance?.some((style) =>
      style.rules?.some((r) => r.origin === 'height' || r.origin === 'maxHeight')
    )
  )
    v.scrolls = true
  // When its name and headers are plain text, a renderer that reads the
  // program can draw the table without evaluating anything.
  const label = fixed(v.args[0].value)
  const names = columns.items.map(fixed)
  const shown = v.args.find((a) => a.name === 'showLabel')
  if (
    label !== null &&
    !names.includes(null) &&
    (!shown || shown.value.k === 'literal') &&
    !v.cols &&
    !sticky &&
    !v.scrolls &&
    !v.args.some((a) => a.name === 'selected')
  )
    v.plain = { label, headers: names, ...(shown?.value.value === true && { showLabel: true }) }
  const selected = v.args.find((a) => a.name === 'selected')
  const selectLabel = v.args.find((a) => a.name === 'selectLabel')
  if (selected && selected.value.k !== 'bind')
    fail(selected, 'selected: is written as bind and a list in state', 'E0417')
  if (!selected && (selectLabel || v.args.some((a) => a.name === 'selectAllLabel')))
    fail(selectLabel ?? v, 'selectLabel: and selectAllLabel: are for a table that binds selected:', 'E0417')
  const rows = (nodes, direct = false) => {
    for (const node of nodes ?? []) {
      if (node.k === 'for') rows(node.children)
      else if (node.k === 'if') {
        rows(node.yes)
        rows(node.no)
      } else if (node.k === 'match') for (const arm of node.arms) rows(arm.body)
      else if (node.k === 'widget' && node.name === 'TableRow') {
        const cells = node.children ?? []
        if (cells.some((cell) => cell.k !== 'widget'))
          fail(
            cells.find((cell) => cell.k !== 'widget'),
            'Each child of a TableRow is one cell. Put a branch or a loop inside a Column or a Row',
            'E0417'
          )
        if (cells.length !== count)
          fail(
            node,
            'A row has one cell for each of the ' + count + ' headers, and this one has ' + cells.length,
            'E0417'
          )
        node.table = true
        const pin = node.args.find((a) => a.name === 'pin')
        if (pin && !['top', 'bottom'].includes(fixed(pin.value)))
          fail(pin, 'pin on a row is written as "top" or "bottom"', 'E0417')
        if (pin && !direct)
          fail(pin, 'A pinned row is written directly in the Table, outside a loop or a branch', 'E0417')
        if (v.cols) node.cols = v.cols
        // Each row that can be chosen has an id, and writes the table's list.
        const id = node.args.find((a) => a.name === 'id')
        const own = node.args.find((a) => a.name === 'selected' || a.name === 'selectLabel')
        if (own) fail(own, own.name + ': is written on the Table', 'E0417')
        if (id && !selected) fail(id, 'id: is for a row in a table that binds selected:', 'E0417')
        if (selected && pin) {
          if (id) fail(id, 'A pinned row is not chosen, so it takes no id:', 'E0417')
          node.blank = true
        } else if (selected) {
          if (!id) fail(node, 'Give each row an id:, such as TableRow(id: item.id)', 'E0417')
          const pass = (a) => ({ at: a.at, name: a.name, value: { ...a.value }, valueAt: a.valueAt, end: a.end })
          node.args.push(pass(selected))
          if (selectLabel) node.args.push(pass(selectLabel))
        }
        // The first cell of each row names the row.
        if (header?.value.value === true) node.header = true
      } else fail(node, 'A Table holds TableRow, written directly or in a loop or a branch', 'E0417')
    }
  }
  rows(v.children, true)
}

// What a column does beyond its name is fixed when the program is compiled.
function tableColumns(nodes, fixed) {
  const cols = nodes.map((node) => {
    if (node.children) fail(node, 'A TableColumn has no content. Cells are written in each TableRow', 'E0417')
    const name = node.args.find((a) => a.name === 'name' || (!a.name && a === node.args[0]))
    if (!name) fail(node, 'Give the column a name, such as TableColumn("Price")', 'E0417')
    node.name_ = name.value
    const col = {}
    let sortable = null
    let key = null
    for (const a of node.args) {
      if (a === name) continue
      const text = fixed(a.value)
      if (a.name === 'align' && ['start', 'center', 'end'].includes(text)) col.align = text
      else if (a.name === 'align')
        fail(a, 'align is written as "start", "center" or "end"', 'E0417')
      else if (a.name === 'pin' && ['start', 'end'].includes(text)) col.pin = text
      else if (a.name === 'pin') fail(a, 'pin on a column is written as "start" or "end"', 'E0417')
      else if (a.name === 'numeric' && a.value.k === 'literal' && a.value.type === 'Bool') {
        if (a.value.value) col.numeric = true
      } else if (a.name === 'numeric') fail(a, 'numeric is written as true or false', 'E0417')
      else if (
        a.name === 'width' &&
        a.value.k === 'literal' &&
        a.value.type === 'Length' &&
        a.value.value > 0
      )
        col.width = a.value.value
      else if (a.name === 'width') fail(a, 'width is written as a length, such as 120px', 'E0417')
      else if (a.name === 'sortable' && a.value.k === 'literal' && a.value.type === 'Bool') {
        if (a.value.value) sortable = a
      } else if (a.name === 'sortable') fail(a, 'sortable is written as true or false', 'E0417')
      else if (a.name === 'sortKey' && text) key = text
      else if (a.name === 'sortKey') fail(a, 'sortKey is written as quoted text', 'E0417')
      else
        fail(
          a,
          'A TableColumn takes a name, align:, numeric:, pin:, width:, sortable: and sortKey:',
          'E0417'
        )
    }
    // The bound text names the sorted column. A name that can change, such
    // as one in the reader's language, needs a key that does not.
    if (sortable) {
      col.sort = key ?? fixed(name.value)
      if (!col.sort)
        fail(sortable, 'Give this column a sortKey:, because its name is not fixed text', 'E0417')
    } else if (key) fail(node, 'sortKey: is for a column with sortable: true', 'E0417')
    return col
  })
  // Columns pinned to the start lead the table, and those pinned to the end
  // close it. Each one sits past the pinned columns outside it, so those
  // need a width that is known here.
  const side = (pin, order) => {
    let offset = 0
    let open = true
    let inner = null
    for (const i of order) {
      const col = cols[i]
      if (col.pin !== pin) {
        open = false
        continue
      }
      if (!open)
        fail(
          nodes[i],
          pin === 'start'
            ? 'Columns pinned to the start come first'
            : 'Columns pinned to the end come last',
          'E0417'
        )
      if (offset === null)
        fail(
          nodes[i],
          'Give width: to the pinned column ' +
            (pin === 'start' ? 'before' : 'after') +
            ' this one, so this one knows where to stay',
          'E0417'
        )
      col.offset = offset
      offset = col.width === undefined ? null : offset + col.width
      // The innermost pinned column draws the line the rest slides under.
      inner = col
    }
    if (inner) inner.edge = true
  }
  const order = cols.map((_, i) => i)
  side('start', order)
  side('end', order.toReversed())
  return cols
}

function checkSelect(v, infer) {
    const given = (name) => v.args.find((a) => a.name === name)
    // Without a key, the options are the values themselves.
    const inputs = widgets.Select
    checkArgs(v, inputs, infer, { param: 'T,V' })
    const bound = inner(given('value').value.type),
      option = inner(given('options').value.type),
      key = given('key')
    const chosen = key ? signature(key.value.type).result : option
    if (!accepts(bound, chosen))
      fail(
        key ?? given('options'),
        'Select binds ' + bound + ', but its options are ' + chosen,
        'E0418',
        key ? 'Return the bound value from key.' : 'Add key: to turn an option into the bound value.'
      )
    if (!wireData(chosen)) fail(key ?? given('options'), 'Select options must be data', 'E0418')
    if (!given('text') && !['String', 'Int'].includes(option))
      fail(
        v,
        'Select needs text for ' + option + ' options',
        'E0418',
        'Add text: x => ... to label each one.'
      )
    // An optional field can be cleared again.
    v.clearable = isOptional(bound)
  }
  // The language and styles choose wording that is built into the program, so
  // they are written out. The zone can be any expression.
  function checkTime(v, read, scope, server) {
    const params = widgets.Time
    const given = new Map()
    v.args.forEach((a, i) => {
      if (!a.name) {
        if (i) fail(a, 'Name this argument of Time', 'E1004', 'For example, zone: "Europe/Paris".')
        a.name = 'value'
      }
      if (!params.some((p) => p.name === a.name))
        fail(a, 'Unknown argument ' + a.name + ' in Time', 'E1001')
      if (given.has(a.name)) fail(a, 'Repeated argument ' + a.name, 'E1002')
      given.set(a.name, a)
    })
    const value = given.get('value')
    const shows = 'a Date, an Instant, a TimeOfDay or a DateTime'
    if (!value) fail(v, 'Time needs ' + shows, 'E1003')
    const type = read(value.value, null)
    if (!timeTypes.includes(type) || types.has(type) || type === 'Duration')
      fail(
        value,
        'Time needs ' + shows + ', found ' + type,
        'E0301',
        isOptional(type) ? 'Show it inside if let, or supply a value with ??.' : ''
      )
    // Quoted text without interpolation, or null.
    const quoted = (x) =>
      x.k === 'format' && x.parts.every((p) => typeof p === 'string') ? x.parts.join('') : null
    const written = (name, fallback, allowed) => {
      const a = given.get(name)
      if (!a) return fallback
      const text = quoted(a.value)
      if (text === null) fail(a, name + ': must be written in the program', 'E0420')
      read(a.value, 'String')
      if (allowed && !allowed.includes(text))
        fail(a, name + ': is one of ' + allowed.join(', '), 'E0420')
      return text
    }
    // Only an Instant reads differently from one zone to another.
    const fixed = type !== 'Instant'
    const hasDate = type !== 'TimeOfDay'
    const hasTime = type !== 'Date'
    const locale = () => written('locale', 'en-US')
    const zone = given.get('zone')
    const checkZone = () => {
      if (!zone) return
      if (fixed)
        fail(
          zone,
          type === 'Date' ? 'A Date is the same day in every zone' : 'A ' + type + ' has no zone',
          'E0420',
          type === 'DateTime' ? 'Remove zone:, or place it in a zone with instantIn first.' : 'Remove zone:.'
        )
      const name = quoted(zone.value)
      const zoneType = read(zone.value, 'String')
      if (present(zoneType) !== 'String') expect(zone.value, zoneType, 'String')
      if (name !== null && !isTimeZone(name)) fail(zone, 'Unknown time zone ' + name, 'E0420')
    }
    const alone = (name, others, why) => {
      for (const other of others)
        if (given.has(other)) fail(given.get(other), name + ': ' + why + ', so remove ' + other + ':', 'E0420')
    }
    const relative = given.get('relative')
    if (relative) {
      if (relative.value.k !== 'literal' || typeof relative.value.value !== 'boolean')
        fail(relative, 'relative: must be written as true or false', 'E0420')
      read(relative.value, 'Bool')
    }
    if (relative?.value.value) {
      if (!['Date', 'Instant'].includes(type))
        fail(relative, 'relative: needs a Date or an Instant, found ' + type, 'E0420')
      alone('relative', ['zone', 'date', 'time', 'pattern'], 'counts from the present moment')
      // The wording changes as time passes, which needs a running page.
      if (server)
        fail(
          v,
          'A server component cannot show a relative time',
          'E0421',
          'Show it in a client component, which keeps it up to date.'
        )
      v.clock = relativeFormat(locale())
      if (!v.clock) fail(given.get('locale') ?? v, 'Time has no format for this locale', 'E0420')
      return
    }
    const pattern = given.get('pattern')
    if (pattern) {
      alone('pattern', ['date', 'time'], 'replaces the styles')
      checkZone()
      const text = quoted(pattern.value)
      if (text === null) fail(pattern, 'pattern: must be written in the program', 'E0420')
      read(pattern.value, 'String')
      v.clock = patternFormat(locale(), text, hasTime ? (hasDate ? null : 'TimeOfDay') : 'Date')
      if (typeof v.clock === 'string')
        fail(v.clock.includes('locale') ? (given.get('locale') ?? v) : pattern, v.clock, 'E0420')
    } else {
      const date = written(
        'date',
        hasDate ? 'medium' : 'none',
        hasDate ? ['short', 'medium', 'long', 'none'] : ['none']
      )
      const time = written(
        'time',
        hasTime ? 'short' : 'none',
        hasTime ? ['short', 'medium', 'none'] : ['none']
      )
      if (date === 'none' && time === 'none')
        fail(v, 'Time has nothing to show without a date or a time', 'E0420')
      checkZone()
      v.clock = timeFormat(locale(), date, time)
      if (!v.clock) fail(given.get('locale') ?? v, 'Time has no format for this locale', 'E0420')
    }
    // Only a browser knows the reader's zone, and a server component stays there.
    if (server && !fixed && (!zone || isOptional(zone.value.type)))
      fail(
        v,
        'A server component needs a zone to write out an Instant',
        'E0421',
        'Add zone:, or show it in a client component to use the zone of the reader.'
      )
  }
  function checkInlineBody(nodes, name) {
    for (const n of nodes) {
      if (n.k === 'if') {
        checkInlineBody(n.yes, name)
        checkInlineBody(n.no, name)
      } else if (n.k === 'match') for (const arm of n.arms) checkInlineBody(arm.body, name)
      else if (n.k === 'widget' && comps.has(n.name)) continue
      else if (
        n.k === 'for' ||
        ['Column', 'Row', 'Grid', 'Text', 'ErrorText', 'Spinner', 'Image', 'Time'].includes(n.name)
      )
        checkInlineBody(n.children ?? [], name)
      else fail(n, 'Use inline content inside ' + name, 'E1004')
    }
  }
  function slots(v, params, scope) {
    const supplied = new Map()
    function supply(name, at, children) {
      const p = params.find((p) => p.name === name)
      if (!p) fail({ at }, 'Unknown slot ' + name + ' in ' + v.name, 'E1001')
      if (supplied.has(name)) fail({ at }, 'Repeated slot ' + name + ' in ' + v.name, 'E1002')
      supplied.set(name, { name, at, children })
    }
    const plain = []
    for (const node of v.children ?? []) {
      if (node.k === 'slot' && node.children) supply(node.name, node.at, node.children)
      else plain.push(node)
    }
    if (plain.length || v.children?.length === 0) supply('children', plain[0]?.at ?? v.at, plain)
    for (const p of params) {
      if (p.type === 'View' && !supplied.has(p.name))
        fail(
          v,
          'Missing slot ' + p.name + ' in ' + v.name,
          'E1003',
          p.name === 'children'
            ? 'Supply a trailing { ... } block.'
            : 'Include ' +
                (/^[a-z]/.test(p.name) ? '' : 'slot ') +
                p.name +
                ' { ... } inside the trailing block.'
        )
    }
    v.slots = [...supplied.values()]
    v.children = null
    for (const block of v.slots) views(block.children, scope)
  }
  // Continue at independent sibling boundaries. Stop at the end of the group:
  // none of the partial IR may reach later passes.
  function independent(nodes, check, declarations = false, broken) {
    const errors = collectErrors()
    for (const node of nodes) {
      if (!recover) {
        check(node)
        continue
      }
      const depth = closures.length,
        zone = effectZone,
        parent = owner
      try {
        if (declarations && editor) editor.check(node, check)
        else check(node)
      } catch (e) {
        if (!(e instanceof FrameError) || e.code === 'E_PROBE') throw e
        closures.length = depth
        effectZone = zone
        owner = parent
        errors.add(relate(e))
        broken?.(node)
      }
    }
    errors.finish()
  }
  // Functions, models and components have declared signatures, so a problem in
  // one group does not hide problems in the next.
  const problems = collectErrors()
  function stage(run) {
    if (!recover) return run()
    try {
      run()
    } catch (e) {
      // An internal failure on a tree that is already invalid adds nothing.
      if (e instanceof FrameError) problems.add(e)
      else if (!problems.failed || e instanceof RangeError) throw e
    }
  }
  function views(nodes, scope) {
    if (recover && nodes.length > 1) return independent(nodes, (v) => views([v], scope))
    for (const v of nodes) {
      if (v.k === 'slot') {
        if (v.children) fail(v, 'Supply named content directly inside a component call', 'E1004')
        if (!owner.params.some((p) => p.name === v.name && isView(p.type)))
          fail(v, 'Unknown slot ' + v.name + ' in ' + owner.name, 'E1001')
        continue
      }
      if (v.k === 'match') {
        checkMatch(v, scope, 'render', true)
        continue
      }
      if (v.k === 'for') {
        const list = infer(v.list, scope)
        if (outer(list) !== 'List') fail(v.list, 'Expected a List, found ' + list, 'E0602')
        const block = new Scope(scope)
        const row = {
          source: rowSource(v.list, scope),
          loop: v,
          field:
            v.key.k === 'ref' && v.key.path.length === 2 && v.key.path[0] === v.item
              ? v.key.path[1]
              : null
        }
        unique(block, { name: v.item, at: v.at }, { type: inner(list), kind: 'local', row })
        // Validate the position's name first, but keep it out of the key. Identity
        // that follows position would move child state to another record.
        const rows = new Scope(block)
        if (v.index) {
          unique(rows, { name: v.index, at: v.at }, { type: 'Int', kind: 'local' })
          const moved = readsName(v.key, v.index)
          if (moved)
            fail(
              moved,
              'A key cannot use the position ' + v.index,
              'E0602',
              'Positions change when the list is filtered or reordered. Use a stable value from ' +
                v.item +
                '.'
            )
        }
        if (!['Int', 'String'].includes(infer(v.key, block)))
          fail(v.key, 'Keys must be Int or String', 'E0602')
        views(v.children, rows)
        continue
      }
      if (v.k === 'if') {
        const block = condition(v, scope, 'render')
        views(v.yes, block)
        views(v.no, scope)
        continue
      }
      const comp = comps.get(v.name)
      if (!comp && !Object.hasOwn(widgets, v.name)) fail(v, 'Unknown view ' + v.name, 'E0210')
      const server = owner.placement === 'server'
      if (server && !comp && !serverWidgets.includes(v.name))
        fail(
          v,
          v.name + ' requires a client component',
          'E1104',
          'Move this control into a client component and pass it data.'
        )
      if (server && comp?.react)
        fail(
          v,
          'React control ' + v.name + ' needs a client wrapper',
          'E1105',
          'Render the React control inside a client component.'
        )
      if (comp) {
        owner.links.push(comp.name)
        v.component = true
        if (comp.react) {
          v.react = true
          v.hostName = comp.hostName
        }
      }
      if (v.key) {
        if (!comp || !['Int', 'String'].includes(infer(v.key, scope)))
          fail(v.key, 'Only components accept an Int or String key')
      }
      if (comp) {
        const boundary = server && comp.placement !== 'server'
        if (!ir.project) resolveSlotBlocks(v, comp.params, (name) => comps.has(name))
        const slotParams = comp.params.filter((p) => isView(p.type))
        const values = comp.params.filter((p) => !isView(p.type))
        // Keep RC2 data arguments when they have a positional destination.
        // Otherwise the first value fills the default slot, never a named slot.
        const content = slotParams.find((p) => p.name === 'children')
        const first = values[0]
        const dataAvailable =
          first && first.positional !== false && !v.args.some((a) => a.name === first.name)
        const needsBody =
          content?.type === 'View' &&
          !v.children &&
          first?.init &&
          comp.params.indexOf(content) < comp.params.indexOf(first) &&
          first.positional !== true
        if (v.args[0] && !v.args[0].name && content && (!dataAvailable || needsBody)) {
          const a = v.args.shift()
          if (
            v.children &&
            (!v.children.length ||
              v.children.some((x) => x.k !== 'slot' || !x.children || x.name === 'children'))
          )
            fail(a, 'Repeated slot children in ' + v.name, 'E1002')
          v.children = [
            { k: 'widget', name: 'Text', at: a.at, args: [a], children: null },
            ...(v.children ?? [])
          ]
        }
        if (boundary && v.children)
          fail(
            v,
            'Cannot pass slot content from the server to ' + comp.name,
            'E1106',
            'Pass data and build the slot inside the client component.'
          )
        for (const a of v.args)
          if (slotParams.some((p) => p.name === a.name))
            fail(a, 'Supply ' + a.name + ' with a trailing block', 'E1004')
        checkArgs(v, values, (x, t) => {
          // Omitted inputs stay local. The client evaluates their defaults.
          if (boundary && !wireData(t))
            fail(
              x,
              'Cannot pass ' + t + ' from the server to ' + comp.name,
              'E1106',
              'Pass data instead and construct this input inside the client component.'
            )
          return infer(x, scope, 'view', t)
        })
        if (comp.react) {
          // React has no Frame instance to resolve defaults. These expressions
          // are checked in the declaration's empty scope, never the caller's.
          const supplied = new Map(v.args.map((arg) => [arg.name, arg]))
          v.args = values.map((p) => supplied.get(p.name) ?? { name: p.name, at: p.at, value: p.init })
        }
        if (slotParams.length || v.children) slots(v, slotParams, scope)
      } else {
        design.widget(v, (x, t) => infer(x, scope, 'view', t))
        let inputs = widgets[v.name]
        if (v.children && ['Button', 'Link', 'Title', 'Text', 'ErrorText'].includes(v.name)) {
          const prop = inputs[0].name
          if (v.args.some((a) => !a.name || a.name === prop))
            fail(v, 'Repeated content in ' + v.name, 'E1002', 'Use either an argument or a block.')
          if (v.children.length === 1 && v.children[0].bare) {
            v.args.unshift({ ...v.children[0].args[0], name: prop })
            v.children = null
          } else if (['Button', 'Link'].includes(v.name) && v.children.length) {
            inputs = inputs.slice(1)
            checkInlineBody(v.children, v.name)
          } else fail(v, v.name + ' expects one quoted string', 'E1004')
        } else if (
          v.children &&
          ['Column', 'Row', 'Grid'].includes(v.name) &&
          v.args[0]?.value.k === 'format' &&
          !v.args[0].name
        )
          fail(v, 'Repeated content in ' + v.name, 'E1002')
        else if (
          !v.children &&
          ['Column', 'Row', 'Grid'].includes(v.name) &&
          v.args[0]?.value.k === 'format' &&
          !v.args[0].name
        ) {
          const a = v.args.shift()
          v.children = [{ k: 'widget', name: 'Text', at: a.at, args: [a], children: null }]
        } else if (v.children && !['Column', 'Row', 'Grid', 'Table', 'TableRow'].includes(v.name))
          fail(v, v.name + ' does not accept children')
        if (v.name === 'Table') checkTable(v)
        else if (v.name === 'TableRow' && !v.table)
          fail(v, 'A TableRow is written inside a Table', 'E0417')
        else if (v.name === 'TableColumn')
          fail(v, 'A TableColumn is written inside a Table, before its rows', 'E0417')
        const read = (x, t) => infer(x, scope, 'view', t)
        if (v.name === 'Select') checkSelect(v, read)
        else if (v.name === 'Time') checkTime(v, read, scope, server)
        else if (v.name === 'Table' || v.name === 'TableRow') {
          // T is the type of a row's id, known only when rows can be chosen.
          const choosing = v.args.some((x) => x.name === 'selected' || x.name === 'id')
          if (choosing) checkArgs(v, inputs, read, { param: 'T' })
          else
            checkArgs(
              v,
              inputs.filter((x) => !['selected', 'id'].includes(x.name)),
              read
            )
          const chosen = v.name === 'Table' && v.args.find((a) => a.name === 'selected')
          if (chosen && !['Binding<List<Int>>', 'Binding<List<String>>'].includes(chosen.value.type))
            fail(chosen, 'selected: binds a List<Int> or a List<String> of row ids', 'E0417')
        } else checkArgs(v, inputs, read)
        if (v.name === 'TextField') checkTextField(v)
        // A heading's level is part of the page's outline, so it is written
        // in the program. Renderers that read the program find it on the node.
        if (v.name === 'Title') {
          const level = v.args.find((a) => a.name === 'level')
          if (level) {
            const n = level.value.k === 'literal' ? level.value.value : null
            if (!Number.isInteger(n) || n < 1 || n > 6)
              fail(level, 'level must be written as a whole number from 1 to 6', 'E0416')
            v.level = n
          }
        }
        if (settling.includes(v.name)) v.settles = true
        if (v.name === 'Link') checkAddress(v, 'to')
        if (v.name === 'Image') checkAddress(v, 'src', true)
        if (v.children) views(v.children, scope)
      }
    }
  }
  editor?.begin(ir)
  function checkFunction(f) {
    owner = f
    if (f.js) {
      if (!wireData(f.result) || f.params.some((p) => !wireData(p.type)))
        fail(f, 'JavaScript functions require concrete data inputs and results', 'E1702')
      return
    }
    if (f.hostEffects) {
      if (
        !f.hostEffects.length ||
        f.hostEffects.some((x, i) => !['Time', 'Random'].includes(x) || f.hostEffects.indexOf(x) !== i)
      )
        fail(f, 'Expected a nonempty set of distinct Time and Random effects', 'E2102')
      if (!wireData(f.result) || f.placement === 'server')
        fail(f, 'An effectful function must return concrete data and run on the client', 'E2103')
      usesCallbacks = true
    }
    effectZone = !!f.hostEffects
    expect(f.value, infer(f.value, boundScope(f), 'render', f.result), f.result)
    effectZone = false
  }
  stage(() => independent(ir.functions, checkFunction, true))
  let readsFor = () => []
  stage(() => {
    readsFor = callbackEffects(fns)
  })
  let usesLatest = false,
    usesParallel = false
  function checkComponent(c) {
    owner = c
    if (c.placement === 'server') {
      const interactive = [c.fields.find((d) => d.k === 'state'), c.owns[0], c.actions[0]]
        .filter(Boolean)
        .sort((a, b) => a.at - b.at)[0]
      if (interactive)
        fail(
          interactive,
          'A server component cannot own state, models or actions',
          'E1102',
          'Use let or resource here and move interactive state into a client component.'
        )
    }
    const scope = boundScope(c)
    for (const p of c.params) if (p.init) expect(p, infer(p.init, new Map(), 'render', p.type), p.type)
    if (c.owns.length) expandModels(c, models, scope, infer)
    for (const a of c.actions) unique(scope, a, { type: 'Action', kind: 'action', decl: a })
    let handed = null
    let expanded = null
    // The names each model's actions see, grouped in one pass over the scope.
    const ownNames = (prefix) => {
      if (!expanded) {
        expanded = new Map()
        for (const entry of scope) {
          const cut = entry[0].indexOf('$')
          if (cut < 0) continue
          const key = entry[0].slice(0, cut + 1)
          if (!expanded.has(key)) expanded.set(key, new Map())
          expanded.get(key).set(entry[0], entry[1])
        }
      }
      return expanded.get(prefix) ?? new Map()
    }
    const checkField = (d) => {
      if (d.k === 'resource') {
        if (d.shared) extended = true
        const src = sources.get(d.value.name)
        if (src?.mutation)
          fail(
            d.value,
            'Server action ' + src.name + ' cannot be read as a resource',
            'E1203',
            'Declare a source for reads. Call the server action with try await.'
          )
        if (!src)
          fail(
            d.value,
            'Unknown source ' + d.value.name,
            'E0703',
            'Declare the source parameter and result types at file scope.'
          )
        checkArgs(d.value, src.params, (e, t) => infer(e, scope, 'render', t))
        if (!contracts.has(src)) contracts.set(src, readContract(src, types))
        d.contract = contracts.get(src)
        if (src.failureType && !d.recover)
          fail(d.value, 'Add a recover block to handle ' + src.failureType, 'E2402')
        if (d.recover) {
          if (!src.failureType || c.placement === 'server')
            fail(d.recover, 'Resource recovery needs a typed source in a client component', 'E2402')
          usesRecovery = true
          d.recover.failureType = src.failureType
          // A shared read has no owning component snapshot. Depend only
          // on its checked payload and pure functions, never live state.
          checkMatch(d.recover, new Map(), 'resumed', false, src.result, src.failureType)
          // Sharing is safe only for identical policies. Ignore positions
          // so the same handlers in two components share the same request.
          d.contract = JSON.stringify([d.contract, d.recover], (key, value) =>
            ['at', 'end', 'valueAt'].includes(key) ? undefined : value
          )
        }
        d.result = src.result
        d.type = 'Resource<' + d.result + '>'
        unique(scope, d, { kind: 'resource', type: d.type, resource: d })
        return
      }
      // A state's first value sees only what is handed to the component. That
      // set is the same for every field, so it is gathered once.
      const initEnv =
        d.k === 'state'
          ? new Scope(
              (handed ??= new Map(
                [...scope].filter(([, b]) => ['binding', 'param'].includes(b.kind))
              ))
            )
          : scope
      if (d.annotation) typeExists(d.annotation, d)
      const inferred = infer(d.value, initEnv, 'render', d.annotation)
      if (d.annotation) expect(d.value, inferred, d.annotation)
      const t = d.annotation ?? inferred
      typeExists(t, d)
      if (d.k === 'state' && (present(t) === 'Paths' || callable(t) || outer(t) === 'Style'))
        fail(d, 'State requires data')
      d.type = t
      unique(scope, d, {
        kind: d.k,
        type: t,
        source: d.k === 'let' && outer(t) === 'List' ? rowSource(d.value, scope) : undefined
      })
    }
    const checkAction = (action) => {
      // Expanded model actions still have their original lexical scope.
      // Their parameters, let captures and replies may share a spelling
      // with a field on the component that owns them.
      const prefix = action.name.slice(0, action.name.indexOf('$') + 1)
      const local = new Scope(prefix ? ownNames(prefix) : scope)
      const errors = collectErrors()
      // Check one part, then continue. A name that the part would have declared
      // stays known as broken, so its later uses are not reported again.
      const attempt = (check, onFailure) => {
        if (!recover) return check()
        const depth = closures.length,
          zone = effectZone
        try {
          return check()
        } catch (e) {
          if (!(e instanceof FrameError) || e.code === 'E_PROBE') throw e
          closures.length = depth
          effectZone = zone
          errors.add(relate(e))
          onFailure?.()
        }
      }
      const broken = (names, name) => {
        if (name && (!names.has(name) || names.get(name).kind === 'joining'))
          names.set(name, { kind: 'broken' })
      }
      for (const p of action.params)
        attempt(
          () => {
            typeExists(p.type, p, null, { links: [] })
            unique(local, p, { kind: 'local', type: p.type })
          },
          () => broken(local, p.name)
        )
      // The order of writes decides how each await is checked. When that order
      // is wrong, still check what each step contains.
      let ordered = true
      const misordered = () => (ordered = false)
      if (action.latest) {
        usesLatest = true
        attempt(() => checkLatest(action, sources), misordered)
      }
      const foreign = new Map()
      const checkForeign = (s) => {
        if (s.k !== 'await' || s.value.k !== 'call' || s.value.receiver) return
        const f = fns.get(s.value.name)
        if (!f?.js) return
        if (!f.js.effects.length) fail(s, 'Use this pure function in a normal expression', 'E1902')
        if (eager.has(f.js.moduleKey))
          fail(
            s,
            'An assumed pure import loads ' +
              f.js.specifier +
              ' eagerly. Split the action adapter into its own module.',
            'E1905'
          )
        if (f.js.effects.includes('Foreign') && !action.declared?.includes('Foreign'))
          fail(
            s,
            'Unknown JavaScript effects require explicit Foreign on ' + action.name,
            'E1904',
            'Include Foreign, Async and Fail in the action effect set, plus State for edits.'
          )
        foreign.set(s, f)
      }
      for (const s of allSteps(action.steps)) attempt(() => checkForeign(s), misordered)
      const mutation =
        !action.latest && ordered && attempt(() => mutationSteps(action, sources, foreign), misordered)
      // The contract of an awaited call, when it has one of the expected kinds.
      const contract = (read) => {
        const call = read.value
        if (foreign.has(read)) return foreign.get(read)
        return call.k === 'call' && !call.receiver && call.name !== 'store.write'
          ? sources.get(call.name)
          : undefined
      }
      const effects = new Set()
      let phase = 'action'
      const checkStep = (s, local) => {
        if (s.k === 'edit' || s.k === 'optimistic') effects.add('State')
        if (s.k === 'await' || s.k === 'parallel')
          for (const name of [
            ...(foreign.get(s)?.js.effects ?? [
              action.latest ? 'Read' : mutation ? 'Server' : 'Storage'
            ]),
            'Async',
            'Fail'
          ])
            effects.add(name)
        if (s.k === 'let' && (s.performed || s.value.k === 'perform')) {
          effectZone = true
          s.type = infer(s.value, local, phase)
          effectZone = false
          if (!wireData(s.type))
            fail(s, 'A performed call must return data. A callback cannot escape its action.', 'E2103')
          if (s.performed) {
            usesCallbacks = true
            s.hostReads = readsFor(s.value)
            for (const read of s.hostReads) effects.add(read.effect)
          } else {
            usesHost = true
            effects.add(s.value.effect)
          }
          unique(local, s, { kind: 'local', type: s.type })
        } else if (s.k === 'let') {
          const type = infer(s.value, local, phase)
          if (isAction(type) || type.startsWith('Binding'))
            fail(s, 'Capture data instead of an action or binding')
          unique(local, s, { kind: 'local', type })
          s.type = type
        } else if (
          mutation?.has?.(s) ||
          foreign.has(s) ||
          (action.latest && (s.k === 'await' || s.k === 'parallel')) ||
          (!ordered && (s.k === 'parallel' || (s.k === 'await' && s.value.name !== 'store.write')))
        ) {
          // All sibling arguments see the same snapshot and suspension phase.
          // Reserve names together so forward and backward references agree.
          const parallel = s.k === 'parallel'
          const group = parallel ? s.reads : [s]
          if (parallel) {
            usesParallel = true
            for (const read of group) if (read.name) unique(local, read, { kind: 'joining' })
          }
          const checkCall = (read, src) => {
            const call = read.value
            checkArgs(call, src.params, (e, t) => infer(e, local, phase, t))
            call.target = action.latest ? 'read' : foreign.has(read) ? 'foreign' : 'mutation'
            call.type = read.type = src.result
          }
          const checkRecovery = (read, src) => {
            if (src.failureType && !read.recover)
              fail(
                read.value,
                'Missing recovery for ' + src.failureType,
                'E2403',
                'Add recover { ... } with a case for every failure.'
              )
            if (!read.recover) return
            if (!src.failureType)
              fail(read.recover, 'This source does not declare a failure type', 'E2402')
            if (src.mutation) {
              usesRecovery = true
              for (const arm of read.recover.arms)
                attempt(() => {
                  if (arm.retry)
                    fail(
                      arm,
                      'Server actions cannot retry automatically',
                      'E2501',
                      'Keep the draft after rollback and let the user submit a new action.'
                    )
                  if (!arm.fail)
                    fail(
                      arm,
                      'A rejected write must fail with a message',
                      'E2502',
                      'Use fail with a String. Only the server can confirm the edit.'
                    )
                })
            }
            read.recover.failureType = src.failureType
            checkMatch(read.recover, local, 'resumed', false, src.result, src.failureType)
          }
          for (const read of group) {
            const src = contract(read)
            if (!src) continue
            attempt(() => checkCall(read, src))
            attempt(() => checkRecovery(read, src))
          }
          for (const read of group) {
            if (!read.name) continue
            // The reply has a known type even when the arguments are wrong.
            const src = contract(read)
            const info = src ? { kind: 'local', type: src.result } : { kind: 'broken' }
            if (parallel) local.set(read.name, info)
            else unique(local, read, info)
          }
        } else if (s.k === 'await') {
          if (s.recover) fail(s.recover, 'Storage writes do not declare typed failures', 'E2402')
          const e = s.value
          if (e.k !== 'call' || e.name !== 'store.write' || e.args.length !== 1 || e.args[0].name)
            fail(s, 'Expected try await store.write(value)', 'E0412')
          const t = infer(e.args[0].value, local, phase)
          typeExists(t, e, null, { links: [] })
        } else {
          const assigned = new Set()
          const checkChange = (x) => {
            if (s.k === 'optimistic' || s.confirms) {
              const [name] = x.target.path
              if (local.get(name)?.kind === 'broken') dependsOn(x.target, name)
              if (
                x.op !== '=' ||
                x.target.path.length !== 1 ||
                local.get(name)?.kind !== 'state' ||
                assigned.has(name)
              )
                fail(
                  x,
                  'A server write can assign each local state field once per block',
                  'E1206',
                  'Use = with a whole state field. Construct a replacement value for a nested edit.'
                )
              assigned.add(name)
            }
            const t = infer(x.target, local, 'edit')
            if (x.target.origin === 'binding') {
              if (action.latest) fail(x, 'A latest action can only edit its own state', 'E2202')
              if (s.changes.length !== 1)
                fail(x, 'A forwarded binding needs its own edit block', 'E0403')
            } else if (x.target.origin !== 'state') fail(x, 'Only state can change in edit', 'E0403')
            const span = t === 'Duration' && !types.has('Duration') && x.op !== '='
            if (span) x.float = 'span'
            else if (x.op !== '=' && t === 'Float') x.float = true
            else if (x.op !== '=' && !(x.op === '+=' && t === 'String')) expect(x, t, 'Int')
            // A Duration is scaled by an Int, and anything else takes its own type.
            const by = span && x.op === '*=' ? 'Int' : t
            expect(x.value, infer(x.value, local, 'edit', by), by)
          }
          for (const x of s.changes) attempt(() => checkChange(x))
        }
      }
      // True when later steps can still run.
      const checkSteps = (steps, local) => {
        for (const [i, s] of steps.entries()) {
          if (s.k === 'return') return false
          if (s.k === 'guard') {
            attempt(
              () => {
                const block = condition(s.present ? { ...s, capture: '$value' } : s, local, phase)
                if (s.capture) local.set(s.capture, block.get(s.capture))
              },
              () => broken(local, s.capture)
            )
            continue
          }
          if (s.k === 'branch') {
            // Each branch starts from the same point. Later steps have resumed
            // if any branch that reaches them has awaited.
            const before = phase
            let block = new Scope(local)
            attempt(
              () => (block = condition(s, local, phase)),
              () => broken(block, s.capture)
            )
            const ends = [
              [s.yes, block],
              [s.no, new Scope(local)]
            ].map(([branch, scope]) => {
              phase = before
              return checkSteps(branch, scope) ? phase : null
            })
            phase = ends.includes('resumed') ? 'resumed' : before
            if (ends.every((end) => end === null)) {
              if (steps[i + 1])
                attempt(() => fail(steps[i + 1], 'This step can never run after return', 'E0415'))
              return false
            }
            continue
          }
          const waits = s.k === 'await' || s.k === 'parallel'
          attempt(
            () => checkStep(s, local),
            () => {
              if (!waits) return broken(local, s.name)
              for (const read of s.k === 'parallel' ? s.reads : [s]) broken(local, read.name)
            }
          )
          if (waits) phase = 'resumed'
        }
        return true
      }
      checkSteps(action.steps, local)
      action.effects = [...effects]
      if (action.declared) {
        const seen = new Set()
        for (const name of action.declared)
          attempt(() => {
            if (
              seen.has(name) ||
              !['State', 'Server', 'Read', ...foreignEffects, 'Async', 'Fail'].includes(name)
            )
              fail(action, 'Unknown or repeated effect ' + name, 'E0413')
            seen.add(name)
          })
        // A step that failed may not have reported every effect it needs.
        if (errors.failed) errors.finish()
        for (const name of effects)
          if (!seen.has(name))
            fail(
              action,
              'Action ' + action.name + ' needs effect ' + name,
              'E0413',
              'Include ' + name + ' in the effect set or omit the annotation.'
            )
      }
      const waits = allSteps(action.steps).some((s) => s.k === 'await' || s.k === 'parallel')
      if (ordered && waits && !action.single && !action.latest && !mutation)
        attempt(() =>
          fail(
            action,
            foreign.size
              ? 'JavaScript calls require a single action'
              : 'An action that writes to storage must be declared single action',
            'E0501'
          )
        )
      errors.finish()
    }
    // An annotated field still has a known type when its value is wrong.
    const keepName = (d) => {
      if (scope.has(d.name)) return
      let type = d.annotation
      try {
        if (type) typeExists(type, d)
      } catch {
        type = null
      }
      scope.set(d.name, type ? { kind: d.k, type } : { kind: 'broken' })
    }
    const errors = collectErrors()
    for (const check of [
      () => independent(c.fields, checkField, false, keepName),
      () => independent(c.actions, checkAction),
      () => c.views && views(c.views, scope)
    ]) {
      if (!recover) {
        check()
        continue
      }
      try {
        check()
      } catch (e) {
        if (!(e instanceof FrameError) || e.code === 'E_PROBE') throw e
        errors.add(relate(e))
      }
    }
    errors.finish()
  }
  stage(() => independent(ir.models, checkComponent))
  stage(() => independent(ir.components, checkComponent, true))
  problems.finish()
  for (const map of [types, fns, comps]) {
    const done = new Set(),
      inStack = new Set()
    const visit = (def) => {
      if (inStack.has(def)) fail(def, 'Recursion is unsupported in this preview at ' + def.name, 'E0211')
      if (done.has(def)) return
      inStack.add(def)
      for (const child of def.links) visit(map.get(child))
      inStack.delete(def)
      done.add(def)
    }
    for (const def of map.values()) visit(def)
  }
  for (const def of [...types.values(), ...ir.functions, ...ir.components, ...ir.models]) {
    delete def.links
  }
  design.finish()
  if (usesRecovery || ir.sources.some((s) => s.mutation && s.failureType)) ir.version = 16
  else if (ir.sources.some((s) => s.failureType)) ir.version = 15
  else if (usesParallel) ir.version = 14
  else if (usesLatest) ir.version = 13
  else if (usesCallbacks) ir.version = 12
  else if (usesHost) ir.version = 11
  else if (ir.functions.some((f) => f.js)) ir.version = 10
  else if (ir.sources.some((s) => s.mutation)) ir.version = 9
  else if ([ir.components, ir.sources, ir.functions].some((rows) => rows.some((d) => d.placement)))
    ir.version = 8
  else if (composition) ir.version = 7
  else if (extended) ir.version = 6
  checkPlacement(ir)
  return withNumbers(withClocks(withCollations(ir)))
}
// The host's own stack overflow is kept as the cause, to show which pass it was.
const nestingError = (cause) =>
  Object.assign(new FrameError('E0102', 'Expression nesting limit exceeded'), { cause })
export function compile(source, options = {}) {
  try {
    return compileParsed(parse(source), options)
  } catch (e) {
    if (e instanceof RangeError) throw nestingError(e)
    throw e
  }
}
export function compileParsed(ast, { wasm = true, probeAt, verifyJS, editor } = {}) {
  try {
    const ir = validate(ast, probeAt, verifyJS, probeAt == null ? editor : undefined)
    return wasm ? linkScalars(ir) : ir
  } catch (e) {
    if (e instanceof RangeError) throw nestingError(e)
    throw e
  }
}

export { signature as callableSignature }
