// Calendar dates and exact moments travel as ISO text in one spelling each, so
// they cross the server boundary unchanged and sort in time order.
// Generated apps include this module only when they use one of the types.
export const { timeBuiltins, timeValue, durationMaths } = (() => {
  const day = 86400000
  const firstMoment = -62135596800000
  const lastMoment = 253402300799999
  // Date.UTC reads years 0 to 99 as 1900 to 1999, so set the year directly.
  const utc = (y, m, d) => new Date(0).setUTCFullYear(y, m - 1, d)
  const monthLength = (y, m) => new Date(utc(y, m + 1, 0)).getUTCDate()
  function moment(ms) {
    if (!(ms >= firstMoment && ms <= lastMoment)) throw Error('Date is outside years 0001 to 9999')
    return new Date(ms).toISOString()
  }
  const dateOf = (ms) => moment(ms).slice(0, 10)
  const parts = (date) => date.split('-').map(Number)
  const dateMs = (date) => utc(...parts(date))

  function parseDate(text) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return null
    const [y, m, d] = parts(text)
    return y >= 1 && m >= 1 && m <= 12 && d >= 1 && d <= monthLength(y, m) ? text : null
  }
  // A moment needs Z or an offset. Without one it names no particular instant.
  function parseInstant(text) {
    const x =
      /^(\d{4}-\d\d-\d\d)T(\d\d):(\d\d)(?::(\d\d)(?:\.(\d{1,9}))?)?(?:Z|([+-])(\d\d):(\d\d))$/.exec(text)
    if (!x || !parseDate(x[1])) return null
    const [, date, h, m, s = 0, fraction = '', sign, oh = 0, om = 0] = x
    if (h > 23 || m > 59 || s > 59 || oh > 23 || om > 59) return null
    const offset = (sign === '-' ? -1 : 1) * (oh * 60 + +om)
    const ms =
      dateMs(date) + ((h * 60 + +m - offset) * 60 + +s) * 1000 + +fraction.padEnd(3, '0').slice(0, 3)
    return ms >= firstMoment && ms <= lastMoment ? moment(ms) : null
  }
  function addMonths(date, count) {
    const [y, m, d] = parts(date)
    const total = y * 12 + m - 1 + count
    const year = Math.floor(total / 12),
      month = total - year * 12 + 1
    if (year < 1 || year > 9999) throw Error('Date is outside years 0001 to 9999')
    // The 31st moves to the last day of a shorter month.
    return dateOf(utc(year, month, Math.min(d, monthLength(year, month))))
  }
  const later = (instant, ms) => moment(Date.parse(instant) + ms)

  // A time of day is HH:mm:ss, and a date and time without a zone joins a date
  // to one with a T. Neither names a moment until it is placed in a zone.
  const two = (n) => String(n).padStart(2, '0')
  function parseTimeOfDay(text) {
    const x = /^(\d\d):(\d\d)(?::(\d\d))?$/.exec(text)
    return x && x[1] < 24 && x[2] < 60 && (x[3] ?? 0) < 60 ? `${x[1]}:${x[2]}:${x[3] ?? '00'}` : null
  }
  function parseDateTime(text) {
    const [date, time, ...more] = text.split('T')
    const clock = time === undefined || more.length ? null : parseTimeOfDay(time)
    return parseDate(date) && clock ? date + 'T' + clock : null
  }
  const clockParts = (time) => time.split(':').map(Number)
  // Whole milliseconds, within what a number holds exactly.
  const most = 9007199254740991
  function span(ms) {
    if (!(Math.abs(ms) <= most)) throw Error('Duration is too long')
    return ms
  }
  function whole(duration, unit) {
    const n = Math.trunc(duration / unit)
    if (n !== (n | 0)) throw Error('More than an Int can hold')
    return n
  }

  // UTC and a written offset such as +05:30 need no rules, so they are worked
  // out here and read the same on every host. For a named zone the host
  // supplies the rules, and nothing else. One reader per zone is kept, since
  // building one costs far more than using it.
  function fixedOffset(zone) {
    if (zone === 'UTC') return 0
    const x = /^([+-])([01]\d|2[0-3]):([0-5]\d)$/.exec(zone)
    return x ? (x[1] === '-' ? -60000 : 60000) * (x[2] * 60 + +x[3]) : null
  }
  const readers = new Map()
  function reader(zone) {
    if (readers.has(zone)) return readers.get(zone)
    const fixed = fixedOffset(zone)
    let made = fixed === null ? null : { fixed }
    if (fixed === null)
      try {
        made = new Intl.DateTimeFormat('en-US', {
          calendar: 'gregory',
          numberingSystem: 'latn',
          timeZone: zone,
          hourCycle: 'h23',
          year: 'numeric',
          month: 'numeric',
          day: 'numeric',
          hour: 'numeric',
          minute: 'numeric',
          second: 'numeric'
        })
      } catch {}
    if (readers.size >= 64) readers.clear()
    readers.set(zone, made)
    return made
  }
  // The clock on the wall in a zone at a moment, counted as if it were UTC.
  function wall(read, ms) {
    if (read.fixed !== undefined) return ms + read.fixed
    const at = {}
    for (const { type, value } of read.formatToParts(ms)) at[type] = +value
    return utc(at.year, at.month, at.day) + ((at.hour % 24) * 3600 + at.minute * 60 + at.second) * 1000
  }
  function dateTimeIn(instant, zone) {
    const read = reader(zone)
    if (!read) return null
    const ms = Date.parse(instant)
    const local = wall(read, ms - (((ms % 1000) + 1000) % 1000))
    // In the first and last hours of the years Frame holds, the clock in some
    // zones reads a year outside them. A zone is never a day from UTC.
    if (local < firstMoment || local > lastMoment || Math.abs(local - ms) > 86400000) return null
    return new Date(local).toISOString().slice(0, 19)
  }
  function instantIn(dateTime, zone) {
    const read = reader(zone)
    if (!read) return null
    const local = Date.parse(dateTime + 'Z')
    const offset = (ms) => wall(read, ms) - ms
    // A zone has one offset before a change and another after it. Try both.
    const before = offset(local - 86400000)
    const after = offset(local + 86400000)
    const fits = [before, after].filter((o) => offset(local - o) === o).map((o) => local - o)
    // When clocks go back the time happens twice, and the earlier one is taken.
    // When they go forward it never happens, and the time moves on by the gap.
    const ms = fits.length ? Math.min(...fits) : local - before
    return ms >= firstMoment && ms <= lastMoment ? moment(ms) : null
  }

  const functions = {
    date: (y, m, d) => {
      if (y < 1 || y > 9999 || m < 1 || m > 12 || d < 1 || d > monthLength(y, m))
        throw Error(`No such date: year ${y}, month ${m}, day ${d}`)
      return dateOf(utc(y, m, d))
    },
    toDate: parseDate,
    toInstant: parseInstant,
    dateText: (date) => date,
    instantText: (instant) => instant,
    year: (date) => parts(date)[0],
    month: (date) => parts(date)[1],
    day: (date) => parts(date)[2],
    // Monday is 1 and Sunday is 7.
    weekday: (date) => new Date(dateMs(date)).getUTCDay() || 7,
    addDays: (date, count) => dateOf(dateMs(date) + count * day),
    addMonths,
    addYears: (date, count) => addMonths(date, count * 12),
    daysBetween: (from, to) => (dateMs(to) - dateMs(from)) / day,
    addSeconds: (instant, count) => later(instant, count * 1000),
    addMinutes: (instant, count) => later(instant, count * 60000),
    addHours: (instant, count) => later(instant, count * 3600000),
    secondsBetween: (from, to) => {
      const seconds = Math.trunc((Date.parse(to) - Date.parse(from)) / 1000)
      if (seconds !== (seconds | 0)) throw Error('More seconds than an Int can hold')
      return seconds
    },
    timeOfDay: (h, m, s = 0) => {
      if (h < 0 || h > 23 || m < 0 || m > 59 || s < 0 || s > 59)
        throw Error(`No such time of day: hour ${h}, minute ${m}, second ${s}`)
      return `${two(h)}:${two(m)}:${two(s)}`
    },
    toTimeOfDay: parseTimeOfDay,
    timeOfDayText: (time) => time,
    hour: (time) => clockParts(time)[0],
    minute: (time) => clockParts(time)[1],
    second: (time) => clockParts(time)[2],
    dateTime: (date, time) => date + 'T' + time,
    toDateTime: parseDateTime,
    dateTimeText: (dateTime) => dateTime,
    dateOf: (dateTime) => dateTime.slice(0, 10),
    timeOf: (dateTime) => dateTime.slice(11),
    dateTimeIn,
    instantIn,
    duration: (h, m, s) => span((h * 60 + m) * 60000 + s * 1000),
    inHours: (duration) => whole(duration, 3600000),
    inMinutes: (duration) => whole(duration, 60000),
    inSeconds: (duration) => whole(duration, 1000),
    inMilliseconds: (duration) => whole(duration, 1),
    addDuration: (value, duration) => {
      if (value.endsWith('Z')) return later(value, duration)
      // The other two hold whole seconds and read a clock with no zone, so the
      // sum is plain clock arithmetic and a fraction of a second is dropped.
      const seconds = Math.trunc(duration / 1000)
      if (value.length === 19) return moment(Date.parse(value + 'Z') + seconds * 1000).slice(0, 19)
      // A time of day goes round the clock face.
      const [h, m, s] = clockParts(value)
      const at = (((h * 3600 + m * 60 + s + seconds) % 86400) + 86400) % 86400
      return `${two(Math.floor(at / 3600))}:${two(Math.floor(at / 60) % 60)}:${two(at % 60)}`
    },
    durationBetween: (from, to) => {
      const ms = (value) =>
        value.length === 8
          ? Date.parse('1970-01-01T' + value + 'Z')
          : Date.parse(value.endsWith('Z') ? value : value + 'Z')
      return ms(to) - ms(from)
    }
  }

  // Other spellings of the same moment, such as an offset, become the one above.
  const parsers = {
    Date: parseDate,
    Instant: parseInstant,
    TimeOfDay: parseTimeOfDay,
    DateTime: parseDateTime
  }
  const value = (type, v) =>
    type === 'Duration'
      ? Number.isInteger(v) && Math.abs(v) <= most
        ? v
        : undefined
      : typeof v === 'string'
        ? (parsers[type](v) ?? undefined)
        : undefined
  // A Duration is whole milliseconds. Its sums and scalings stay whole and
  // exact, and two of them divide to an Int. Both divisions round toward zero.
  function maths(op, a, b, kind) {
    if (op === '/' && !b) throw Error('Division by zero')
    const n = op === '+' ? a + b : op === '-' ? a - b : op === '*' ? a * b : Math.trunc(a / b)
    if (kind === 'count' ? n !== (n | 0) : !Number.isSafeInteger(n))
      throw Error(kind === 'count' ? 'More than an Int can hold' : 'Duration is too long')
    return n || 0
  }
  return { timeBuiltins: functions, timeValue: value, durationMaths: maths }
})()
