import { Parser, FrameError, fail, unescapeString } from './parser.mjs'
import { widgets } from './check.mjs'
import { isTimeZone } from './controls.mjs'
import { timeBuiltins } from './time.mjs'
import { normalize } from './machine.mjs'

// A language's own rules put spaces nobody types into a date, such as the
// narrow one before AM. A test reads and writes each as an ordinary space.
export const plainSpaces = (text) => text?.replace(/[\u00a0\u2009\u202f]/g, ' ')

// How a test writes each kind of date and time.
const written = {
  Date: '"2026-03-08"',
  Instant: '"2026-03-08T12:00:00Z"',
  TimeOfDay: '"14:30:00"',
  DateTime: '"2026-03-08T14:30:00"'
}

// A test imports a program, never the other way around. Reuse the Frame
// scanner, arguments and paths, but allow only data in a test expression.
class TestParser extends Parser {
  quoted() {
    const t = this.t
    if (t.k !== 'string') fail(t, 'Expected a quoted string', 'E1300')
    this.i++
    try {
      return unescapeString(t.v.slice(1, -1))
    } catch {
      fail(t, 'Invalid string escape', 'E1300')
    }
  }
  expr() {
    const t = this.t
    const at = t.at
    if (t.k === 'string') return { k: 'literal', at, type: 'String', value: this.quoted() }
    if (this.eat('-')) {
      const n = this.t
      // -90min is a length of time. The unit follows the number with no space.
      const unit = this.ts[this.i + 1]
      if (n.k === 'int' && unit?.at === n.at + n.v.length && ['ms', 's', 'min', 'h'].includes(unit.v)) {
        const span = this.atom()
        return { ...span, at, value: -span.value || 0 }
      }
      if (n.k === 'float') {
        this.i++
        return { k: 'literal', at, type: 'Float', value: -Number(n.v) }
      }
      if (n.k !== 'int' || Number(n.v) > 2147483648) fail(n, 'Expected a signed 32-bit integer', 'E1310')
      this.i++
      return { k: 'literal', at, type: 'Int', value: -Number(n.v) || 0 }
    }
    if (t.k === 'int' || t.k === 'float' || t.k === 'color' || t.v === 'true' || t.v === 'false')
      return this.atom()
    if (this.eat('[')) return { k: 'list', at, items: this.many(']', () => this.expr(), true) }
    if (t.k !== 'id') fail(t, 'Expected a data literal or constructor', 'E1311')
    const name = this.name()
    return { k: 'ctor', at, name, args: this.t.v === '(' ? this.args() : null }
  }
  duration() {
    const n = this.t,
      unit = this.ts[this.i + 1]
    const scale = { ms: 1, s: 1000, min: 60000, h: 3600000 }
    if (
      n.k !== 'int' ||
      !unit ||
      n.at + n.v.length !== unit.at ||
      !Object.hasOwn(scale, unit.v) ||
      Number(n.v) * scale[unit.v] > 86400000
    )
      fail(
        n,
        'Use a whole duration from 0ms to 24h',
        'E1306',
        'Write ms, s, min or h directly after the number.'
      )
    this.i += 2
    return Number(n.v) * scale[unit.v]
  }
  assertion() {
    const site = this.t
    if (site.v === 'calls' && this.ts[this.i + 1].v !== '.') {
      this.i++
      const target = this.path()
      this.need('==')
      return { kind: 'calls', name: target.path.join('.'), site: target, value: this.expr() }
    }
    if (this.eat('state')) {
      this.need('.')
      const target = this.path()
      this.need('==')
      return { kind: 'state', name: target.path.join('$'), site: target, value: this.expr() }
    }
    if (this.ts[this.i + 1]?.v === '.') {
      const { path } = this.path()
      const field = path.pop()
      if (field === 'aborted' && path.length === 1) {
        this.need('==')
        return { kind: 'signal', name: path[0], field, site, value: this.expr() }
      }
      if (field !== 'pending' && field !== 'error')
        fail(this.ts[this.i - 1], 'Expected an action status field', 'E1308', 'Use .pending or .error.')
      this.need('==')
      return {
        kind: 'status',
        field,
        name: path.join('$'),
        site,
        value: field === 'error' && this.eat('none') ? null : this.expr()
      }
    }
    const mode = this.eat('absent') || this.eat('enabled') || this.eat('disabled') ? site.v : 'present'
    const target = this.t,
      widget = this.name()
    if (!Object.hasOwn(widgets, widget)) fail(target, 'Unknown widget ' + widget, 'E1307')
    if (
      (mode === 'enabled' || mode === 'disabled') &&
      !['Button', 'Select', 'TextField', 'Toggle', 'Slider', 'Palette'].includes(widget)
    )
      fail(site, 'Only a control that can be turned off has an enabled state', 'E1307')
    this.need('(')
    let label
    if (this.t.v !== ')') {
      // A Time has no label of its own. Its text is the date as a reader sees it.
      if (widget !== 'Time' && !widgets[widget].some((p) => ['label', 'text', 'alt'].includes(p.name)))
        fail(this.t, widget + ' has no text label', 'E1307')
      label = this.quoted()
      if (widget === 'Time') label = plainSpaces(label)
    }
    this.need(')')
    return { kind: 'widget', widget, mode, ...(label === undefined ? {} : { label }) }
  }
  step() {
    const t = this.t,
      { v: k, at } = t
    this.i++
    switch (k) {
      case 'mount': {
        const site = this.t,
          name = this.name()
        const args = this.args()
        const step = { k, at, site, name, args }
        if (this.eat('stub')) {
          this.need('react')
          step.stubReact = true
        }
        // The present moment and the reader's zone, which a browser would
        // supply. Either may come first.
        for (;;) {
          const key = this.t.v === 'at' ? 'now' : this.t.v === 'in' ? 'zone' : null
          if (!key || this.ts[this.i + 1]?.k !== 'string') break
          if (step[key] !== undefined)
            fail(this.t, 'Give a test one ' + (key === 'now' ? 'moment' : 'zone'), 'E1312')
          this.i++
          step[key + 'At'] = { at: this.t.at }
          step[key] = this.quoted()
        }
        return step
      }
      case 'let': {
        const handleAt = this.t,
          handle = this.name()
        this.need('=')
        this.need('take')
        const site = this.path()
        return { k: 'take', at, handle, handleAt, name: site.path.join('.'), site, args: this.args() }
      }
      case 'resolve':
      case 'reject': {
        const handleAt = this.t,
          handle = this.name()
        this.need('with')
        return { k, at, handle, handleAt, value: this.expr() }
      }
      case 'press':
        return { k, at, label: this.quoted() }
      case 'enter': {
        const value = this.quoted()
        this.need('into')
        return { k, at, value, label: this.quoted() }
      }
      case 'choose': {
        const value = this.quoted()
        this.need('from')
        return { k, at, value, label: this.quoted() }
      }
      case 'advance':
        return { k, at, ms: this.duration() }
      case 'expect':
        return { k, at, ...this.assertion() }
      default:
        fail(
          t,
          'Unknown test step ' + k,
          'E1300',
          'Use mount, press, enter, choose, let, resolve, reject, advance or expect.'
        )
    }
  }
  suite() {
    this.need('import')
    const target = this.t,
      entry = this.quoted()
    if (
      entry.length > 512 ||
      !/^\.\.?\//.test(entry) ||
      !entry.endsWith('.frame') ||
      entry.endsWith('.test.frame') ||
      !entry.split('/').every((p) => p === '.' || p === '..' || /^[\w-]+(?:\.[\w-]+)*$/.test(p))
    )
      fail(
        target,
        'Expected a relative path to a Frame program',
        'E1301',
        'For example, import "../examples/Counter.frame".'
      )
    const cases = [],
      names = new Set()
    while (this.t.k !== 'end') {
      const at = this.t.at
      this.need('test')
      const title = this.t,
        name = this.quoted()
      if (!name.trim() || names.has(name) || /[\u0000-\u001f\u007f]/.test(name))
        fail(title, 'Each test needs a distinct nonempty, single-line name', 'E1302')
      names.add(name)
      this.need('{')
      if (this.t.v !== 'mount') fail(this.t, 'Start each test with mount', 'E1303')
      const steps = []
      while (!this.eat('}')) {
        if (this.t.k === 'end') fail(this.t, "Missing '}'", 'E1300')
        if (steps.length && this.t.v === 'mount') fail(this.t, 'Mount only once per test', 'E1303')
        steps.push(this.step())
      }
      if (!steps.some((s) => s.k === 'expect'))
        fail(title, 'Each test needs at least one expect', 'E1302')
      cases.push({ name, at, steps })
    }
    if (!cases.length) fail(this.t, 'Expected at least one test', 'E1302')
    return { entry, at: target.at, cases }
  }
}

export function parseTests(text) {
  if (text.length > 100000) throw new FrameError('E1300', 'Test file exceeds 100,000 characters')
  try {
    return new TestParser(text).suite()
  } catch (e) {
    if (e instanceof RangeError) throw new FrameError('E1300', 'Test data nesting limit exceeded')
    if (e instanceof FrameError && e.code === 'E0100') e.code = 'E1300'
    throw e
  }
}

// A linked program can use private names and imported aliases. Prefer the
// entry module's scope, then accept an unambiguous name from a dependency.
function symbols(ir) {
  const files = ir.project?.files ?? []
  const entry = files.find((f) => f.file === ir.project.entry)
  const ids = new Map(),
    labels = new Map()
  for (const f of files)
    for (const [name, id] of Object.entries(f.symbols)) {
      if (!ids.has(name) || f === entry) ids.set(name, id)
      else if (ids.get(name) !== id && !Object.hasOwn(entry.symbols, name)) ids.set(name, null)
      labels.set(id, name)
    }
  return {
    id(name) {
      return ids.has(name) ? ids.get(name) : name
    },
    label(type) {
      return type.replace(/[a-zA-Z_]\w*/g, (s) => labels.get(s) ?? s)
    }
  }
}
function dataChecker(ir, { id, label }) {
  function args(call, params) {
    const inputs = new Map()
    let named = false
    for (const [i, a] of call.args.entries()) {
      if (named && !a.name) fail(a, 'Put positional arguments before named arguments', 'E1309')
      if (a.name) named = true
      const param = a.name ? params.find((f) => f.name === a.name) : params[i]
      if (!param || inputs.has(param.name))
        fail(a, 'Unknown or repeated argument ' + (a.name ?? i + 1) + ' in ' + call.name, 'E1309')
      if (param.positional !== undefined && param.positional === Boolean(a.name))
        fail(a, 'Pass ' + param.name + (param.positional ? ' positionally' : ' by name'), 'E1309')
      inputs.set(param.name, checked(a.value, param.type))
    }
    for (const p of params)
      if (!p.init && p.type !== 'View?' && !p.type.startsWith('?<') && !inputs.has(p.name))
        fail(call.site ?? call, 'Missing ' + p.name + ' in ' + call.name, 'E1309')
    return Object.fromEntries(
      params.filter((p) => inputs.has(p.name)).map((p) => [p.name, inputs.get(p.name)])
    )
  }
  function read(v, type) {
    if (type.startsWith('?<'))
      return v.k === 'ctor' && v.name === 'none' && !v.args ? null : read(v, type.slice(2, -1))
    if (v.k === 'literal' && v.type === type) return v.value
    // A date or a time is written as text, as a server would send it.
    if (v.k === 'literal' && v.type === 'String' && Object.hasOwn(written, type)) return v.value
    const base = type.split('<')[0],
      arg = type.slice(base.length + 1, -1)
    if (base === 'List' && v.k === 'list') return v.items.map((item) => read(item, arg))
    const rec = ir.records.find((r) => r.name === type)
    const sum = ir.unions.find((u) => u.name === base)
    if (rec && v.k === 'ctor' && id(v.name) === type && v.args) return args(v, rec.params)
    if (sum && v.k === 'ctor') {
      const variant = sum.variants.find((item) => item.name === id(v.name))
      if (variant) {
        const params = variant.types.map((t, i) => ({
          name: 'value' + i,
          type: sum.param ? t.replace(/[a-zA-Z_]\w*/g, (key) => (key === sum.param ? arg : key)) : t
        }))
        return { tag: variant.name, values: Object.values(args({ ...v, args: v.args ?? [] }, params)) }
      }
    }
    if (
      !rec &&
      !sum &&
      !['List', 'Int', 'Float', 'Bool', 'String', 'Color', 'Length', 'Duration'].includes(base) &&
      !Object.hasOwn(written, base)
    )
      fail(v, 'Tests need data values, found ' + label(type), 'E1311')
    const found = v.k === 'literal' ? v.type : v.k === 'list' ? 'List' : v.name
    fail(v, 'Expected ' + label(type) + ', found ' + found, 'E1310')
  }
  function checked(v, type) {
    const value = read(v, type)
    try {
      return normalize(ir, type, value)
    } catch {
      const base = type.replace(/^\?<|>$/g, '')
      fail(
        v,
        'Invalid ' + label(type) + ' data',
        'E1310',
        Object.hasOwn(written, base) ? 'Write it as ' + written[base] + '.' : undefined
      )
    }
  }
  return { args, checked }
}

export function checkTests(text, ir) {
  const suite = parseTests(text)
  const names = symbols(ir)
  const { args, checked } = dataChecker(ir, names)
  function provider(step) {
    const decl = ir.sources.find((s) => s.name === names.id(step.name))
    if (!decl || decl.placement === 'server')
      fail(step.site, 'Unknown client provider ' + step.name, 'E1304')
    return decl
  }
  for (const test of suite.cases) {
    const handles = new Map()
    let component
    test.steps = test.steps.map((step) => {
      const { k, at } = step
      switch (k) {
        case 'mount': {
          component = ir.components.find((c) => c.name === names.id(step.name))
          if (!component || component.react || component.placement === 'server')
            fail(step.site, 'Expected a Frame client component, found ' + step.name, 'E1303')
          if (step.now !== undefined && timeBuiltins.toInstant(step.now) === null)
            fail(step.nowAt, 'Expected a moment such as "2026-03-08T12:00:00Z" after at', 'E1312')
          if (step.zone !== undefined && !isTimeZone(step.zone))
            fail(
              step.zoneAt,
              'Unknown time zone ' + step.zone,
              'E1312',
              'Use a name such as "America/New_York", an offset such as "+05:30", or "UTC".'
            )
          return {
            k,
            at,
            name: component.name,
            args: args(step, component.params),
            ...(step.stubReact && { stubReact: true }),
            ...(step.now !== undefined && { now: timeBuiltins.toInstant(step.now) }),
            ...(step.zone !== undefined && { zone: step.zone })
          }
        }
        case 'take': {
          if (handles.has(step.handle)) fail(step.handleAt, 'Repeated handle ' + step.handle, 'E1305')
          const decl = provider(step)
          handles.set(step.handle, decl)
          return { k, at, handle: step.handle, name: decl.name, args: args(step, decl.params) }
        }
        case 'resolve':
        case 'reject': {
          const decl = handles.get(step.handle)
          if (!decl)
            fail(
              step.handleAt,
              handles.has(step.handle)
                ? 'Handle already settled ' + step.handle
                : 'Unknown handle ' + step.handle,
              'E1305'
            )
          handles.set(step.handle, null)
          const value = checked(
            step.value,
            k === 'reject' ? (decl.failureType ?? 'String') : decl.result
          )
          if (k === 'reject' && !decl.failureType && !value.trim())
            fail(step.value, 'Supply a nonempty error message', 'E1310')
          return { k, at, handle: step.handle, value }
        }
        case 'expect': {
          const { kind, name, field, site } = step
          if (kind === 'widget') return step
          if (kind === 'signal') {
            if (!handles.get(name))
              fail(site, 'Expected an unsettled request handle, found ' + name, 'E1305')
            return { k, at, kind, name, field, value: checked(step.value, 'Bool') }
          }
          if (kind === 'calls') {
            const decl = provider(step),
              value = checked(step.value, 'Int')
            if (value < 0) fail(step.value, 'Expected a nonnegative call count', 'E1308')
            return { k, at, kind, name: decl.name, value }
          }
          if (kind === 'state') {
            const slot = component.fields.find((f) => f.k === 'state' && f.name === name)
            if (!slot) fail(site, 'Unknown state field ' + name.replaceAll('$', '.'), 'E1308')
            return { k, at, kind, name, value: checked(step.value, slot.type) }
          }
          if (!component.actions.some((a) => a.name === name))
            fail(site, 'Unknown action ' + name.replaceAll('$', '.'), 'E1308')
          const value =
            step.value === null ? null : checked(step.value, field === 'pending' ? 'Bool' : 'String')
          return { k, at, kind, name, field, value }
        }
        default:
          return step
      }
    })
  }
  return suite
}
