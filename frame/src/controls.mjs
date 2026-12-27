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

// UTC and a written offset such as +05:30 need no rules, so Frame works them
// out itself and every host reads them the same way.
export function fixedOffset(zone) {
  if (zone === 'UTC') return 0
  const x = /^([+-])([01]\d|2[0-3]):([0-5]\d)$/.exec(zone)
  return x ? (x[1] === '-' ? -60000 : 60000) * (x[2] * 60 + +x[3]) : null
}

export const isTimeZone = (zone) => fixedOffset(zone) !== null || clockIn(zone) !== null

// For a named zone the host supplies only the clock reading, as numbers. The
// wording comes from the format written into the program.
function readClock(ms, zone) {
  const read = {}
  const fixed = fixedOffset(zone)
  if (fixed === null) for (const { type, value } of clockIn(zone).formatToParts(ms)) read[type] = +value
  else {
    const at = new Date(ms + fixed)
    read.year = at.getUTCFullYear()
    read.month = at.getUTCMonth() + 1
    read.day = at.getUTCDate()
    read.hour = at.getUTCHours()
    read.minute = at.getUTCMinutes()
    read.second = at.getUTCSeconds()
  }
  read.hour %= 24
  return read
}

export function formatTime(ms, zone, format) {
  const { year, month, day, hour, minute, second } = readClock(ms, zone)
  const hours = { h11: hour % 12, h12: hour % 12 || 12, h23: hour, h24: hour || 24 }
  return format.parts
    .map((part) => {
      if (typeof part === 'string') return part
      const [kind, width] = part
      if (kind === 'B') return format.months[month - 1]
      if (kind === 'P') return format.periods[hour]
      if (kind === 'y') return width ? String(year % 100).padStart(2, '0') : String(year)
      // A written pattern names its months and weekdays itself.
      if (kind === 'n') return width[month - 1]
      if (kind === 'w')
        return width[new Date(new Date(0).setUTCFullYear(year, month - 1, day)).getUTCDay()]
      const number = {
        M: month,
        d: day,
        m: minute,
        s: second,
        h: hours[format.cycle],
        H: hour,
        I: hours.h12
      }[kind]
      return String(number).padStart(width, '0')
    })
    .join('')
}

// Hosts receive finished data. They never call back into the program, and an
// address that could run code never reaches them.
export function settleControl(v, args, equal, clocks) {
  if (v.name === 'Link') args.to = webAddress(args.to)
  if (v.name === 'Image') args.src = webAddress(args.src, true)
  if (v.name === 'Time') {
    // Only an Instant, which ends in Z, reads differently from zone to zone.
    const fixed = !args.value.endsWith('Z')
    const zone = fixed ? 'UTC' : (args.zone ?? null)
    // The program keeps each wording once. A Time holds its place in that list.
    const clock = typeof v.clock === 'number' ? clocks[v.clock] : v.clock
    args.format = clock
    // Relative wording depends on the present moment, so only a browser writes it.
    // A time of day is read on any one day, and a date and time as written.
    const ms = Date.parse(
      args.value.length === 8
        ? '1970-01-01T' + args.value + 'Z'
        : fixed
          ? args.value + (args.value.length === 19 ? 'Z' : '')
          : args.value
    )
    // A host that does not know a zone name cannot read the clock there. The
    // moment is still true in UTC, so that is written, and marked as such. A
    // page must not fail because one browser has older zone data than the server.
    args.text =
      zone === null || clock.units
        ? null
        : isTimeZone(zone)
          ? formatTime(ms, zone, clock)
          : formatTime(ms, 'UTC', clock) + ' UTC'
    for (const name of ['locale', 'date', 'time', 'pattern', 'relative']) delete args[name]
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

// What a column asks of each of its cells: where text sits, figures of
// equal width, and where a pinned cell stays.
function columnAttrs(col, shift = 0) {
  if (!col) return null
  const align = col.align ?? (col.numeric ? 'end' : undefined)
  const style = {}
  if (col.width !== undefined) {
    style.width = style.minWidth = style.maxWidth = col.width + 'px'
    style.boxSizing = 'border-box'
  }
  if (col.pin === 'start') style.insetInlineStart = col.offset + shift + 'px'
  if (col.pin === 'end') style.insetInlineEnd = col.offset + 'px'
  return {
    'data-align': align,
    'data-numeric': col.numeric ? 'true' : undefined,
    'data-pin': col.pin,
    'data-pin-edge': col.edge ? col.pin : undefined,
    style: col.pin || col.width !== undefined ? style : undefined
  }
}
// The column of checkboxes has a fixed width, so columns pinned to the start
// know where to stay beside it, and it stays with them.
const selectWidth = 40
const selectShift = (p) => (p.selected || p.blank ? selectWidth : 0)
function selectAttrs(cols) {
  const pinned = cols?.[0]?.pin === 'start'
  return {
    key: 'select',
    'data-select': 'true',
    'data-pin': pinned ? 'start' : undefined,
    style: pinned ? { insetInlineStart: '0px' } : undefined
  }
}
// The ids of the rows a table shows, in order.
export const rowIds = (rows) => rows.filter((row) => row.args?.selected).map((row) => row.args.id)
// A row's checkbox adds or removes its id and keeps the rest in order.
export const toggleRow = (list, id) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id])
// The header's checkbox chooses every row shown, or clears them when all are
// chosen. Rows chosen on another page are left as they are.
export const toggleRows = (list, ids) =>
  ids.every((id) => list.includes(id))
    ? list.filter((x) => !ids.includes(x))
    : [...list, ...ids.filter((id) => !list.includes(id))]
// What a row's checkbox is called: the table's word and the row's first cell.
export const rowSelectLabel = (v) =>
  (v.args.selectLabel ?? 'Select') +
  ' ' +
  (v.children[0]?.args?.text ?? v.children[0]?.args?.label ?? v.args.id)
// Pressing a header sorts by it, then the other way, then not at all.
export function nextSort(p, key) {
  if (p.sort.value !== key) return { by: key, down: false }
  return p.descending.value ? { by: '', down: false } : { by: key, down: true }
}
// A table with its name, a header for each column, and its rows. Without a
// shown label the name is still given to assistive technology. Rows pinned to
// the top stay with the header, and rows pinned to the bottom form the foot.
function columnHeader(h, p, text, i, on) {
  const col = p.cols?.[i]
  const attrs = { key: i, scope: 'col', ...columnAttrs(col, selectShift(p)) }
  if (!col?.sort) return h('th', attrs, text)
  // Only the sorted column says so. The button says the others can be.
  const way = p.sort.value !== col.sort ? null : p.descending.value ? 'descending' : 'ascending'
  return h(
    'th',
    { ...attrs, 'aria-sort': way ?? undefined },
    h(
      'button',
      { type: 'button', 'data-sort': way ?? 'none', onClick: on?.sort && (() => on.sort(col.sort)) },
      text,
      h('span', { 'aria-hidden': 'true' }, way === 'ascending' ? ' ▲' : way ? ' ▼' : ' ↕')
    )
  )
}
function selectAll(h, p, ids, on) {
  const list = p.selected.value
  const chosen = ids.filter((id) => list.includes(id)).length
  const all = ids.length > 0 && chosen === ids.length
  return h(
    'th',
    { scope: 'col', ...selectAttrs(p.cols) },
    h('input', {
      type: 'checkbox',
      checked: all,
      disabled: !ids.length,
      // Some rows chosen shows as neither, which only the element can say.
      ref: (el) => {
        if (el) el.indeterminate = chosen > 0 && !all
      },
      'aria-label': p.selectAllLabel ?? 'Select all rows',
      onChange: () => on?.select?.(toggleRows(list, ids))
    })
  )
}
export function drawTable(h, v, attrs, key, row, on) {
  const p = v.args
  const top = []
  const bottom = []
  const body = []
  for (const child of v.children)
    (child.args?.pin === 'top' ? top : child.args?.pin === 'bottom' ? bottom : body).push(child)
  const parts = [
    p.showLabel ? h('caption', null, p.label) : null,
    h(
      'thead',
      p.stickyHeader || top.length ? { 'data-stick': 'true' } : null,
      h(
        'tr',
        null,
        p.selected ? selectAll(h, p, rowIds(body), on) : null,
        p.headers.map((text, i) => columnHeader(h, p, text, i, on))
      ),
      top.length ? top.map(row) : null
    ),
    h('tbody', null, body.map(row)),
    bottom.length ? h('tfoot', null, bottom.map(row)) : null
  ]
  const name = p.showLabel ? undefined : p.label
  // Parts that stay in view cover what scrolls under them.
  const sticks = p.scrolls || p.stickyHeader || top.length || bottom.length ? 'true' : undefined
  if (!p.scrolls)
    return h('table', { key, ...attrs, 'data-sticks': sticks, 'aria-label': name }, ...parts)
  // A box that scrolls is reached and scrolled from the keyboard, and named.
  return h(
    'div',
    {
      key,
      ...attrs,
      'data-sticks': sticks,
      'data-scroll': 'true',
      role: 'region',
      'aria-label': p.label,
      tabIndex: 0
    },
    h('table', { 'aria-label': name }, ...parts)
  )
}
// Each child is one cell. The first can be the header of its row.
export function drawTableRow(h, v, attrs, key, cell, on) {
  const { cols, header, selected, blank, id } = v.args
  const shift = selectShift(v.args)
  return h(
    'tr',
    { key, ...attrs, 'aria-selected': selected ? selected.value.includes(id) : undefined },
    selected
      ? h(
          'td',
          selectAttrs(cols),
          h('input', {
            type: 'checkbox',
            checked: selected.value.includes(id),
            'aria-label': rowSelectLabel(v),
            onChange: () => on?.select?.(toggleRow(selected.value, id))
          })
        )
      : blank
        ? h('td', selectAttrs(cols))
        : null,
    v.children.map((child, i) =>
      header && i === 0
        ? h('th', { key: i, scope: 'row', ...columnAttrs(cols?.[i], shift) }, cell(child))
        : h('td', { key: i, ...columnAttrs(cols?.[i], shift) }, cell(child))
    )
  )
}

// What a pager shows: the page held to what exists, and its three texts.
export function pagerParts(p) {
  const pages = Math.max(1, p.pages)
  const page = Math.min(Math.max(1, p.value.value), pages)
  return {
    page,
    pages,
    previous: p.previous ?? 'Previous',
    next: p.next ?? 'Next',
    status: p.status ?? 'Page ' + page + ' of ' + pages
  }
}
// Named navigation between pages. A button at either end stays in the tab
// order and says it is unavailable, so focus is not lost on the last page.
export function drawPager(h, p, attrs, bind) {
  const x = pagerParts(p)
  const button = (text, to, off) =>
    h(
      'button',
      {
        type: 'button',
        'aria-disabled': off ? 'true' : undefined,
        onClick: off ? undefined : () => bind(to)
      },
      text
    )
  return h(
    'nav',
    { ...attrs, 'aria-label': p.label },
    button(x.previous, x.page - 1, x.page <= 1),
    h('span', { role: 'status' }, x.status),
    button(x.next, x.page + 1, x.page >= x.pages)
  )
}

// A choice's own error, tied to it as a text field's is.
function SelectWithError({ React, p, attrs, bind }) {
  const id = React.useId()
  return React.createElement(
    React.Fragment,
    null,
    drawSelect(
      React.createElement,
      p,
      p.error ? { ...attrs, 'aria-invalid': true, 'aria-describedby': id } : attrs,
      undefined,
      bind
    ),
    !!p.error &&
      React.createElement('span', { id, className: 'frame-errortext frame-field-error' }, p.error)
  )
}
export const drawSelectField = (React, p, attrs, key, bind) =>
  p.error === undefined
    ? drawSelect(React.createElement, p, attrs, key, bind)
    : React.createElement(SelectWithError, { key, React, p, attrs, bind })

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
// How long ago, or how far ahead, in the words read from the language's rules.
// A day is 24 hours, a week 7 days, a month 30 days and a year 365 days. A
// browser counts a Date from its own calendar day. A test names the zone.
export function relativeText(value, now, words, zone) {
  const count = (n, unit, past) => {
    const { forms, pick } = words.units[unit][past ? 0 : 1]
    const [before, after] = forms[parseInt(pick[n < pick.length ? n : 100 + (n % 100)], 36)]
    // A form with one part is a word for the count, with no number in it.
    if (after === undefined) return before
    const digits =
      words.group && n >= 1000 ? String(n).replace(/\B(?=(\d{3})+$)/g, words.group) : String(n)
    return before + digits + after
  }
  const spans = (days, past) =>
    days < 7
      ? count(days, 2, past)
      : days < 30
        ? count(Math.floor(days / 7), 3, past)
        : days < 365
          ? count(Math.floor(days / 30), 4, past)
          : count(Math.floor(days / 365), 5, past)
  if (value.length === 10) {
    // A date is compared with the reader's own calendar day.
    const here = new Date(now)
    const today = zone
      ? readClock(now, zone)
      : { year: here.getFullYear(), month: here.getMonth() + 1, day: here.getDate() }
    const [y, m, d] = value.split('-').map(Number)
    const days = Math.round(
      (new Date(0).setUTCFullYear(y, m - 1, d) -
        new Date(0).setUTCFullYear(today.year, today.month - 1, today.day)) /
        86400000
    )
    return Math.abs(days) < 2 ? words.days[days + 1] : spans(Math.abs(days), days < 0)
  }
  const then = Date.parse(value)
  const seconds = Math.floor(Math.abs(now - then) / 1000)
  const past = then <= now
  if (seconds < 60) return words.now
  if (seconds < 3600) return count(Math.floor(seconds / 60), 0, past)
  if (seconds < 86400) return count(Math.floor(seconds / 3600), 1, past)
  return spans(Math.floor(seconds / 86400), past)
}

// What a reader in a zone sees at a moment, for a Time whose words only a
// browser writes. Tests use it with their own clock and zone.
export function readerText(args, now, zone) {
  return args.format.units
    ? relativeText(args.value, now, args.format, zone)
    : formatTime(Date.parse(args.value), zone, args.format)
}

// One timer serves every relative time on the page, and stops with the last one.
const waiting = new Set()
let timer = null
const refresh = () => waiting.forEach((notify) => notify())
function sometimes(notify) {
  waiting.add(notify)
  if (waiting.size === 1) {
    timer = setInterval(refresh, 10000)
    globalThis.document?.addEventListener('visibilitychange', refresh)
  }
  return () => {
    waiting.delete(notify)
    if (waiting.size) return
    clearInterval(timer)
    globalThis.document?.removeEventListener('visibilitychange', refresh)
  }
}

function ReaderTime({ h, store, attrs, args }) {
  // React draws again only when the wording itself changes.
  const text = args.format.units
    ? store(
        sometimes,
        () => relativeText(args.value, Date.now(), args.format),
        () => null
      )
    : store(
        never,
        () => formatTime(Date.parse(args.value), readerZone(), args.format),
        () => null
      )
  return h('time', attrs, text)
}

export function drawTime(h, args, attrs, store) {
  const props = { ...attrs, dateTime: args.value }
  return args.text === null
    ? h(ReaderTime, { key: attrs.key, h, store, attrs: props, args })
    : h('time', props, args.text)
}
