import test from 'node:test'
import assert from 'node:assert/strict'
import { compile, mount, FrameError } from '../src/index.mjs'
import { normalize } from '../src/values.mjs'
import { timeBuiltins as time } from '../src/time.mjs'
import { emitReact, emitJS } from '../src/web.mjs'
import { compileProject } from '../src/project.mjs'
import { emitDeclarations } from '../src/declarations.mjs'
import { complete } from '../src/editor.mjs'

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

test('a time of day, and a date and time without a zone, are checked text', () => {
  assert.equal(time.timeOfDay(9, 30, 0), '09:30:00')
  // Seconds can be left out.
  assert.equal(text('view { Text(timeOfDayText(timeOfDay(9, 30))) }'), '09:30:00')
  assert.equal(text('view { Text(timeOfDayText(timeOfDay(9, 30, 15))) }'), '09:30:15')
  assert.match(code(wrap('let t = timeOfDay(9) view { }')), /^E0302/)
  assert.equal(time.toTimeOfDay('09:30'), '09:30:00')
  assert.equal(time.toTimeOfDay('23:59:59'), '23:59:59')
  for (const bad of ['24:00', '9:30', '09:60', '09:30:60', '09:30:00Z', 'noon'])
    assert.equal(time.toTimeOfDay(bad), null, bad)
  assert.throws(() => time.timeOfDay(24, 0, 0), /No such time of day/)
  const half = time.timeOfDay(17, 5, 9)
  assert.deepEqual([time.hour(half), time.minute(half), time.second(half)], [17, 5, 9])
  const slot = time.dateTime(time.date(2026, 12, 24), time.timeOfDay(9, 30, 0))
  assert.equal(slot, '2026-12-24T09:30:00')
  assert.deepEqual([time.dateOf(slot), time.timeOf(slot)], ['2026-12-24', '09:30:00'])
  assert.equal(time.toDateTime('2026-12-24T09:30'), slot)
  // With a zone it would be a moment, which is another type.
  for (const bad of [
    '2026-12-24T09:30:00Z',
    '2026-12-24T09:30:00+01:00',
    '2026-02-30T09:30',
    '2026-12-24',
    '2026-12-24 09:30'
  ])
    assert.equal(time.toDateTime(bad), null, bad)
  // Both compare and sort in time order.
  assert.equal(
    text(`let times = [timeOfDay(17, 0, 0), timeOfDay(8, 30, 0), timeOfDay(12, 0, 0)]
  view { Text(times.sortBy(t => t).map(t => timeOfDayText(t)).join(" ")) }`),
    '08:30:00 12:00:00 17:00:00'
  )
  assert.equal(text('view { Text("{timeOfDay(8, 0, 0) < timeOfDay(17, 30, 0)}") }'), 'true')
  assert.match(code(wrap('let t = timeOfDay(1, 2, 3) view { Text("{t}") }')), /^E0304.*\n?.*/)
  assert.match(
    code(wrap('let t = timeOfDay(1, 2, 3) + timeOfDay(1, 2, 3) view { }')),
    /^E0301 Arithmetic/
  )
})

test('a duration is written with a unit, adds up, and moves a moment', () => {
  assert.equal(text('view { Text("{inSeconds(90min)}") }'), '5400')
  assert.equal(text('view { Text("{inMinutes(1h + 30min - 30s)}") }'), '89')
  assert.equal(text('view { Text("{inHours(duration(2, 59, 59))}") }'), '2')
  assert.equal(text('view { Text("{inMilliseconds(1s + 250ms)}") }'), '1250')
  assert.equal(text('view { Text("{1h == 60min} {90min > 1h} {250ms < 1s}") }'), 'true true true')
  assert.equal(time.addDuration('2026-01-01T00:00:00.000Z', 5400000), '2026-01-01T01:30:00.000Z')
  assert.equal(time.durationBetween('2026-01-01T00:00:00.000Z', '2025-12-31T23:59:59.500Z'), -500)
  // Far more than an Int of seconds holds, and still exact.
  assert.equal(
    time.durationBetween('0001-01-01T00:00:00.000Z', '9999-12-31T23:59:59.999Z'),
    315537897599999
  )
  assert.throws(() => time.inSeconds(315537897599999), /Int can hold/)
  // In state it takes += and -=, and it can be negative.
  const m = mount(
    compile(`component A() {
    state total = 0s
    state waits: List<Duration> = []
    let back = -total
    action add() { edit { total += 5min waits = waits.append(total) } }
    action cut() { edit { total -= 90s } }
    view { Text("{inSeconds(total)} {inSeconds(back)} {waits.sortBy(w => w).map(w => "{inMinutes(w)}").join(",")}") }
}`)
  )
  for (const action of ['add', 'add', 'cut']) m.dispatch(action)
  assert.equal(m.getSnapshot().view[0].args.text, '510 -510 5,10')
  m.dispose()
  assert.match(code(wrap('view { Text("{90min}") }')), /^E0304/)
  // The existing delays still read the same units.
  assert.equal(
    code(
      'source api.search(term: String) -> List<String>\ncomponent A() { state term = "" resource r = api.search(term).debounce(300ms).latest() view { } }'
    ),
    'ok'
  )
})

test('a moment is read in a zone, and a local time is placed in one', () => {
  const ny = 'America/New_York'
  assert.equal(time.dateTimeIn('2026-03-08T06:59:59.000Z', ny), '2026-03-08T01:59:59')
  assert.equal(time.dateTimeIn('2026-03-08T07:00:00.750Z', ny), '2026-03-08T03:00:00')
  assert.equal(time.dateTimeIn('2026-03-08T07:00:00.000Z', 'Asia/Kathmandu'), '2026-03-08T12:45:00')
  assert.equal(time.instantIn('2026-06-01T09:30:00', ny), '2026-06-01T13:30:00.000Z')
  // Clocks went from 02:00 to 03:00, so 02:30 never happened. It moves on by the gap.
  assert.equal(time.instantIn('2026-03-08T02:30:00', ny), '2026-03-08T07:30:00.000Z')
  assert.equal(time.dateTimeIn('2026-03-08T07:30:00.000Z', ny), '2026-03-08T03:30:00')
  // Clocks went from 02:00 back to 01:00, so 01:30 happened twice. The earlier one is taken.
  assert.equal(time.instantIn('2026-11-01T01:30:00', ny), '2026-11-01T05:30:00.000Z')
  // A half-hour change.
  assert.equal(time.instantIn('2026-10-04T02:15:00', 'Australia/Lord_Howe'), '2026-10-03T15:45:00.000Z')
  assert.equal(time.dateTimeIn('2026-01-01T00:00:00.000Z', 'Mars/Base'), null)
  assert.equal(time.instantIn('2026-01-01T00:00:00', 'Mars/Base'), null)
  assert.equal(
    text(`let slot = dateTime(date(2026, 6, 1), timeOfDay(9, 30, 0))
  view { if let at = instantIn(slot, "America/New_York") { Text(instantText(at)) } else { Text("none") } }`),
    '2026-06-01T13:30:00.000Z'
  )
})

test('placing a local time in a zone agrees with the zone for every kind of hour', () => {
  const zones = [
    'America/New_York',
    'Europe/London',
    'Australia/Lord_Howe',
    'Asia/Kathmandu',
    'Pacific/Apia',
    'America/St_Johns',
    'Africa/Casablanca',
    'UTC'
  ]
  let seed = 3
  const next = (n) => (seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff) % n
  for (let i = 0; i < 4000; i++) {
    const zone = zones[next(zones.length)]
    // Whole seconds between 1975 and 2040.
    const ms = (157766400 + next(2051222400)) * 1000
    const instant = new Date(ms).toISOString()
    const local = time.dateTimeIn(instant, zone)
    const host = new Intl.DateTimeFormat('sv-SE', {
      timeZone: zone,
      dateStyle: 'short',
      timeStyle: 'medium'
    })
      .format(ms)
      .replace(' ', 'T')
    assert.equal(local, host, zone + ' ' + instant)
    const back = Date.parse(time.instantIn(local, zone))
    // Either the same moment, or the earlier of two that share this local time.
    assert.ok(back <= ms && ms - back <= 2 * 3600000, zone + ' ' + instant)
    assert.equal(time.dateTimeIn(new Date(back).toISOString(), zone), local)
  }
  // A local time that never happened lands just after the gap, at a real time.
  for (const [zone, gap] of [
    ['America/New_York', '2026-03-08T02:'],
    ['Europe/London', '2026-03-29T01:']
  ])
    for (let minute = 0; minute < 60; minute += 7) {
      const moved = time.dateTimeIn(
        time.instantIn(gap + String(minute).padStart(2, '0') + ':00', zone),
        zone
      )
      assert.equal(time.minute(time.timeOf(moved)), minute)
      assert.equal(time.hour(time.timeOf(moved)), +gap.slice(11, 13) + 1)
    }
})

test('the new types cross to a host as checked text and a whole number', () => {
  const ir = compile(
    'record V { opens: TimeOfDay, slot: DateTime, wait: Duration? } component A(v: V) { view { } }'
  )
  const value = normalize(ir, 'V', { opens: '09:30', slot: '2026-12-24T09:30', wait: 5400000 })
  assert.deepEqual({ ...value }, { opens: '09:30:00', slot: '2026-12-24T09:30:00', wait: 5400000 })
  for (const bad of [
    { opens: '25:00', slot: '2026-12-24T09:30', wait: null },
    { opens: '09:30', slot: '2026-12-24T09:30Z', wait: null },
    { opens: '09:30', slot: '2026-12-24T09:30', wait: 1.5 },
    { opens: '09:30', slot: '2026-12-24T09:30', wait: '90min' }
  ])
    assert.throws(() => normalize(ir, 'V', bad), JSON.stringify(bad))
  const types = emitDeclarations(ir)
  assert.match(types, /readonly opens: string/)
  assert.match(types, /readonly wait\??: number/)
  // A project's own types with these names keep working.
  const own = `record Duration { n: Int } record TimeOfDay { label: String }
component A() { let d = Duration(1) let t = TimeOfDay("late") view { Text("{d.n} {t.label}") } }`
  assert.equal(code(own), 'ok')
  assert.match(code(own.replace('Duration(1)', '90min')), /^E0301 A written duration/)
  assert.equal(code('fn hour(n: Int) -> String = "h{n}" component A() { view { Text(hour(1)) } }'), 'ok')
})

test('a duration scales by an Int, and two durations divide to a count', () => {
  const shown = (expr) => text(`view { Text("{${expr}}") }`)
  assert.equal(shown('inMinutes(15min * 4)'), '60')
  assert.equal(shown('inMinutes(4 * 15min + 1h)'), '120')
  assert.equal(shown('2h / 15min'), '8')
  // Both divisions round toward zero, as Int division does.
  assert.equal(shown('inMilliseconds(90s / 4)'), '22500')
  assert.equal(shown('inSeconds((0s - 90s) / 4)'), '-22')
  assert.equal(shown('inMilliseconds((0s - 1ms) / 2)'), '0')
  assert.equal(shown('100min / 45min'), '2')
  for (const [expr, message] of [
    ['inMinutes(1h / 0)', /Division by zero/],
    ['1h / 0s', /Division by zero/],
    ['inHours(duration(2147483647, 0, 0) * 2147483647)', /Duration is too long/],
    ['duration(2147483647, 0, 0) / 1ms', /More than an Int can hold/]
  ])
    assert.throws(() => shown(expr), message, expr)
  for (const wrong of ['15min * 15min', '15min * 1.5', '4 / 15min'])
    assert.match(code(wrap(`let d = ${wrong} view { }`)), /^E0301 A Duration/, wrong)
  // In state a duration takes *= with an Int.
  const m = mount(
    compile(`component A() {
    state wait = 10min
    action triple() { edit { wait *= 3 } }
    view { Text("{inMinutes(wait)}") }
}`)
  )
  m.dispatch('triple')
  assert.equal(m.getSnapshot().view[0].args.text, '30')
  m.dispose()
  assert.match(code(wrap('state t = 0s action a() { edit { t *= 2min } } view { }')), /^E0301/)
})

test('a duration is added to any value that reads a clock', () => {
  const slot = 'dateTime(date(2026, 3, 8), timeOfDay(1, 30))'
  const shown = (expr) => text(`view { Text(${expr}) }`)
  // A date and time has no zone, so this is plain clock arithmetic. In New York
  // that night the clocks changed, which only instantIn takes into account.
  assert.equal(shown(`dateTimeText(addDuration(${slot}, 90min))`), '2026-03-08T03:00:00')
  assert.equal(shown(`dateTimeText(addDuration(${slot}, 0s - 2h))`), '2026-03-07T23:30:00')
  // Both hold whole seconds, so a fraction of a second is dropped.
  assert.equal(shown(`dateTimeText(addDuration(${slot}, 1999ms))`), '2026-03-08T01:30:01')
  // A time of day goes round the clock face.
  assert.equal(shown('timeOfDayText(addDuration(timeOfDay(22, 0), 4h))'), '02:00:00')
  assert.equal(shown('timeOfDayText(addDuration(timeOfDay(1, 0), 0s - 90min))'), '23:30:00')
  assert.equal(shown('timeOfDayText(addDuration(timeOfDay(1, 0), 48h + 1s))'), '01:00:01')
  assert.equal(shown('timeOfDayText(addDuration(duration: 1h, value: timeOfDay(8, 0)))'), '09:00:00')
  assert.equal(shown(`"{inMinutes(durationBetween(${slot}, addDuration(${slot}, 95min)))}"`), '95')
  assert.equal(shown('"{inMinutes(durationBetween(timeOfDay(17, 30), timeOfDay(8, 0)))}"'), '-570')
  assert.throws(
    () => shown('dateTimeText(addDuration(dateTime(date(9999, 12, 31), timeOfDay(23, 0)), 2h))'),
    /outside years 0001 to 9999/
  )
  // An Instant still moves by exact milliseconds.
  assert.equal(time.addDuration('2026-01-01T00:00:00.000Z', 1500), '2026-01-01T00:00:01.500Z')
  for (const [wrong, message] of [
    ['addDuration(date(2026, 1, 1), 1h)', /needs an Instant, a DateTime or a TimeOfDay, found Date/],
    ['addDuration(5, 1h)', /found Int/],
    [`durationBetween(${slot}, timeOfDay(8, 0))`, /Expected DateTime, found TimeOfDay/],
    ['timeOfDay(8, 0) + 1h', /Arithmetic does not apply to TimeOfDay/],
    [`${slot} + 1h`, /Arithmetic does not apply to DateTime/]
  ])
    assert.match(code(wrap(`let v = ${wrong} view { }`)), message, wrong)
})

test('completion offers the two clock functions on each kind of value they take', () => {
  const offered = (type) => {
    const source = `component A(at: ${type}) { let x = at.`
    return complete(source, source.length, { explicit: true })
      .items.filter((item) => ['addDuration', 'durationBetween'].includes(item.name))
      .map((item) => item.detail)
  }
  for (const type of ['Instant', 'DateTime', 'TimeOfDay'])
    assert.deepEqual(offered(type), [
      `addDuration(duration: Duration) → ${type}`,
      `durationBetween(to: ${type}) → Duration`
    ])
  for (const type of ['Date', 'Duration', 'Int', 'String']) assert.deepEqual(offered(type), [], type)
})
