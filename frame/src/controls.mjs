// Select, Link, Image and Time. A build includes this module only when it uses one.
// Server pages and React components share it, so both send the same markup.
import { FrameError } from './parser.mjs'

const linkSchemes = ['http', 'https', 'mailto', 'tel', 'sms'],
  imageSchemes = ['http', 'https', 'blob']
// Return an address that is safe to put in a page, or null. Browsers ignore
// control characters and spaces inside a scheme, so ignore them here too.
export function webAddress(address, image = false) {
  const text = address.replace(/[\u0000-\u0020\u007f-\u00a0]/g, '')
  const scheme = /^([^/?#:]*):/.exec(text)?.[1].toLowerCase()
  if (scheme === undefined) return address
  if (image && scheme === 'data') return /^data:image\//i.test(text) ? address : null
  return (image ? imageSchemes : linkSchemes).includes(scheme) ? address : null
}

// One clock per zone. Building one costs far more than reading it, and a list
// can show thousands of moments. Zone names can come from data, so the set of
// clocks is bounded.
const clocks = new Map()
function clockIn(zone) {
  if (clocks.has(zone)) return clocks.get(zone)
  let clock = null
  try {
    clock = new Intl.DateTimeFormat('en-US', {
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
  if (clocks.size >= 64) clocks.clear()
  clocks.set(zone, clock)
  return clock
}

export const isTimeZone = (zone) => clockIn(zone) !== null

// The host supplies only the clock reading in a zone, as numbers. The wording
// comes from the format written into the program.
export function formatTime(ms, zone, format) {
  const read = {}
  for (const { type, value } of clockIn(zone).formatToParts(ms)) read[type] = +value
  const { year, month, day, hour, minute, second } = read
  const hours = { h11: hour % 12, h12: hour % 12 || 12, h23: hour, h24: hour || 24 }
  return format.parts
    .map((part) => {
      if (typeof part === 'string') return part
      const [kind, width] = part
      if (kind === 'B') return format.months[month - 1]
      if (kind === 'P') return format.periods[hour]
      if (kind === 'y') return width ? String(year % 100).padStart(2, '0') : String(year)
      const number = { M: month, d: day, m: minute, s: second, h: hours[format.cycle] }[kind]
      return String(number).padStart(width, '0')
    })
    .join('')
}

// Hosts receive finished data. They never call back into the program, and an
// address that could run code never reaches them.
export function settleControl(v, args, equal) {
  if (v.name === 'Link') args.to = webAddress(args.to)
  if (v.name === 'Image') args.src = webAddress(args.src, true)
  if (v.name === 'Time') {
    const dayOnly = args.value.length === 10
    const zone = dayOnly ? 'UTC' : (args.zone ?? null)
    if (zone !== null && !isTimeZone(zone))
      throw new FrameError('R0604', 'Unknown time zone ' + zone, v.at)
    args.format = v.clock
    args.text = zone === null ? null : formatTime(Date.parse(args.value), zone, v.clock)
    delete args.locale
    delete args.date
    delete args.time
  }
  if (v.name !== 'Select') return
  const { options, key, text } = args
  delete args.options
  delete args.key
  delete args.text
  const seen = new Set()
  args.choices = Object.freeze(
    options.map((option) => {
      const value = key ? key(option) : option
      const id = JSON.stringify(value)
      if (seen.has(id))
        throw new FrameError('R0603', 'Two options of ' + args.label + ' have the value ' + id, v.at)
      seen.add(id)
      return Object.freeze({ value, text: text ? text(option) : String(option) })
    })
  )
  args.selected = args.choices.findIndex((choice) => equal(choice.value, args.value.value))
  args.clearable = v.clearable
}

export function drawSelect(h, p, attrs, key, bind) {
  const unchosen = p.selected < 0
  const select = h(
    'select',
    {
      key,
      ...attrs,
      'aria-label': p.showLabel ? undefined : p.label,
      disabled: p.enabled === false,
      // Positions keep any data type exact. Text would lose it.
      value: unchosen ? '' : p.selected,
      onChange: ({ target }) => bind(target.value === '' ? null : p.choices[+target.value].value)
    },
    // Never show the first option as if it had been chosen.
    (p.clearable || unchosen) &&
      h(
        'option',
        { value: '', disabled: !p.clearable, hidden: !p.clearable },
        p.placeholder ?? (p.clearable ? 'None' : 'Choose…')
      ),
    p.choices.map((choice, i) => h('option', { key: i, value: i }, choice.text))
  )
  return p.showLabel
    ? h('label', { key, className: 'frame-field' }, h('span', {}, p.label), select)
    : select
}

export function drawLink(h, { args, children }, attrs, Link, draw) {
  const { to, newTab, current, text } = args
  const props = {
    ...attrs,
    ...(newTab && { target: '_blank', rel: 'noopener noreferrer' }),
    ...(current && { 'aria-current': 'page' })
  }
  const content = children.length ? children.map(draw) : text
  // A blocked address stays readable but cannot be followed. A router's link
  // may require an address, so do not use one here.
  return to === null
    ? h('a', { ...props, role: 'link', 'aria-disabled': true }, content)
    : h(Link ?? 'a', { ...props, href: to }, content)
}

export function drawImage(h, { src, alt, contain, eager }, attrs) {
  return h('img', {
    ...attrs,
    ...(src !== null && { src }),
    alt,
    loading: eager ? 'eager' : 'lazy',
    decoding: 'async',
    'data-fit': contain ? 'contain' : undefined
  })
}

// Without a zone, the server sends the moment and no wording. The browser fills
// it in with the reader's zone once the page is running.
const never = () => () => {}
// React asks for this several times for each moment it draws.
let reader = null
let readAt = 0
const readerZone = () => {
  const now = Date.now()
  if (reader === null || now - readAt > 1000 || now < readAt) {
    reader = new Intl.DateTimeFormat().resolvedOptions().timeZone
    readAt = now
  }
  return reader
}
function ReaderTime({ h, store, attrs, args }) {
  const zone = store(never, readerZone, () => null)
  return h('time', attrs, zone && formatTime(Date.parse(args.value), zone, args.format))
}

export function drawTime(h, args, attrs, store) {
  const props = { ...attrs, dateTime: args.value }
  return args.text === null
    ? h(ReaderTime, { key: attrs.key, h, store, attrs: props, args })
    : h('time', props, args.text)
}
