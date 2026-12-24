// Select, Link and Image. A build includes this module only when it uses one.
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

// Hosts receive finished data. They never call back into the program, and an
// address that could run code never reaches them.
export function settleControl(v, args, equal) {
  if (v.name === 'Link') args.to = webAddress(args.to)
  if (v.name === 'Image') args.src = webAddress(args.src, true)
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
