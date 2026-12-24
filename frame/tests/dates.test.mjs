import test from 'node:test'
import assert from 'node:assert/strict'
import { compile, mount, FrameError } from '../src/index.mjs'
import { normalize } from '../src/values.mjs'
import { timeBuiltins as time } from '../src/time.mjs'
import { emitReact, emitJS } from '../src/web.mjs'
import { compileProject } from '../src/project.mjs'
import { emitDeclarations } from '../src/declarations.mjs'

const wrap = (body) => `component A() {\n${body}\n}`
const text = (body, options) => {
  const m = mount(compile(wrap(body)), options)
  try {
    return m.getSnapshot().view[0].args.text
  } finally {
    m.dispose()
  }
}
const code = (source) => {
  try {
    compile(source)
  } catch (error) {
    assert.ok(error instanceof FrameError)
    return error.code + ' ' + error.message
  }
  return 'ok'
}

test('month ends, leap years and early years follow the calendar', () => {
  assert.equal(time.addMonths(time.date(2026, 1, 31), 1), '2026-02-28')
  assert.equal(time.addMonths(time.date(2028, 1, 31), 1), '2028-02-29')
  assert.equal(time.addMonths(time.date(2026, 1, 15), -2), '2025-11-15')
  assert.equal(time.addYears(time.date(2028, 2, 29), 1), '2029-02-28')
  assert.equal(time.addDays('0099-12-31', 1), '0100-01-01')
  assert.equal(time.daysBetween('2026-03-08', '2026-03-09'), 1)
  assert.equal(time.weekday('2026-12-24'), 4)
  assert.equal(time.weekday('2026-12-27'), 7)
  assert.equal(time.toDate('2026-02-29'), null)
  assert.equal(time.toDate('2026-2-9'), null)
  assert.throws(() => time.date(2026, 2, 29), /No such date/)
  assert.throws(() => time.addDays('9999-12-31', 1), /outside years/)
  assert.throws(() => time.addMonths('0001-01-01', -1), /outside years/)
})

test('every spelling of a moment becomes one UTC text', () => {
  const same = '2026-12-24T21:00:00.000Z'
  for (const s of ['2026-12-24T16:00-05:00', '2026-12-24T21:00:00Z', '2026-12-25T02:30:00+05:30'])
    assert.equal(time.toInstant(s), same)
  assert.equal(time.toInstant('2026-12-24T21:00:00.123456Z'), '2026-12-24T21:00:00.123Z')
  for (const s of ['2026-12-24T21:00:00', '2026-12-24', '2026-12-24T24:00Z', '2026-02-30T00:00Z'])
    assert.equal(time.toInstant(s), null)
  assert.equal(time.addHours(same, 3), '2026-12-25T00:00:00.000Z')
  assert.equal(time.secondsBetween(same, time.addMinutes(same, 2)), 120)
  assert.throws(() => time.secondsBetween('1900-01-01T00:00:00.000Z', same), /than an Int/)
})

test('dates compare and sort in time order, and take no arithmetic', () => {
  assert.equal(
    text(`let days = [date(2026, 3, 5), date(2025, 12, 31)].sortBy(d => d)
    view { Text("{days.map(d => d.dateText()).join(" ")} {date(2026, 1, 1) < date(2026, 1, 2)}") }`),
    '2025-12-31 2026-03-05 true'
  )
  assert.match(code(wrap('let x = date(2026,1,1) + 1 view { }')), /^E0301 (Arithmetic|Expected)/)
  assert.match(code(wrap('let x = date(2026,1,1) - date(2026,1,1) view { }')), /^E0301 Arithmetic/)
  assert.match(code(wrap('view { Text("{date(2026,1,1)}") }')), /^E0304/)
})

test('clock.instant reads the host clock inside actions only', () => {
  const source = `component A() {
  state at: Instant? = none
  action go() {
    let now = perform clock.instant()
    edit { at = now }
  }
  view { Button("Go", onPress: go) }
}`
  const m = mount(compile(source), { capabilities: { time: () => 2050 } })
  m.dispatch('go')
  assert.equal(m.getSnapshot().state.at, '1970-01-01T00:00:02.050Z')
  m.dispose()
  assert.match(code(wrap('let x = perform clock.instant() view { }')), /^E/)
})

test('values from a host are checked and normalized', () => {
  const ir = compile('record V { on: Date, at: Instant? } component A(v: V) { view { } }')
  const value = normalize(ir, 'V', { on: '2026-12-24', at: '2026-12-24T16:00:00-05:00' })
  assert.deepEqual({ ...value }, { on: '2026-12-24', at: '2026-12-24T21:00:00.000Z' })
  assert.throws(() => normalize(ir, 'V', { on: '2026-13-01', at: null }))
  assert.match(emitDeclarations(ir), /readonly on: string/)
})

test('a program with its own Date type or date functions keeps them', () => {
  const own = `record Date { label: String }
component A() { let d = Date("soon") view { Text(d.label) } }`
  assert.equal(code(own), 'ok')
  assert.match(emitDeclarations(compile(own.replace('A()', 'A(x: Date)'))), /FrameDate/)
  assert.match(code(own.replace('Date("soon")', 'date(2026, 1, 1)')), /^E0202/)
  assert.equal(code('fn day(n: Int) -> String = "d{n}" component A() { view { Text(day(1)) } }'), 'ok')
})

test('generated modules carry the date code only when they use it', async () => {
  assert.doesNotMatch(emitReact(compile(wrap('view { Text("hi") }'))), /parseInstant/)
  assert.match(emitReact(compile(wrap('view { Text("{year(date(2026, 1, 1))}") }'))), /parseInstant/)
  // A self-contained library runs the inlined runtime with nothing else loaded.
  const library = (source) =>
    emitJS(compileProject({ 'Lib.frame': source }, 'Lib.frame', { library: true, wasm: false }))
  const load = (source) =>
    import('data:text/javascript,' + encodeURIComponent(library(source)['index.mjs']))
  const dated = await load('export fn due(d: Date) -> Date = d.addDays(30)')
  assert.equal(dated.due('2026-12-24'), '2027-01-23')
  assert.throws(() => dated.due('tomorrow'))
  const plain = await load('export fn twice(n: Int) -> Int = n * 2')
  assert.equal(plain.twice(2), 4)
})

test('a program with its own Date or Instant still cannot interpolate it', () => {
  for (const own of ['record Date { s: String }', 'type Date = Soon | Later']) {
    const value = own.startsWith('record') ? 'Date("x")' : 'Soon'
    const source = `${own}\ncomponent A() { let d = ${value} view { Text("{d}") } }`
    assert.match(code(source), /^E0304/)
  }
  assert.match(code('record Instant { n: Int }\n' + wrap('view { Text("{Instant(1)}") }')), /^E0304/)
})

test('clock.instant is refused beside a program type named Instant', () => {
  const source = `record Instant { n: Int }
component A() {
  state at = Instant(1)
  action go() {
    let now = perform clock.instant()
    edit { at = now }
  }
  view { Text("{at.n}") }
}`
  assert.match(code(source), /^E2001 clock.instant/)
})
