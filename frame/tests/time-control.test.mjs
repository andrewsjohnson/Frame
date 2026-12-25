import test from 'node:test'
import assert from 'node:assert/strict'
import { compile, createServerPage, mount, splitProgram, FrameError } from '../src/index.mjs'
import { timeBuiltins } from '../src/time.mjs'
import { emitReact } from '../src/web.mjs'
import { patternFormat, relativeFormat, timeFormat } from '../src/time-format.mjs'
import { drawTime, fixedOffset, formatTime, relativeText } from '../src/controls.mjs'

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
  // A name the host does not know still shows the moment, in UTC and marked.
  assert.equal(
    one('Time(at, zone: saved)', 'state saved = "Mars/Base"').text,
    'Mar 8, 2026, 7:30 AM UTC'
  )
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

test('a written pattern places each part, with names in the chosen language', () => {
  const text = (view) => one(view).text
  assert.equal(
    text(`Time(at, zone: "America/New_York", pattern: "EEE d MMM yyyy 'at' h:mm a")`),
    'Sun 8 Mar 2026 at 3:30 AM'
  )
  assert.equal(text('Time(at, zone: "UTC", pattern: "yyyy-MM-dd HH:mm:ss")'), '2026-03-08 07:30:00')
  assert.equal(text(`Time(at, zone: "Asia/Tokyo", pattern: "H 'o''clock', yy")`), "16 o'clock, 26")
  // Beside a day, Russian writes the month in another form.
  assert.equal(
    text('Time(at, zone: "UTC", locale: "ru-RU", pattern: "EEEE d MMMM")'),
    'воскресенье 8 марта'
  )
  assert.equal(text('Time(at, zone: "UTC", locale: "ru-RU", pattern: "MMMM yyyy")'), 'март 2026')
  assert.equal(
    text('Time(date(2026, 12, 24), locale: "fr-FR", pattern: "EEEE dd/MM/yy")'),
    'jeudi 24/12/26'
  )
  // Without a zone the browser fills it in, as with the styles.
  assert.equal(text('Time(at, pattern: "HH:mm")'), null)
  // Every weekday name sits on its own day.
  const days = patternFormat('en-US', 'EEEE', true)
  for (let d = 1; d <= 7; d++) {
    const ms = Date.UTC(2026, 1, d)
    assert.equal(
      formatTime(ms, 'UTC', days),
      new Intl.DateTimeFormat('en-US', { weekday: 'long', timeZone: 'UTC' }).format(ms)
    )
  }
})

test('a pattern or a relative time that cannot work is refused', () => {
  const c = (view) => code(`component A(at: Instant, s: String) { view { ${view} } }`)
  for (const view of [
    'Time(at, pattern: "QQQ")',
    'Time(at, pattern: "yyy")',
    'Time(at, pattern: s)',
    `Time(at, pattern: "'at")`,
    'Time(at, pattern: "--")',
    'Time(at, pattern: "yyyy", date: "long")',
    'Time(date(2026, 1, 1), pattern: "HH")',
    'Time(at, pattern: "yyyy", locale: "zz-ZZ")',
    'Time(at, relative: true, zone: "UTC")',
    'Time(at, relative: true, pattern: "yyyy")',
    'Time(at, relative: s == "a")',
    'Time(at, relative: true, locale: "zz-ZZ")'
  ])
    assert.equal(c(view), 'E0420', view)
  for (const view of [
    'Time(at, relative: true)',
    'Time(at, relative: false, zone: "UTC")',
    'Time(date(2026, 1, 1), relative: true)',
    'Time(at, relative: true, locale: "fr-FR")'
  ])
    assert.equal(c(view), 'ok', view)
  // The wording changes as time passes, and a server component is written once.
  assert.equal(code('server component A(at: Instant) { view { Time(at, relative: true) } }'), 'E0421')
  assert.equal(code('server component A(at: Instant) { view { Time(at, pattern: "HH") } }'), 'E0421')
})

test('relative wording matches the language rules for every count it can show', () => {
  const locales =
    'en-US fr-FR de-DE es-ES pt-BR it-IT nl-NL sv-SE pl-PL ru-RU uk-UA cs-CZ sl-SI lt-LT lv-LV ro-RO ar-EG he-IL ja-JP ko-KR zh-CN hi-IN tr-TR fi-FI cy-GB ga-IE'.split(
      ' '
    )
  const now = Date.UTC(2026, 5, 15, 12)
  const wrong = []
  for (const locale of locales) {
    const words = relativeFormat(locale)
    const host = new Intl.RelativeTimeFormat(locale, { numeric: 'always', numberingSystem: 'latn' })
    const check = (seconds, n, unit) => {
      for (const sign of [-1, 1]) {
        const built = relativeText(new Date(now + sign * seconds * 1000).toISOString(), now, words)
        const expected = host.format(sign * n, unit)
        if (built !== expected) wrong.push([locale, unit, sign * n, built, expected])
      }
    }
    for (let n = 1; n < 60; n++) check(n * 60, n, 'minute')
    for (let n = 1; n < 24; n++) check(n * 3600, n, 'hour')
    for (let n = 1; n < 7; n++) check(n * 86400, n, 'day')
    for (let n = 1; n <= 4; n++) check(n * 7 * 86400, n, 'week')
    for (let n = 1; n <= 12; n++) check(n * 30 * 86400, n, 'month')
    // Far more years than the table holds, to check that the words repeat.
    for (let n = 1; n <= 7000; n += n < 400 ? 1 : 37) check(n * 365 * 86400, n, 'year')
  }
  assert.deepEqual(wrong.slice(0, 8), [])
})

test('relative text counts from the present, and a date from the day of the reader', () => {
  const words = relativeFormat('en-US')
  const now = Date.UTC(2026, 2, 8, 12)
  const ago = (seconds) => relativeText(new Date(now - seconds * 1000).toISOString(), now, words)
  assert.deepEqual(
    [
      0,
      59,
      60,
      3599,
      3600,
      86399,
      86400,
      6 * 86400,
      7 * 86400,
      29 * 86400,
      30 * 86400,
      364 * 86400,
      365 * 86400
    ].map(ago),
    [
      'now',
      'now',
      '1 minute ago',
      '59 minutes ago',
      '1 hour ago',
      '23 hours ago',
      '1 day ago',
      '6 days ago',
      '1 week ago',
      '4 weeks ago',
      '1 month ago',
      '12 months ago',
      '1 year ago'
    ]
  )
  assert.equal(relativeText(new Date(now + 90 * 60000).toISOString(), now, words), 'in 1 hour')
  assert.equal(ago(2500 * 365 * 86400), '2,500 years ago')
  const local = new Date(2026, 2, 8, 23, 30)
  const day = (offset) => {
    const d = new Date(2026, 2, 8 + offset)
    const text = [d.getFullYear(), d.getMonth() + 1, d.getDate()]
      .map((n) => String(n).padStart(2, '0'))
      .join('-')
    return relativeText(text, local.getTime(), words)
  }
  assert.deepEqual([-400, -40, -8, -2, -1, 0, 1, 2, 10].map(day), [
    '1 year ago',
    '1 month ago',
    '1 week ago',
    '2 days ago',
    'yesterday',
    'today',
    'tomorrow',
    'in 2 days',
    'in 1 week'
  ])
})

test('relative times share one timer, redraw only when the words change, and stop', () => {
  const format = relativeFormat('en-US')
  const real = { setInterval, clearInterval, now: Date.now }
  const timers = new Map()
  let ids = 0
  let clock = Date.UTC(2026, 2, 8, 12)
  globalThis.setInterval = (run, ms) => (timers.set(++ids, { run, ms }), ids)
  globalThis.clearInterval = (id) => timers.delete(id)
  Date.now = () => clock
  try {
    const shown = []
    const mount = (value) => {
      const node = drawTime(h, { value, text: null, format }, { key: value })
      let stop
      const state = { text: undefined }
      const store = (subscribe, client) => {
        state.read = client
        stop ??= subscribe(() => (state.text = client()))
        return (state.text = client())
      }
      const drawn = node.type({ ...node.props, store })
      shown.push(state)
      assert.deepEqual([drawn.type, drawn.children], ['time', [state.text]])
      return () => stop()
    }
    const stops = [
      mount(new Date(clock - 30000).toISOString()),
      mount(new Date(clock - 59 * 60000).toISOString())
    ]
    assert.deepEqual(
      shown.map((s) => s.text),
      ['now', '59 minutes ago']
    )
    assert.deepEqual(
      [...timers.values()].map((t) => t.ms),
      [10000]
    )
    clock += 30000
    for (const { run } of timers.values()) run()
    assert.deepEqual(
      shown.map((s) => s.text),
      ['1 minute ago', '59 minutes ago']
    )
    clock += 60000
    for (const { run } of timers.values()) run()
    assert.deepEqual(
      shown.map((s) => s.text),
      ['2 minutes ago', '1 hour ago']
    )
    stops[0]()
    assert.equal(timers.size, 1)
    stops[1]()
    assert.equal(timers.size, 0)
    // While React hydrates, the answer is the server's, which is no wording.
    const node = drawTime(h, { value: '2026-03-08T11:00:00Z', text: null, format }, { key: 'k' })
    const hydrating = node.type({ ...node.props, store: (subscribe, client, server) => server() })
    assert.deepEqual(hydrating.children, [null])
  } finally {
    Object.assign(globalThis, { setInterval: real.setInterval, clearInterval: real.clearInterval })
    Date.now = real.now
  }
})

test('a time of day and a zoneless date and time read the same everywhere', () => {
  const text = (view) => one(view).text.replace(/\u202f/g, ' ')
  const slot = 'dateTime(date(2026, 12, 24), timeOfDay(9, 30, 0))'
  assert.equal(text('Time(timeOfDay(9, 5, 0))'), '9:05 AM')
  assert.equal(text('Time(timeOfDay(17, 5, 9), time: "medium", locale: "de-DE")'), '17:05:09')
  assert.equal(text('Time(timeOfDay(0, 0, 0), pattern: "h:mm a")'), '12:00 AM')
  assert.equal(text(`Time(${slot})`), 'Dec 24, 2026, 9:30 AM')
  assert.equal(
    text(`Time(${slot}, date: "long", time: "medium", locale: "fr-FR")`),
    '24 décembre 2026 à 09:30:00'
  )
  assert.equal(text(`Time(${slot}, pattern: "EEE d MMM, HH:mm")`), 'Thu 24 Dec, 09:30')
  assert.equal(one('Time(timeOfDay(9, 5, 0))').value, '09:05:00')
  const c = (view) => code(`component A() { view { ${view} } }`)
  for (const view of [
    'Time(timeOfDay(9, 5, 0), zone: "UTC")',
    'Time(timeOfDay(9, 5, 0), date: "long")',
    'Time(timeOfDay(9, 5, 0), pattern: "yyyy")',
    'Time(timeOfDay(9, 5, 0), relative: true)',
    `Time(${slot}, zone: "UTC")`,
    `Time(${slot}, relative: true)`
  ])
    assert.equal(c(view), 'E0420', view)
  assert.equal(c('Time(90min)'), 'E0301')
  // Neither depends on a zone, so a server component can write them out.
  assert.equal(code(`server component A() { view { Time(timeOfDay(9, 5, 0)) Time(${slot}) } }`), 'ok')
})

test('UTC and written offsets are worked out without the host, and match it', () => {
  const format = timeFormat('en-US', 'medium', 'medium')
  const host = (ms, zone) =>
    new Intl.DateTimeFormat('en-US', {
      calendar: 'gregory',
      numberingSystem: 'latn',
      timeZone: zone,
      dateStyle: 'medium',
      timeStyle: 'medium'
    }).format(ms)
  for (const zone of ['UTC', '+05:30', '-08:00', '+00:00', '-00:00', '+23:59', '-23:59', '+05:45'])
    for (const moment of [
      '0099-12-31T23:59:59Z',
      '1969-12-31T23:59:59Z',
      '2024-02-29T12:00:00Z',
      '2026-03-08T07:05:09Z',
      '9998-12-31T23:59:59Z'
    ]) {
      const ms = Date.parse(moment)
      // Hosts differ in the kind of space they put before AM and PM.
      const plain = (text) => text.replace(/\u202f/g, ' ')
      assert.equal(plain(formatTime(ms, zone, format)), plain(host(ms, zone)), zone + ' ' + moment)
      // There and back gives the same moment, since an offset has no clock changes.
      const local = timeBuiltins.dateTimeIn(new Date(ms).toISOString(), zone)
      assert.equal(Date.parse(timeBuiltins.instantIn(local, zone)), ms, zone + ' ' + moment)
    }
  // One spelling only, so a program reads the same to everyone.
  for (const wrong of ['+5:30', '+0530', '+24:00', '+05:60', ' +05:30', 'utc', 'Z'])
    assert.equal(fixedOffset(wrong), null, wrong)
  assert.equal(one('Time(at, zone: "+05:30", time: "medium")').text, 'Mar 8, 2026, 1:00:00 PM')
  assert.equal(code('component A(at: Instant) { view { Time(at, zone: "+5:30") } }'), 'E0420')
  // At the very ends of the years Frame holds, a zone can read a year outside them.
  assert.equal(timeBuiltins.dateTimeIn('9999-12-31T23:59:59.000Z', '+05:30'), null)
  assert.equal(timeBuiltins.dateTimeIn('0001-01-01T00:00:00.000Z', '-08:00'), null)
  assert.equal(timeBuiltins.dateTimeIn('0001-01-01T00:00:00.000Z', 'America/Los_Angeles'), null)
  assert.equal(timeBuiltins.dateTimeIn('0001-01-01T00:00:00.000Z', '+01:00'), '0001-01-01T01:00:00')
})

test('a host that knows no zone names still reads offsets, and marks the rest as UTC', () => {
  // Stand in for a browser whose zone data lacks a name the server used.
  const real = Intl.DateTimeFormat
  const ir = compile(`component A(at: Instant, zone: String) {
    let local = dateTimeIn(at, zone)
    view {
        Time(at, zone: zone, time: "medium")
        Time(at, zone: zone, pattern: "EEE HH:mm")
        if let l = local { Text(dateTimeText(l)) } else { Text("no local time") }
    }
}`)
  const shown = (zone) => {
    const m = mount(ir, { props: { at: '2026-03-08T07:05:09Z', zone } })
    try {
      return m.getSnapshot().view.map((v) => v.args.text.replace(/\u202f/g, ' '))
    } finally {
      m.dispose()
    }
  }
  const server = shown('Pacific/Kanton')
  assert.deepEqual(server, ['Mar 8, 2026, 8:05:09 PM', 'Sun 20:05', '2026-03-08T20:05:09'])
  Intl.DateTimeFormat = function (locale, options) {
    if (options?.timeZone) throw new RangeError('Invalid time zone specified: ' + options.timeZone)
    return new real(locale, options)
  }
  try {
    // The page still draws. The moment is right, in UTC, and says so.
    assert.deepEqual(shown('Pacific/Galapagos'), [
      'Mar 8, 2026, 7:05:09 AM UTC',
      'Sun 07:05 UTC',
      'no local time'
    ])
    // Offsets and UTC never ask the host.
    assert.deepEqual(shown('-06:00'), ['Mar 8, 2026, 1:05:09 AM', 'Sun 01:05', '2026-03-08T01:05:09'])
    assert.deepEqual(shown('UTC'), ['Mar 8, 2026, 7:05:09 AM', 'Sun 07:05', '2026-03-08T07:05:09'])
  } finally {
    Intl.DateTimeFormat = real
  }
})
