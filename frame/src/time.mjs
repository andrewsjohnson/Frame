// Calendar dates and exact moments travel as ISO text in one spelling each, so
// they cross the server boundary unchanged and sort in time order.
// Generated apps include this module only when they use one of the types.
export const { timeBuiltins, timeValue } = (() => {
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
    }
  }

  // Other spellings of the same moment, such as an offset, become the one above.
  const value = (type, v) =>
    typeof v === 'string' ? ((type === 'Date' ? parseDate(v) : parseInstant(v)) ?? undefined) : undefined
  return { timeBuiltins: functions, timeValue: value }
})()
