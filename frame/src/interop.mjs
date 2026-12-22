import { FrameError } from './parser.mjs'

// This list is shared by the declaration emitter, preview and HTML exporter.
// Follow component calls in every arm, including content passed through slots.
export function hostRequirements(ir, onNode) {
  const components = new Map(ir.components.map((c) => [c.name, c]))
  const seen = new Set(),
    registry = new Map()
  function visit(nodes) {
    for (const v of nodes ?? []) {
      onNode?.(v)
      if (v.component) follow(v.name)
      visit(v.children)
      visit(v.yes)
      visit(v.no)
      for (const arm of v.arms ?? []) visit(arm.body)
      for (const slot of v.slots ?? []) visit(slot.children)
    }
  }
  function follow(name) {
    if (seen.has(name)) return
    seen.add(name)
    const component = components.get(name)
    if (component?.react) registry.set(component.hostName, component)
    else visit(component?.views)
  }
  follow(ir.entry)
  return [...registry.values()]
}
const paletteProps = {
  label: 'String',
  value: 'String',
  options: 'List<String>',
  onChange: 'Action<String>'
}
export function hasDefaultHost(c) {
  return (
    c.hostName === 'PaletteTabs' &&
    c.params.length === 4 &&
    c.params.every((p) => Object.hasOwn(paletteProps, p.name) && paletteProps[p.name] === p.type)
  )
}
export function checkHosts(ir, components, standalone = false) {
  for (const c of hostRequirements(ir)) {
    const name = c.hostName
    const supplied = components != null && Object.hasOwn(components, name)
    const impl = supplied && components[name]
    if (!supplied && hasDefaultHost(c)) continue
    if (
      typeof impl === 'function' ||
      (impl &&
        typeof impl === 'object' &&
        ['react.memo', 'react.forward_ref', 'react.lazy'].some(
          (tag) => impl.$$typeof === Symbol.for(tag)
        ))
    )
      continue
    throw new FrameError(
      standalone ? 'E1008' : 'R1001',
      'React component ' + name + ' needs a host implementation',
      c.at,
      'Build with --target react and supply configure({ components: { ' +
        name +
        ' } }) in your React app.'
    )
  }
}

// A slot is an opaque view value. Frame fragments carry their caller's
// lexical owner. React children may include opaque or cyclic objects.
const fragmentMark = Symbol('Frame view')
// A mounted layout may still hold its old input during a stylesheet swap.
// Resolve indices against the rule table that produced this content.
export function frameFragment(nodes, owner, design = null) {
  return Object.freeze({ [fragmentMark]: true, nodes, owner, design })
}
export function hostFragment(value) {
  return value?.[fragmentMark] ? value : Object.freeze({ [fragmentMark]: true, value })
}
export function isFragment(value) {
  return value?.[fragmentMark] === true
}

export function checkReactEntry(ir) {
  const app = ir.components.find((c) => c.name === ir.entry)
  const p = app?.params.find((x) => x.name === 'key' || x.name === 'ref')
  if (p)
    throw new FrameError(
      'E1009',
      'React reserves ' + p.name + ' on the entry component',
      p.at,
      'Rename this input before generating a React module.'
    )
}
