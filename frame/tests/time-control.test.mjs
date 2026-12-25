import test from 'node:test'
import assert from 'node:assert/strict'
import { compile, createServerPage, mount, splitProgram, FrameError } from '../src/index.mjs'
import { emitReact } from '../src/web.mjs'
import { timeFormat } from '../src/time-format.mjs'
import { drawTime, formatTime } from '../src/controls.mjs'

const one = (view, state = '') => {
  const m = mount(compile(`component A(at: Instant) { ${state} view { ${view} } }`), {
    props: { at: '2026-03-08T07:30:00Z' }
  })
  try {
    const args = m.getSnapshot().view[0].args
    // Languages separate AM and PM with a narrow space.
    return { ...args, text: args.text?.replace(/\u202f/g, ' ') ?? null }
  } finally {
    m.dispose()
  }
}
const code = (source) => {
  try {
    compile(source)
  } catch (error) {
    assert.ok(error instanceof FrameError, String(error))
    return error.code
  }
  return 'ok'
}

test('built-in wording matches the language rules it was read from', () => {
  const locales =
    'en-US en-GB fr-FR de-DE es-ES pt-BR it-IT nl-NL sv-SE pl-PL ru-RU ja-JP ko-KR zh-CN zh-TW hi-IN tr-TR da-DK fi-FI'.split(
      ' '
    )
  const zones = ['UTC', 'America/New_York', 'Asia/Kolkata', 'Australia/Lord_Howe']
  const moments = [
    '2026-01-01T00:00',
    '2026-03-08T07:30',
    '2026-06-15T12:00',
    '2026-11-30T23:59',
    '2009-09-09T09:09'
  ]
  const wrong = []
  for (const locale of locales)
    for (const date of ['short', 'medium', 'long', 'none'])
      for (const time of ['short', 'medium', 'none']) {
        if (date === 'none' && time === 'none') continue
        const format = timeFormat(locale, date, time)
        assert.ok(format, `${locale} ${date} ${time}`)
        for (const zone of zones)
          for (const moment of moments) {
            const ms = Date.parse(moment + 'Z')
            const host = new Intl.DateTimeFormat(locale, {
              calendar: 'gregory',
              numberingSystem: 'latn',
              timeZone: zone,
              ...(date !== 'none' && { dateStyle: date }),
              ...(time !== 'none' && { timeStyle: time })
            }).format(ms)
            const built = formatTime(ms, zone, format)
            // format() and formatToParts() differ in which spaces they use.
            const plain = (text) => text.replace(/\s/g, ' ')
            if (plain(built) !== plain(host)) wrong.push([locale, date, time, zone, moment, built, host])
          }
      }
  assert.deepEqual(wrong.slice(0, 8), [])
})

test('a zone decides the wording, and no zone leaves it to the browser', () => {
  assert.equal(one('Time(at, zone: "America/New_York")').text, 'Mar 8, 2026, 3:30 AM')
  assert.equal(one('Time(at, zone: "America/New_York", date: "none")').text, '3:30 AM')
  assert.equal(
    one('Time(at, zone: "UTC", locale: "fr-FR", date: "long", time: "none")').text,
    '8 mars 2026'
  )
  assert.equal(one('Time(at)').text, null)
  assert.equal(one('Time(at, zone: saved)', 'state saved: String? = none').text, null)
  assert.equal(one('Time(date(2026, 12, 24))').text, 'Dec 24, 2026')
  assert.throws(() => one('Time(at, zone: saved)', 'state saved = "Mars/Base"'), /Unknown time zone/)
})

test('Time rejects what it cannot show', () => {
  const c = (view) => code(`component A(at: Instant, s: String) { view { ${view} } }`)
  assert.equal(c('Time(at)'), 'ok')
  assert.equal(c('Time(s)'), 'E0301')
  assert.equal(c('Time(at, zone: "Nowhere/City")'), 'E0420')
  assert.equal(c('Time(at, locale: s)'), 'E0420')
  assert.equal(c('Time(at, locale: "zz-ZZ")'), 'E0420')
  assert.equal(c('Time(at, date: "huge")'), 'E0420')
  assert.equal(c('Time(at, date: "none", time: "none")'), 'E0420')
  assert.equal(c('Time(date(2026, 1, 1), zone: "UTC")'), 'E0420')
  assert.equal(c('Time(date(2026, 1, 1), time: "short")'), 'E0420')
})

test('a program with its own Time component keeps it', () => {
  assert.equal(
    code(
      'component Time(label: String) { view { Text(label) } } component A() { view { Time("noon") } }'
    ),
    'ok'
  )
})

test('an era in the pattern of a language is written as that language writes it', () => {
  const thai = timeFormat('th-TH', 'long', 'none')
  for (const day of ['0001-06-01', '0987-06-01', '2026-06-01']) {
    const ms = Date.parse(day)
    const host = new Intl.DateTimeFormat('th-TH', {
      calendar: 'gregory',
      numberingSystem: 'latn',
      timeZone: 'UTC',
      dateStyle: 'long'
    }).format(ms)
    assert.equal(formatTime(ms, 'UTC', thai), host)
  }
})

const h = (type, props, ...children) => ({ type, props: props ?? {}, children: children.flat(9) })

test('a server page writes zoned text, and generated code carries the formatter', () => {
  const ir = compile(`server component Page(at: Instant, zone: String) {
    view { Time(at, zone: zone, time: "medium") Time(date(2026, 12, 24), date: "long") }
}`)
  const page = createServerPage(
    { createElement: h, Fragment: 'f', Suspense: 's' },
    splitProgram(ir),
    null,
    {}
  )
  const times = []
  const walk = (node) => {
    if (!node || typeof node !== 'object') return
    if (node.type === 'time') times.push([node.props.dateTime, ...node.children])
    node.children.forEach(walk)
  }
  walk(page({ at: '2026-03-08T07:30:05Z', zone: 'Asia/Tokyo' }))
  assert.deepEqual(
    times.map(([moment, text]) => [moment, text.replace(/\u202f/g, ' ')]),
    [
      ['2026-03-08T07:30:05.000Z', 'Mar 8, 2026, 4:30:05 PM'],
      ['2026-12-24', 'December 24, 2026']
    ]
  )
  assert.throws(() => page({ at: '2026-03-08T07:30:05Z', zone: 'Mars/Base' }), /Unknown time zone/)
  assert.match(
    emitReact(compile('component A(at: Instant) { view { Time(at) } }')),
    /function formatTime/
  )
  assert.doesNotMatch(emitReact(compile('component A() { view { Text("x") } }')), /function formatTime/)
})

test('without a zone the server sends no wording and the browser fills it in', () => {
  const format = timeFormat('en-US', 'medium', 'short')
  const args = { value: '2026-03-08T07:30:00Z', text: null, format }
  const draw = (store) => {
    const node = drawTime(h, args, { key: 'k' }, store)
    return node.type({ ...node.props })
  }
  // While React hydrates it asks for the server's answer, which is no zone.
  const hydrating = draw((subscribe, client, server) => server())
  assert.deepEqual(
    [hydrating.type, hydrating.props.dateTime, hydrating.children],
    ['time', args.value, [null]]
  )
  const running = draw((subscribe, client) => client())
  const zone = new Intl.DateTimeFormat().resolvedOptions().timeZone
  assert.deepEqual(running.children, [formatTime(Date.parse(args.value), zone, format)])
})

test('many moments in one zone share a clock', () => {
  const format = timeFormat('en-US', 'medium', 'short')
  const made = Intl.DateTimeFormat
  let count = 0
  Intl.DateTimeFormat = function (...a) {
    count++
    return new made(...a)
  }
  try {
    for (let i = 0; i < 500; i++) formatTime(1.7e12 + i * 6e7, 'Europe/Vilnius', format)
    // Names from data cannot grow the set of clocks without limit.
    for (let i = 0; i < 500; i++) assert.throws(() => formatTime(0, 'No/Zone' + i, format))
  } finally {
    Intl.DateTimeFormat = made
  }
  assert.equal(count, 501)
})
