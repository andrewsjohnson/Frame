// The runtime selects precompiled rules. Expression results never become selectors.
// A declaration keeps its source interval so the inspector can follow a match arm.
export function styleAtom(expr, run, design) {
  const rule = design.rules[expr.index]
  let value = rule.literal
  if (rule.dynamic) value = run(expr.input)
  const css = rule.dynamic
    ? expr.input.k === 'compoundCSS'
      ? value
      : styleScalar(rule.type, value)
    : rule.css
  return Object.freeze({
    index: expr.index,
    at: expr.at,
    end: expr.end,
    name: rule.name,
    when: rule.when,
    token: rule.token,
    css,
    value,
    origin: expr.origin
  })
}
export function styleScalar(type, value) {
  if (type === 'Length') return Math.max(0, value) + 'px'
  if (type === 'Columns') return 'repeat(' + Math.max(1, Math.min(64, value)) + ', minmax(0, 1fr))'
  if (type === 'Opacity') return String(Math.min(1, Math.max(0, value)))
  if (type === 'Scale') return String(Math.max(0, value))
  if (type === 'Stroke') return Math.max(0, value[0]) + 'px solid ' + value[1]
  if (type === 'Blur') return 'blur(' + Math.max(0, value) + 'px)'
  return String(value)
}
export function mergeStyles(styles) {
  const slots = new Map()
  for (const style of styles) {
    for (const x of style.items) {
      const key = x.when + '|' + x.name
      slots.delete(key)
      slots.set(key, x)
    }
  }
  return Object.freeze({ kind: 'Style', items: Object.freeze([...slots.values()]) })
}
export function styleAttributes(design, style, theme, mode) {
  const classes = [],
    variables = {}
  if (theme) classes.push(design.scope + '-t-' + theme)
  for (const item of style?.items ?? []) {
    const rule = design.rules[item.index]
    classes.push(design.scope + '-' + rule.atom)
    if (rule.dynamic) variables['--' + design.scope + '-' + rule.atom] = item.css
  }
  return { className: classes.join(' '), style: variables, ...(mode ? { 'data-frame-mode': mode } : {}) }
}

// A stable serialization of checked code. Source ranges and accelerator
// bytes are incidental. Checked data and all style declarations still count.
function canonicalProgram(ir, skip = new Set()) {
  const locations = new Set([
    'at',
    'end',
    'valueAt',
    'methodAt',
    'insert',
    'hasParens',
    'trailing',
    'wasm',
    'project'
  ])
  return JSON.stringify(ir, (k, v) => {
    if (locations.has(k) || skip.has(k)) return undefined
    if (v && typeof v === 'object' && !Array.isArray(v))
      return Object.fromEntries(
        Object.keys(v)
          .sort()
          .map((key) => [key, v[key]])
      )
    return v
  })
}
export function semanticProgram(ir) {
  return canonicalProgram(ir)
}
export function sameBehavior(a, b) {
  const skip = new Set(['themes', 'design', 'appearance', 'part', 'skin', 'mode', 'rules', 'version'])
  function code(ir) {
    const functions = ir.functions.filter((f) => !f.result.startsWith('Style<'))
    return canonicalProgram({ ...ir, functions }, skip)
  }
  return code(a) === code(b)
}
// For linked projects, leaf captions can change while controls, callbacks,
// effects and keys keep their identity. Walk every non-display call including
// transitive helpers before deciding that a changed function is display-only.
export function displayArgument(node, name) {
  return node.k === 'widget' && !node.component && ['text', 'label', 'placeholder'].includes(name)
}
export function canUpdateDisplay(a, b) {
  if (a.entry !== b.entry) return false
  if (!(a.project && b.project) && !(a.frameSites && b.frameSites)) return false
  function executable(ir) {
    const defs = new Map(ir.functions.map((f) => [f.name, f]))
    const required = new Set()
    function inspect(x) {
      if (!x || typeof x !== 'object') return x
      if (Array.isArray(x)) return x.map(inspect)
      if ((x.k === 'function' || x.target === 'fn') && defs.has(x.name) && !required.has(x.name)) {
        required.add(x.name)
        inspect(defs.get(x.name))
      }
      const out = {}
      for (const [k, v] of Object.entries(x)) {
        if (['project', 'design', 'themes', 'appearance', 'wasm', 'rules'].includes(k)) continue
        if (k === 'args' && x.k === 'widget')
          out[k] = v.filter((p) => !displayArgument(x, p.name)).map(inspect)
        else out[k] = inspect(v)
      }
      return out
    }
    const { functions, ...rest } = ir
    const body = inspect(rest)
    body.functions = functions.filter((f) => required.has(f.name))
    return canonicalProgram(body)
  }
  return executable(a) === executable(b)
}
export function emitLocalCSS(ir) {
  return frameLayout + (ir.design?.css ?? '')
}
export function emitCSS(ir) {
  const palette = ir.components?.some((c) => c.hostName === 'PaletteTabs' || c.placement === 'server')
  return palette ? frameLayout + paletteLayout + (ir.design?.css ?? '') : emitLocalCSS(ir)
}

// Web defaults live below authored styles. A host can place its own layers
// after frame or use ordinary unlayered classes without fighting inline flex.
export const frameLayout = `@layer frameBase, frame;
@layer frameBase {
  .frame-component,.frame-column,.frame-row{display:flex;flex-direction:column;gap:12px;min-width:0}
  .frame-component{gap:14px}
  .frame-column,.frame-row{flex-wrap:wrap}
  .frame-row{flex-direction:row;align-items:center;justify-content:space-between}
  .frame-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}
  .frame-textfield,.frame-select{min-width:0}
  .frame-select{max-width:100%}
  .frame-field{display:flex;flex-direction:column;gap:4px;min-width:0}
  .frame-table{border-collapse:collapse;max-width:100%}
  .frame-table caption{text-align:start;font-weight:600;padding-block-end:8px}
  .frame-table th,.frame-table td{text-align:start;vertical-align:top;padding:6px 16px 6px 0}
  .frame-pager{display:flex;align-items:center;gap:12px}
  .frame-pager button{font:inherit;cursor:pointer}
  .frame-pager button[aria-disabled=true]{opacity:.5;cursor:default}
  .frame-table th button{font:inherit;color:inherit;background:none;border:0;padding:0;cursor:pointer;text-align:inherit;white-space:nowrap}
  .frame-table th button [aria-hidden]{opacity:.6}
  .frame-table [data-select]{width:40px;min-width:40px;max-width:40px;box-sizing:border-box}
  .frame-table [data-select] input{margin:0}
  .frame-table [data-align=center]{text-align:center}
  .frame-table [data-align=end]{text-align:end}
  .frame-table [data-numeric]{font-variant-numeric:tabular-nums}
  .frame-table[data-sticks]{background-color:Canvas;--frame-table-rule:color-mix(in srgb,currentColor 25%,transparent)}
  .frame-table[data-sticks] :is(table,thead,tbody,tfoot,tr,th,td){background-color:inherit}
  .frame-table[data-scroll]{overflow:auto}
  .frame-table[data-scroll]:focus-visible{outline:2px solid var(--frame-colors-focus,currentColor);outline-offset:3px}
  .frame-table[data-scroll]>table{border-collapse:separate;border-spacing:0;min-width:100%}
  .frame-table[data-scroll] :is(th,td){padding-inline:8px}
  .frame-table thead[data-stick]{position:sticky;inset-block-start:0;z-index:2}
  .frame-table thead[data-stick] tr:last-child :is(th,td){box-shadow:inset 0 -1px 0 var(--frame-table-rule)}
  .frame-table tfoot{position:sticky;inset-block-end:0;z-index:2}
  .frame-table tfoot tr:first-child :is(th,td){box-shadow:inset 0 1px 0 var(--frame-table-rule)}
  .frame-table [data-pin]{position:sticky;z-index:1}
  .frame-table [data-pin-edge=start]{border-inline-end:1px solid var(--frame-table-rule)}
  .frame-table [data-pin-edge=end]{border-inline-start:1px solid var(--frame-table-rule)}
  .frame-image{display:block;max-width:100%;height:auto;object-fit:cover}
  .frame-image[data-fit=contain]{object-fit:contain}
  .frame-plot{display:block;max-width:100%;width:100%;height:auto;object-fit:cover}
  .frame-component [data-frame-node]{box-sizing:border-box}
  .frame-component :where(a,button,input,select,textarea):focus-visible{outline:2px solid var(--frame-colors-focus,currentColor);outline-offset:3px}
}
`
const paletteLayout = `@layer frame {
  .frame-palette-tabs{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,76px),1fr));gap:4px;padding:4px;background:#11151d;border:1px solid #363d49;border-radius:13px;min-width:0}
  .frame-palette-tabs button{min-width:0;display:flex;align-items:center;justify-content:center;gap:7px;cursor:pointer;font:inherit;font-size:14px;font-weight:550;min-height:42px;white-space:normal;border:1px solid transparent;background:transparent;color:#ced4df;border-radius:9px;padding:7px;overflow-wrap:anywhere}
  .frame-palette-tabs button[aria-checked=true]{color:var(--frame-swatch);border-color:var(--frame-swatch);background:color-mix(in srgb,var(--frame-swatch) 11%,#11151d)}
  .frame-palette-tabs button:hover{background-color:#292e39}
  .frame-palette-tabs span{width:9px;height:9px;background:var(--frame-swatch);border-radius:50%;flex:none}
  .frame-palette-tabs button:focus-visible{outline:2px solid #fff;outline-offset:-4px}
  @media(forced-colors:active){.frame-palette-tabs button[aria-checked=true]{border-color:Highlight;border-width:3px}}
}`
