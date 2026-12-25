// Compile time only. The language's wording is read here, once, and written into
// the program, so a server and every browser build the same text.
const samples = { year: 2003, month: 2, day: 4, hour: 5, minute: 6, second: 7 }
const at = (month = samples.month, hour = samples.hour, day = samples.day) =>
  Date.UTC(samples.year, month, day, hour, samples.minute, samples.second)

function known(locale) {
  try {
    return Intl.DateTimeFormat.supportedLocalesOf(locale).length > 0
  } catch {
    return false
  }
}

export function timeFormat(locale, date, time) {
  if (!known(locale)) return null
  const formatter = new Intl.DateTimeFormat(locale, {
    calendar: 'gregory',
    numberingSystem: 'latn',
    timeZone: 'UTC',
    ...(date !== 'none' && { dateStyle: date }),
    ...(time !== 'none' && { timeStyle: time })
  })
  const options = formatter.resolvedOptions()
  const part = (ms, type) => formatter.formatToParts(ms).find((p) => p.type === type)?.value
  const format = {}
  format.parts = []
  for (const { type, value } of formatter.formatToParts(at())) {
    // Every supported year is in the same era, so its name is fixed text.
    if (type === 'literal' || type === 'era') format.parts.push(value)
    else if (type === 'year') format.parts.push(['y', value.length === 2 ? 2 : 0])
    else if (type === 'month' && !/^\d+$/.test(value)) {
      format.months = Array.from({ length: 12 }, (_, m) => part(at(m), 'month'))
      format.parts.push(['B'])
    } else if (type === 'month') format.parts.push(['M', value.length])
    else if (type === 'day') format.parts.push(['d', value.length])
    else if (type === 'minute') format.parts.push(['m', value.length])
    else if (type === 'second') format.parts.push(['s', value.length])
    else if (type === 'hour') format.parts.push(['h', value.length])
    else if (type === 'dayPeriod') {
      format.periods = Array.from({ length: 24 }, (_, h) => part(at(2, h), 'dayPeriod'))
      format.parts.push(['P'])
    } else return null
  }
  if (time !== 'none') format.cycle = options.hourCycle
  return format
}

// A written pattern, such as "EEE d MMM yyyy, HH:mm". Letters stand for parts of
// the moment, and anything else is copied. Text between single quotes is copied
// as it is. Returns the format, or a message that says what is wrong.
const letters = {
  y: [1, 2, 4],
  M: [1, 2, 3, 4],
  d: [1, 2],
  E: [3, 4],
  H: [1, 2],
  h: [1, 2],
  m: [1, 2],
  s: [1, 2],
  a: [1]
}
// `only` is Date or TimeOfDay when the value holds just that part.
export function patternFormat(locale, pattern, only) {
  if (!known(locale)) return 'Time has no format for this locale'
  const fields = []
  for (let i = 0; i < pattern.length;) {
    const c = pattern[i]
    if (c === "'") {
      // Two quotes together are one quote mark, inside quoted text or outside.
      if (pattern[i + 1] === "'") {
        fields.push("'")
        i += 2
        continue
      }
      let text = ''
      for (i++; ; i++) {
        if (i >= pattern.length) return "A quote in pattern: needs a closing '"
        if (pattern[i] !== "'") text += pattern[i]
        else if (pattern[i + 1] === "'") text += pattern[i++]
        else break
      }
      fields.push(text)
      i++
    } else if (/[A-Za-z]/.test(c)) {
      let end = i
      while (pattern[end] === c) end++
      const size = end - i
      if (!letters[c]) return 'pattern: has no letter ' + c + '. Put other words in single quotes.'
      if (!letters[c].includes(size))
        return (
          'pattern: takes ' + letters[c].map((n) => c.repeat(n)).join(' or ') + ', not ' + c.repeat(size)
        )
      if (only === 'Date' && 'Hhmsa'.includes(c))
        return 'A Date has no time of day, so pattern: cannot use ' + c
      if (only === 'TimeOfDay' && 'yMdE'.includes(c))
        return 'A TimeOfDay has no date, so pattern: cannot use ' + c
      fields.push([c, size])
      i = end
    } else {
      fields.push(c)
      i++
    }
  }
  if (!fields.some((f) => typeof f !== 'string'))
    return 'pattern: needs at least one letter, such as yyyy'
  const read = (options, type, ms) =>
    new Intl.DateTimeFormat(locale, {
      calendar: 'gregory',
      numberingSystem: 'latn',
      timeZone: 'UTC',
      ...options
    })
      .formatToParts(ms)
      .find((p) => p.type === type)?.value ?? ''
  // Beside a day, many languages write the month in another form.
  const withDay = fields.some((f) => f[0] === 'd' && typeof f !== 'string')
  const format = { parts: [] }
  for (const field of fields) {
    const text = typeof field === 'string'
    const last = format.parts.at(-1)
    if (text && typeof last === 'string') format.parts[format.parts.length - 1] = last + field
    else if (text) format.parts.push(field)
    else {
      const [c, size] = field
      if (c === 'y') format.parts.push(['y', size === 2 ? 2 : 0])
      else if (c === 'M' && size > 2) {
        const month = size === 3 ? 'short' : 'long'
        format.parts.push([
          'n',
          Array.from({ length: 12 }, (_, m) =>
            read(withDay ? { month, day: 'numeric' } : { month }, 'month', at(m))
          )
        ])
      } else if (c === 'E') {
        const weekday = size === 3 ? 'short' : 'long'
        // 4 January 1970 was a Sunday.
        format.parts.push([
          'w',
          Array.from({ length: 7 }, (_, d) => read({ weekday }, 'weekday', (3 + d) * 86400000))
        ])
      } else if (c === 'a') {
        format.periods = Array.from({ length: 24 }, (_, h) =>
          read({ hour: 'numeric', hour12: true }, 'dayPeriod', at(2, h))
        )
        format.parts.push(['P'])
      } else format.parts.push([c === 'h' ? 'I' : c, size])
    }
  }
  return format
}

// Wording for "3 minutes ago" and "in 2 days". Languages choose the word by the
// number, so each count that can appear is tried here and the results are kept.
// Counts of years repeat in hundreds, which the tests confirm against the rules.
const spans = [
  ['minute', 59],
  ['hour', 23],
  ['day', 6],
  ['week', 4],
  ['month', 12],
  ['year', 199]
]
export function relativeFormat(locale) {
  if (!known(locale)) return null
  const always = new Intl.RelativeTimeFormat(locale, { numeric: 'always', numberingSystem: 'latn' })
  const auto = new Intl.RelativeTimeFormat(locale, { numeric: 'auto', numberingSystem: 'latn' })
  const table = (unit, most, sign) => {
    const forms = []
    let pick = ''
    for (let n = 0; n <= most; n++) {
      const parts = always.formatToParts(sign * n || (sign < 0 ? -0 : 0), unit)
      const first = parts.findIndex((p) => p.type === 'integer')
      const join = (list) => list.map((p) => p.value).join('')
      // Some languages have a word for one or two and write no number.
      const form = JSON.stringify(
        first < 0 ? [join(parts)] : [join(parts.slice(0, first)), join(parts.slice(first + 1))]
      )
      if (!forms.includes(form)) forms.push(form)
      pick += forms.indexOf(form).toString(36)
    }
    return { forms: forms.map((f) => JSON.parse(f)), pick }
  }
  const group = always.formatToParts(2000, 'year').find((p) => p.type === 'group')?.value
  return {
    now: auto.format(0, 'second'),
    days: [auto.format(-1, 'day'), auto.format(0, 'day'), auto.format(1, 'day')],
    units: spans.map(([unit, most]) => [table(unit, most, -1), table(unit, most, 1)]),
    ...(group && { group })
  }
}
