import { fail } from './parser.mjs'
import { styleScalar } from './design.mjs'

export const standardTokens = {
  colors: {
    primary: '#6750a4',
    onPrimary: '#ffffff',
    primaryHover: '#523a92',
    brand: '#6750a4',
    neutral: '#555b6a',
    destructive: '#b42334',
    accent: '#236757',
    surface: '#ffffff',
    text: '#191919',
    muted: '#505568',
    border: '#d2d8e0',
    focus: '#235eb7'
  },
  space: { none: 0, xs: 4, sm: 8, md: 16, lg: 24, xl: 32 },
  radius: { none: 0, sm: 4, md: 8, lg: 16, pill: 999 }
}
const darkDefaults = {
  'colors.surface': '#151720',
  'colors.text': '#f5f6fb',
  'colors.border': '#41465a',
  'colors.muted': '#bcc4d5',
  'colors.focus': '#96bbff'
}
const enums = {
  align: 'start center end stretch baseline',
  justify: 'start center end spaceBetween spaceAround spaceEvenly',
  textAlign: 'start center end left right',
  weight: 'regular medium semibold bold',
  overflow: 'hidden auto visible clip',
  mixBlendMode: 'normal multiply screen overlay difference',
  shadow: 'none sm md lg',
  wrap: 'wrap nowrap'
}
const translation = {
  start: 'start',
  spaceBetween: 'space-between',
  spaceAround: 'space-around',
  spaceEvenly: 'space-evenly',
  regular: '400',
  medium: '500',
  semibold: '600',
  bold: '700'
}
export const styleProperties = {
  padding: 'Length',
  paddingX: 'Length',
  paddingY: 'Length',
  paddingTop: 'Length',
  paddingBottom: 'Length',
  paddingLeft: 'Length',
  paddingRight: 'Length',
  margin: 'Length',
  radius: 'Length',
  width: 'Length',
  height: 'Length',
  minHeight: 'Length',
  minWidth: 'Length',
  maxWidth: 'Length',
  maxHeight: 'Length',
  fontSize: 'Length',
  weight: 'Enum',
  textAlign: 'Enum',
  letterSpacing: 'Length',
  lineHeight: 'Length',
  background: 'Color',
  color: 'Color',
  border: 'Stroke',
  outline: 'Stroke',
  shadow: 'Enum',
  opacity: 'Opacity',
  scale: 'Scale',
  overflow: 'Enum',
  transition: 'Transition',
  animation: 'Animation',
  container: 'Bool',
  gap: 'Length',
  align: 'Enum',
  justify: 'Enum',
  wrap: 'Enum',
  columns: 'Columns',
  backdropFilter: 'Blur',
  mixBlendMode: 'Enum'
}
const fieldNames = {
  radius: 'border-radius',
  weight: 'font-weight',
  background: 'background-color',
  align: 'align-items',
  justify: 'justify-content',
  wrap: 'flex-wrap',
  columns: 'grid-template-columns',
  container: 'container-type',
  shadow: 'box-shadow',
  scale: 'scale'
}
const dash = (x) => x.replace(/[A-Z]/g, (k) => '-' + k.toLowerCase())
const conditions = {
  hover: ':hover:not(:disabled)',
  pressed: ':active:not(:disabled)',
  disabled: ':disabled',
  focusVisible: ':focus-visible',
  focusWithin: ':focus-within',
  focus: ':focus',
  reducedMotion: '',
  'container.width': ''
}
const controlTargets = ['Row', 'Grid', 'Column']
const categories = { space: 'Length', radius: 'Length', colors: 'Color' }
const sides = ['Top', 'Right', 'Bottom', 'Left']
const tokenKey = (name) => '--frame-' + name.replace('.', '-')
const isToken = (e) => e.k === 'ref' && Object.hasOwn(categories, e.path[0]) && e.path.length === 2
const tokenValue = (name, v) => v + (name.startsWith('colors.') ? '' : 'px')
const bad = (x, txt, code = 'E0801', hint = '') => fail(x, txt, code, hint)
export function validStyleName(target, name, web = false) {
  if (!Object.hasOwn(styleProperties, name)) return false
  if (['backdropFilter', 'mixBlendMode'].includes(name)) return web
  if (name === 'columns') return target === 'Grid'
  if (name === 'wrap') return target === 'Row' || target === 'Column'
  if (['align', 'justify', 'gap', 'container'].includes(name)) return controlTargets.includes(target)
  return true
}

function themesFor(ir) {
  const defaults = {}
  for (const [group, entries] of Object.entries(standardTokens))
    for (const [name, value] of Object.entries(entries)) defaults[group + '.' + name] = value
  const themes = {}
  for (const def of ir.themes) {
    if (Object.hasOwn(themes, def.name)) bad(def, 'Duplicate theme ' + def.name, 'E0804')
    const values = {},
      dark = {}
    for (const x of def.values) {
      const type = categories[x.name.split('.')[0]]
      if (!type || x.value.k !== 'literal' || x.value.type !== type)
        bad(x, 'Expected ' + (type ?? 'a colors, space or radius group') + ' in ' + x.name, 'E0804')
      const map = x.dark ? dark : values
      if (Object.hasOwn(map, x.name)) bad(x, 'Duplicate token ' + x.name, 'E0804')
      map[x.name] = x.value.value
    }
    themes[def.name] = { values, dark }
  }
  const primary = ir.themes[0]?.name ?? 'Default'
  if (!ir.themes.length) themes.Default = { values: {}, dark: {} }
  const values = { ...defaults, ...themes[primary].values }
  const dark = {
    ...Object.fromEntries(Object.entries(darkDefaults).filter(([k]) => !(k in themes[primary].values))),
    ...themes[primary].dark
  }
  for (const def of ir.themes)
    for (const x of def.values)
      if (!Object.hasOwn(values, x.name))
        bad(x, 'Define ' + x.name + ' in the base theme first', 'E0804')
  themes[primary] = { values, dark }
  return { primary, themes, values }
}

const atomName = (type, side) =>
  type === 'padding'
    ? sides.map((k) => 'padding' + k)
    : type === 'paddingX'
      ? ['paddingLeft', 'paddingRight']
      : type === 'paddingY'
        ? ['paddingTop', 'paddingBottom']
        : [type]
const motionList =
  'background-color, color, border-color, opacity, scale, box-shadow, padding, gap, border-radius'.split(
    ', '
  )
function motion(e, type) {
  if (e.k !== 'motion') bad(e, 'Use a literal duration', 'E0805')
  if (e.name === 'none') return 'none'
  if (!['ease', 'easeIn', 'easeOut', 'easeInOut', 'linear'].includes(e.easing))
    bad(e, 'Unknown easing ' + e.easing, 'E0805')
  const tail = ' ' + e.ms + 'ms ' + dash(e.easing)
  if (type === 'Transition') return motionList.map((k) => k + tail).join(', ')
  if (!['fadeIn', 'riseIn', 'popIn'].includes(e.name)) bad(e, 'Use fadeIn, riseIn or popIn', 'E0805')
  return 'frame-' + e.name + tail + ' both'
}
function constant(e, type, property) {
  if (type === 'Enum') {
    const val = e.path?.join('.')
    if (!enums[property].split(' ').includes(val))
      bad(e, 'Expected ' + enums[property].replaceAll(' ', ', ') + ' for ' + property, 'E0802')
    if (property === 'shadow')
      return {
        none: 'none',
        sm: '0 2px 5px #06091218',
        md: '0 5px 18px #06091224',
        lg: '0 12px 38px #06091236'
      }[val]
    return Object.hasOwn(translation, val) ? translation[val] : val
  }
  if (type === 'Bool') {
    if (e.k !== 'literal' || e.type !== 'Bool') bad(e, 'Use true or false for container', 'E0802')
    return e.value ? 'inline-size' : 'normal'
  }
  if (type === 'Animation' || type === 'Transition') return motion(e, type)
  if (type === 'Stroke' && e.path?.join('.') === 'ring.focus')
    return '2px solid var(--frame-colors-focus)'
  return null
}
const simpleTypes = { Columns: 'Int', Opacity: 'Int', Scale: 'Int' }
export function designChecker(ir, widgets) {
  const { primary, themes, values } = themesFor(ir)
  const rules = [],
    atoms = new Map()
  let enabled = !!ir.themes.length,
    query = false
  const design = { primary, themes, rules }
  function token(e, type) {
    if (!isToken(e)) return null
    const name = e.path.join('.')
    if (!Object.hasOwn(values, name)) bad(e, 'Unknown design token ' + name, 'E0804')
    if (categories[e.path[0]] !== type)
      bad(e, 'Expected ' + type + ', found ' + categories[e.path[0]] + ' token ' + name, 'E0802')
    return 'var(' + tokenKey(name) + ')'
  }
  function leaf(e, prop, ctx, infer, origin) {
    const type = styleProperties[prop]
    const target = simpleTypes[type] ?? type
    const rule = { name: prop, type, when: ctx.join(' & '), context: ctx }
    let input
    let css = constant(e, type, prop) ?? token(e, type)
    if (isToken(e)) rule.token = e.path.join('.')
    const check = (x, want) => {
      const got = infer(x, want)
      if (got !== want) bad(x, 'Expected ' + want + ' for ' + prop + ', found ' + got, 'E0802')
    }
    if (css === null && (type === 'Stroke' || type === 'Blur')) {
      const stroke = type === 'Stroke'
      if (
        e.k !== 'call' ||
        e.name !== (stroke ? 'stroke' : 'blur') ||
        e.args.length !== (stroke ? 2 : 1) ||
        e.args.some((a) => a.name)
      )
        bad(e, stroke ? 'Use stroke(2px, colors.primary)' : 'Use blur(8px)', 'E0802')
      const vals = e.args.map(({ value: x }, i) => {
        const t = i ? 'Color' : 'Length'
        const code = token(x, t)
        if (code) return { css: code }
        check(x, t)
        return x.k === 'literal' ? { css: styleScalar(t, x.value) } : { expr: x, type: t }
      })
      if (vals.every((v) => v.css))
        css = stroke ? vals[0].css + ' solid ' + vals[1].css : 'blur(' + vals[0].css + ')'
      else input = { k: 'compoundCSS', vals, stroke, at: e.at }
    } else if (css === null) {
      if (!(['Scale', 'Opacity'].includes(type) && e.k === 'literal' && e.type === 'Scalar'))
        check(e, target)
      if (e.k === 'literal') {
        const x = e.value
        if (
          (type === 'Opacity' && (x < 0 || x > 1)) ||
          (type === 'Scale' && x < 0) ||
          (type === 'Columns' && x < 1)
        )
          bad(e, 'Value outside the range for ' + prop, 'E0802')
        css = styleScalar(type, x)
        rule.literal = x
      } else input = e
    }
    rule.css = css
    rule.dynamic = !!input
    const key = JSON.stringify([prop, ctx, css])
    if (!atoms.has(key)) atoms.set(key, { ...rule, atom: 'a' + atoms.size.toString(36) })
    rule.atom = atoms.get(key).atom
    const index = rules.push(rule) - 1
    return {
      k: 'styleAtom',
      index,
      at: origin.valueAt ?? e.at,
      end: origin.end ?? e.end,
      origin: origin.name,
      input
    }
  }
  function value(e, prop, ctx, infer, origin) {
    if (e.k !== 'match' && e.k !== 'choose' && e.k !== 'cases') return leaf(e, prop, ctx, infer, origin)
    // Keep the normal exhaustive match checker. Token literals participate
    // with their underlying type. Lower each arm to a separate atom.
    const target = simpleTypes[styleProperties[prop]] ?? styleProperties[prop]
    function mark(x) {
      if (isToken(x)) {
        token(x, target)
        x.k = 'styleToken'
        x.type = target
      }
      if (x.k === 'match') for (const arm of x.arms) mark(arm.body)
      if (x.k === 'choose') {
        mark(x.yes)
        mark(x.no)
      }
      if (x.k === 'cases') {
        for (const arm of x.arms) mark(arm.body)
        mark(x.no)
      }
    }
    mark(e)
    const actual = infer(e, target)
    if (actual !== target) bad(e, 'Expected ' + target + ' for ' + prop, 'E0802')
    function lower(x, end, valueAt) {
      if (x.k === 'match') {
        for (const arm of x.arms) arm.body = lower(arm.body, arm.end, arm.valueAt)
        return x
      }
      if (x.k === 'choose') {
        x.yes = lower(x.yes, end, valueAt)
        x.no = lower(x.no, end, valueAt)
        return x
      }
      if (x.k === 'cases') {
        for (const arm of x.arms) arm.body = lower(arm.body, end, valueAt)
        x.no = lower(x.no, end, valueAt)
        return x
      }
      if (x.k === 'styleToken') x.k = 'ref'
      return leaf(x, prop, ctx, () => x.type, { ...origin, end, valueAt })
    }
    return lower(e)
  }
  function literal(e, target, infer) {
    enabled = true
    if (!Object.hasOwn(widgets, target))
      bad(e, 'A style literal needs a control type such as Style<Button>')
    const list = []
    function visit(entries, ctx, web) {
      const seen = new Set()
      for (const a of entries) {
        if (a.k === 'web') {
          visit(a.entries, ctx, true)
          continue
        }
        if (a.k === 'when') {
          let cond = a.condition
          if (!Object.hasOwn(conditions, cond)) bad(a, 'Unknown style condition ' + cond, 'E0803')
          if (cond === 'disabled' && !['Button', 'TextField', 'Select'].includes(target))
            bad(a, 'disabled is not a state of ' + target, 'E0803')
          if (cond === 'container.width') {
            cond = 'width ' + a.op + ' ' + a.width.value + 'px'
            query = true
          }
          if (ctx.includes(cond)) bad(a, 'Repeated condition', 'E0803')
          visit(a.entries, [...ctx, cond], web)
          continue
        }
        if (!validStyleName(target, a.name, web))
          bad(
            a,
            'Unknown style property ' + a.name + ' for ' + target,
            'E0801',
            ['mixBlendMode', 'backdropFilter'].includes(a.name)
              ? 'Put this property inside web { … }.'
              : ''
          )
        if (seen.has(a.name)) bad(a, 'Duplicate style property ' + a.name)
        seen.add(a.name)
        for (const name of atomName(a.name))
          list.push(value(structuredClone(a.value), name, ctx, infer, a))
      }
    }
    visit(e.entries, [], false)
    delete e.entries
    e.rules = list
    e.type = 'Style<' + target + '>'
    return e.type
  }
  function widget(v, infer) {
    const inline = [],
      args = [],
      type = 'Style<' + v.name + '>'
    let style
    const used = new Set()
    for (const a of v.args) {
      const { name, value: x } = a
      if (
        !name ||
        (!['style', 'part', 'theme', 'themeMode'].includes(name) &&
          !Object.hasOwn(styleProperties, name))
      ) {
        args.push(a)
        continue
      }
      if (used.has(name)) bad(a, 'Repeated argument ' + name, 'E0801')
      used.add(name)
      enabled = true
      if (name === 'style') {
        const got = infer(x, type)
        if (got !== type) bad(x, 'Expected ' + type + ', found ' + got, 'E0802')
        style = x
      } else if (name === 'theme' || name === 'themeMode' || name === 'part') {
        const id = x.path?.[0]
        if (!id || x.path.length !== 1) bad(x, 'Use a name for ' + name)
        if (name === 'part') v.part = id
        if (name === 'theme') {
          if (!Object.hasOwn(themes, id)) bad(x, 'Unknown theme ' + id, 'E0804')
          v.skin = id
        }
        if (name === 'themeMode') {
          if (!['light', 'dark', 'auto'].includes(id)) bad(x, 'Expected light, dark or auto', 'E0804')
          v.mode = id
        }
      } else inline.push(a)
    }
    v.args = args
    if (style || inline.length) {
      v.appearance = style ? [style] : []
      if (inline.length) {
        const e = { k: 'style', at: v.at, entries: inline }
        literal(e, v.name, infer)
        v.appearance.push(e)
      }
    }
  }
  function finish() {
    if (enabled) {
      ir.version = 5
      const css = makeSheet(primary, themes, [...atoms.values()], query)
      Object.assign(design, css)
      ir.design = design
    }
  }
  return { widget, literal, finish }
}

export function makeSheet(primary, themes, atoms, query) {
  let id = 5381
  for (const c of JSON.stringify([primary, themes, atoms, query]))
    id = (Math.imul(id, 33) ^ c.charCodeAt(0)) >>> 0
  const scope = 'fr' + id.toString(36)
  const declarations = (map) =>
    Object.entries(map)
      .map(([name, v]) => tokenKey(name) + ':' + tokenValue(name, v))
      .join(';')
  const css = []
  for (const [theme, def] of Object.entries(themes)) {
    const sel = '.' + scope + '-t-' + theme
    css.push(sel + '{' + declarations(def.values) + '}')
    const dark = '{' + declarations({ ...def.values, ...def.dark }) + '}'
    css.push('@media(prefers-color-scheme:dark){' + sel + ':not([data-frame-mode=light])' + dark + '}')
    css.push(
      sel +
        '[data-frame-mode=dark],:where([data-frame-mode=dark]) ' +
        sel +
        ':not([data-frame-mode])' +
        dark
    )
    css.push(
      sel +
        '[data-frame-mode=light],:where([data-frame-mode=light]) ' +
        sel +
        ':not([data-frame-mode]){' +
        declarations(def.values) +
        '}'
    )
  }
  if (query) css.push('.' + scope + '-root{container-type:inline-size;min-width:0}')
  const rank = (a) =>
    a.context.reduce(
      (r, c) =>
        r + (c === 'reducedMotion' ? 100 : c === 'disabled' ? 30 : c.startsWith('width ') ? 1 : 10),
      0
    )
  let motion = false
  for (const r of atoms.sort((a, b) => rank(a) - rank(b))) {
    const key = scope + '-' + r.atom
    const val = r.dynamic ? 'var(--' + key + ')' : r.css
    const media = [],
      pseudo = []
    for (const c of r.context) {
      if (c.startsWith('width ')) media.push('@container (' + c + ')')
      else if (c === 'reducedMotion') media.push('@media (prefers-reduced-motion: reduce)')
      else pseudo.push(conditions[c])
    }
    const selector = '.' + key + (pseudo.length ? ':where(' + pseudo.join('') + ')' : '')
    let body = selector + '{' + (fieldNames[r.name] ?? dash(r.name)) + ':' + val + '}'
    for (const wrap of media.reverse()) body = wrap + '{' + body + '}'
    css.push(body)
    if (['animation', 'transition'].includes(r.name)) motion = true
  }
  if (motion)
    css.push(
      '@keyframes frame-fadeIn{from{opacity:0}}@keyframes frame-riseIn{from{opacity:0;translate:0 10px}}@keyframes frame-popIn{from{opacity:0;scale:.94}}',
      '@media (prefers-reduced-motion:reduce){.' +
        scope +
        '-root :where([data-frame-node]){animation:none;transition:none}}'
    )
  return { scope, css: '@layer frame{' + css.join('\n') + '}' }
}
