// Compile time only. The language's wording is read here, once, and written into
// the program, so a server and every browser build the same text.
const samples = { year: 2003, month: 2, day: 4, hour: 5, minute: 6, second: 7 }
const at = (month = samples.month, hour = samples.hour, day = samples.day) =>
  Date.UTC(samples.year, month, day, hour, samples.minute, samples.second)

export function timeFormat(locale, date, time) {
  let supported
  try {
    supported = Intl.DateTimeFormat.supportedLocalesOf(locale).length
  } catch {
    return null
  }
  if (!supported) return null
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
