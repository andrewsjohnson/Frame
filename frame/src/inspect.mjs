// Source operations are deliberately narrow. A value read from live state is
// inspectable, but never silently converted to a constant.
import { styleProperties, validStyleName } from './style-check.mjs'
export function styleRows(node, source, ir, theme = ir.design?.primary, mode = 'light') {
  const seen = new Set(),
    rows = []
  for (const item of node.appearance?.items ?? []) {
    const key = [item.at, item.end, item.when].join(':')
    if (seen.has(key)) continue
    seen.add(key)
    const raw = source.slice(item.at, item.end)
    const type = styleProperties[item.origin]
    const group = item.token?.split('.')[0]
    const options = group
      ? Object.keys(ir.design.themes[ir.design.primary].values).filter((n) => n.startsWith(group + '.'))
      : []
    let definition = null
    if (group) {
      for (const t of [...(Array.isArray(theme) ? theme : [theme]), ir.design.primary]) {
        const def = ir.themes.find((x) => x.name === t)
        if (!def) continue
        const list = def.values.filter((x) => x.name === item.token)
        const x = (mode === 'dark' && list.find((a) => a.dark)) || list.find((a) => !a.dark)
        if (x) {
          definition = {
            at: x.value.at,
            end: x.end,
            raw: source.slice(x.value.at, x.end),
            type,
            theme: t,
            dark: x.dark
          }
          break
        }
      }
    }
    const literal =
      type === 'Length'
        ? /^\d+px$/.test(raw)
        : type === 'Color'
          ? /^#[\da-f]{6}$/i.test(raw)
          : ['Scale', 'Opacity', 'Columns'].includes(type) && /^\d+(\.\d+)?$/.test(raw)
    rows.push({ ...item, raw, type, options, definition, literal })
  }
  return rows
}
export function styleReplacement(source, row, text) {
  if (
    !Number.isInteger(row.end) ||
    !Number.isInteger(row.at) ||
    source.slice(row.at, row.end) !== row.raw ||
    (row.options?.length && !row.options.includes(row.raw))
  )
    throw Error('This source changed. Select the control again.')
  const valid = row.options?.length
    ? row.options.includes(text)
    : row.type === 'Color'
      ? /^#[\da-f]{6}$/i.test(text)
      : row.type === 'Length'
        ? /^\d+px$/.test(text)
        : row.type === 'Columns'
          ? /^\d+$/.test(text)
          : ['Opacity', 'Scale'].includes(row.type) && /^\d+(\.\d+)?$/.test(text)
  if (!valid || (row.literal === false && !row.options?.length))
    throw Error('Edit this expression in the source.')
  return source.slice(0, row.at) + text + source.slice(row.end)
}
export function addStyle(source, node, name, raw) {
  if (!validStyleName(node.kind, name)) throw Error('Invalid property for ' + node.kind)
  if (source.slice(node.site, node.site + node.kind.length) !== node.kind)
    throw Error('The selected control changed.')
  const before = node.hasParens ? (node.arguments ? (node.trailing ? ' ' : ', ') : '') : '('
  return (
    source.slice(0, node.insert) +
    before +
    name +
    ': ' +
    raw +
    (node.hasParens ? '' : ')') +
    source.slice(node.insert)
  )
}
