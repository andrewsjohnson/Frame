// Compile time only. How a language writes a number is read here, once, and
// written into the program, so a server and every browser build the same text.
const pieces = (formatter, value) => {
  const parts = formatter.formatToParts(value)
  const digit = (p) => ['integer', 'group', 'decimal', 'fraction'].includes(p.type)
  const first = parts.findIndex(digit)
  const last = parts.findLastIndex(digit)
  const text = (list) => list.map((p) => p.value).join('')
  return { parts, around: [text(parts.slice(0, first)), text(parts.slice(last + 1))] }
}

// style is 'decimal', 'currency' or 'percent'. With no decimals given, money
// takes its currency's own count.
export function numberFormat(locale, style, decimals, currency) {
  let formatter
  try {
    if (!Intl.NumberFormat.supportedLocalesOf(locale).length) return null
    const options = { numberingSystem: 'latn', style, ...(currency && { currency }) }
    const places =
      decimals ?? new Intl.NumberFormat(locale, options).resolvedOptions().minimumFractionDigits
    formatter = new Intl.NumberFormat(locale, {
      ...options,
      minimumFractionDigits: places,
      maximumFractionDigits: places
    })
    decimals = places
  } catch {
    return null
  }
  // A percent sample is a hundredth of the others, so every sample shows the
  // same seven digits before the point.
  const scale = style === 'percent' ? 100 : 1
  const plus = pieces(formatter, 1234567.25 / scale)
  const minus = pieces(formatter, -1234567.25 / scale)
  const groups = plus.parts.filter((p) => p.type === 'integer').map((p) => p.value.length)
  const mark = (type) => plus.parts.find((p) => p.type === type)?.value ?? ''
  const four = formatter.formatToParts(1234 / scale).some((p) => p.type === 'group')
  return {
    decimals,
    ...(style === 'percent' && { percent: true }),
    group: mark('group'),
    point: mark('decimal') || '.',
    // The last group, and the size of every group before it.
    sizes: [groups.at(-1) ?? 3, groups.length > 2 ? groups.at(-2) : (groups.at(-1) ?? 3)],
    // Some languages leave a four-digit number whole.
    least: four ? 1 : 2,
    plus: plus.around,
    minus: minus.around
  }
}
