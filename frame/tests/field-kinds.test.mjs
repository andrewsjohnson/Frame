import test from 'node:test'
import assert from 'node:assert/strict'
import { compile } from '../src/check.mjs'
import { runTests } from '../src/testing.mjs'
import { createTextInput } from '../src/text-input.mjs'
import { emitReact } from '../src/web.mjs'

const form = `component Visit() {
    state born = ""
    state at = ""
    state when = ""
    state count = ""
    state dose = ""
    let age = 2026 - year(toDate(born) ?? date(2026, 1, 1))
    let total = (toInt(count) ?? 0) * 2
    let half = (toFloat(dose) ?? 0.0) / 2.0
    let clock = hour(toTimeOfDay(at) ?? timeOfDay(0, 0))
    let day = dateText(dateOf(toDateTime(when) ?? dateTime(date(2000, 1, 1), timeOfDay(0, 0))))
    view {
        TextField("Born", bind born, kind: "date")
        TextField("At", bind at, kind: "time")
        TextField("When", bind when, kind: "datetime")
        TextField("Count", bind count, kind: "number")
        TextField("Dose", bind dose, kind: "decimal")
        Text("age {age} · total {total} · half {half} · {clock}h · {day}")
    }
}`
const code = (source) => {
  try {
    compile(source)
    return 'ok'
  } catch (error) {
    return error.code + ' ' + error.message + ' ' + error.hint
  }
}
const field = (kind, more = '') =>
  `component A() { state s = "" view { TextField("x", bind s, kind: "${kind}"${more}) } }`

test('a field can be a date, a time, both, a whole number or a decimal', () => {
  assert.equal(code(form), 'ok')
  for (const kind of ['date', 'time', 'datetime', 'number', 'decimal'])
    assert.equal(code(field(kind)), 'ok')
  assert.match(
    code(field('month')),
    /E0416 Expected a known input kind .*date, time, datetime, number, decimal/
  )
  // As with every kind, one line that updates at once.
  assert.match(code(field('date', ', lines: 2')), /E0416 A field with a kind has one line/)
  assert.match(code(field('number', ', commitOnBlur: true')), /E0416/)
  // The value is text, read with toDate, toInt and the rest.
  assert.match(
    code('component A() { state n = 0 view { TextField("x", bind n, kind: "number") } }'),
    /E0301 Expected String, found Int/
  )
})

// React with just enough in it to read what the field draws.
const React = {
  Fragment: 'fragment',
  useId: () => 'id',
  createElement: (type, props, ...children) => ({ type, props, children }),
  useState: (start) => [start, () => {}],
  useRef: (current) => ({ current }),
  useEffect() {},
  useLayoutEffect() {}
}
const draw = (p) => {
  const TextInput = createTextInput(React)
  // The field is the first thing drawn. A message about it would follow.
  return TextInput({ p: { label: 'x', value: { value: '' }, ...p }, bind() {}, attrs: {} }).children[0]
    .props
}

test('each kind asks the browser for the right control or keys', () => {
  assert.equal(draw({ kind: 'date' }).type, 'date')
  assert.equal(draw({ kind: 'time' }).type, 'time')
  assert.equal(draw({ kind: 'datetime' }).type, 'datetime-local')
  // A number is text, so nothing a person typed is ever thrown away unseen.
  assert.deepEqual(
    [draw({ kind: 'number' }).type, draw({ kind: 'number' }).inputMode],
    ['text', 'numeric']
  )
  assert.deepEqual(
    [draw({ kind: 'decimal' }).type, draw({ kind: 'decimal' }).inputMode],
    ['text', 'decimal']
  )
  for (const kind of ['date', 'time', 'datetime']) assert.equal(draw({ kind }).inputMode, undefined)
  // The kinds that were there before are drawn as before.
  assert.deepEqual(
    [draw({ kind: 'email' }).type, draw({ kind: 'email' }).inputMode],
    ['email', undefined]
  )
  assert.deepEqual([draw({}).type, draw({}).inputMode], ['text', undefined])
  assert.equal(draw({ kind: 'date' }).autoComplete, 'off')
  assert.match(emitReact(compile(field('datetime'))), /datetime-local/)
})

const run = (steps) =>
  runTests('import "./Visit.frame"\ntest "demo" {\nmount Visit()\n' + steps + '\n}', compile(form))
test('a test enters what a picker gives, and the program reads it', async () => {
  const result = await run(
    'enter "1990-03-08" into "Born"\nenter "14:30" into "At"\nenter "2026-03-08T09:05" into "When"\n' +
      'enter "12" into "Count"\nenter "0.5" into "Dose"\n' +
      'expect Text("age 36 · total 24 · half 0.25 · 14h · 2026-03-08")\n' +
      // An empty picker, and number text the program has to judge for itself.
      'enter "" into "Born"\nenter "12a" into "Count"\nenter "14:30:15" into "At"\n' +
      'expect Text("age 0 · total 0 · half 0.25 · 14h · 2026-03-08")'
  )
  assert.equal(result.failed, 0, result.results[0].error?.message)
})

test('a test cannot enter what a picker would never give', async () => {
  for (const [text, label, kind] of [
    ['March 8', 'Born', 'date'],
    ['2026-02-30', 'Born', 'date'],
    ['1990-3-8', 'Born', 'date'],
    ['2pm', 'At', 'time'],
    ['25:00', 'At', 'time'],
    ['2026-03-08 09:05', 'When', 'datetime'],
    ['2026-03-08T09:05Z', 'When', 'datetime']
  ]) {
    const result = await run(`enter "${text}" into "${label}"\nexpect Text()`)
    assert.equal(result.failed, 1, text)
    const error = result.results[0].error
    assert.equal(error.code, 'R1302')
    assert.match(error.message, new RegExp('^A ' + kind + ' field gives text such as "'))
    assert.match(error.hint, /Enter "" for a field that is empty/)
  }
})
