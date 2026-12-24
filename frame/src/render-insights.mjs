// Static production plans. Report possible dependencies rather than predicting
// how often a user will interact, a branch will mount or React will render.
import { localPlan } from './local-plan.mjs'
import { clientProgram } from './target.mjs'
import { regionPlan, rowPlan } from './machine.mjs'

const text = new Set(['Title', 'Text', 'ErrorText'])
const count = (n, name) => n + ' ' + name + (n === 1 ? '' : 's')

function localFields(ir, component, plan) {
  const fields = [
    ...component.params,
    ...component.fields,
    ...(plan.writes ?? []).map((name) => ({ name }))
  ]
  const lets = component.fields.filter((f) => f.k === 'let')
  const children = new Map(ir.components.map((c) => [c.name, c]))
  const sites = []
  let cursor = 0
  function visit(views) {
    for (const v of views) {
      const mask = plan.views[cursor++]
      if (v.k === 'if') {
        sites.push({ mask, kind: 'conditions' })
        visit(v.yes)
        visit(v.no)
      } else if (v.component) {
        visit(children.get(v.name).views)
      } else if (v.children) visit(v.children)
      else sites.push({ mask, kind: text.has(v.name) ? 'texts' : 'controls' })
    }
  }
  visit(component.views)
  return fields.map((field, i) => {
    let dirty = 1 << i
    const derived = []
    for (const [j, f] of lets.entries()) {
      if (plan.derived[j] & dirty) {
        dirty |= 1 << fields.indexOf(f)
        derived.push(f.name)
      }
    }
    const impact = { name: field.name, derived, texts: 0, controls: 0, conditions: 0 }
    for (const { mask, kind } of sites) if (mask & dirty) impact[kind]++
    return impact
  })
}

function generalFields(c, regions) {
  // Derived dependencies are conservative. A match or a short circuit can
  // read fewer fields at runtime. Only count the outermost reusable regions.
  const roots = []
  function visit(nodes) {
    for (const node of nodes) {
      if (regions.has(node)) roots.push(regions.get(node))
      else if (node.k === 'widget' && node.children) visit(node.children)
      else if (node.k === 'if') {
        visit(node.yes)
        visit(node.no)
      } else if (node.k === 'match') {
        for (const arm of node.arms) visit(arm.body)
      }
    }
  }
  visit(c.views)
  const derivedReads = c.fields
    .filter((f) => f.k !== 'state')
    .map((f) => {
      const reads = new Set()
      function walk(x) {
        if (!x || typeof x !== 'object') return
        if (x.k === 'ref' && x.origin !== 'local') reads.add(x.path[0])
        for (const child of Object.values(x)) walk(child)
      }
      walk(f.value)
      return { field: f, reads }
    })
  return [...c.params, ...c.fields].map(({ name }) => {
    const dirty = new Set([name])
    const derived = []
    for (const { field, reads } of derivedReads) {
      if ([...reads].some((dep) => dirty.has(dep))) {
        dirty.add(field.name)
        if (field.k === 'let') derived.push(field.name)
      }
    }
    const affected = roots.filter((deps) => deps.some((dep) => dirty.has(dep))).length
    return { name, derived, affected, regions: roots.length }
  })
}

export function renderInsights(original, componentName = original.entry) {
  const c = original.components.find((component) => component.name === componentName)
  if (!c) return null
  const entry = original.entry === componentName
  if (c.react || c.placement === 'server')
    return { entry, renderer: c.react ? 'host' : 'server', fields: [] }
  const ir = clientProgram(entry ? original : { ...original, entry: componentName })
  let fallback
  const plan = localPlan(ir, (failure) => {
    fallback = failure
  })
  if (plan)
    return {
      entry,
      renderer: 'local',
      ...(plan.writes && { writes: plan.writes }),
      ...(plan.rows && {
        keyed: Object.keys(plan.rows.ends).length,
        fixedRows: true,
        counts: plan.rows.counts.map((i) => c.fields.filter((f) => f.k === 'let')[i].name)
      }),
      fields: localFields(ir, c, plan)
    }

  if (fallback && original.project?.files) {
    const names = new Map()
    for (const file of original.project.files)
      for (const [name, id] of Object.entries(file.symbols))
        if (!names.has(id) || file.exports.includes(name)) names.set(id, name)
    fallback.reason = fallback.reason.replace(/\b[A-Za-z_]\w*\b/g, (word) => names.get(word) ?? word)
  }
  let keyed = 0,
    reusable = 0
  function loops(nodes) {
    for (const node of nodes) {
      if (node.k === 'for') {
        keyed++
        if (rowPlan(node, ir)) reusable++
      }
      if (node.children) loops(node.children)
      if (node.k === 'if') {
        loops(node.yes)
        loops(node.no)
      }
      if (node.k === 'match') for (const arm of node.arms) loops(arm.body)
      for (const slot of node.slots ?? []) loops(slot.children)
    }
  }
  loops(c.views)
  const regions = regionPlan(c, ir)
  return {
    entry,
    renderer: 'general',
    fallback,
    keyed,
    reusable,
    fields: generalFields(c, regions)
  }
}

export function describeRenderer(info) {
  const mode = info.entry ? 'Production' : 'As a standalone entry'
  if (info.renderer === 'host') return 'Rendering is supplied by a React host.'
  if (info.renderer === 'server') return 'Server component. Inspect its client entries separately.'
  if (info.fixedRows) return mode + ' · local updates in ' + count(info.keyed, 'fixed keyed loop')
  if (info.renderer === 'local')
    return mode + ' · local updates' + (info.writes ? ' with server writes' : '')
  const loops = info.keyed
    ? ' · row reuse in ' + info.reusable + ' of ' + count(info.keyed, 'keyed loop')
    : ''
  return mode + ' · general renderer' + loops + (info.fallback ? ' · ' + info.fallback.reason : '')
}

export function describeField(field) {
  const parts = []
  if (field.derived.length)
    parts.push('recomputes ' + field.derived.map((name) => '“' + name + '”').join(', '))
  if (field.texts) parts.push(count(field.texts, 'text binding'))
  if (field.controls) parts.push(count(field.controls, 'control'))
  if (field.conditions) parts.push(count(field.conditions, 'condition'))
  if (field.regions !== undefined) {
    if (field.regions)
      parts.push(field.affected + ' of ' + count(field.regions, 'independent view region'))
    parts.push('dynamic views checked at runtime')
  }
  return parts.join(' · ') || 'no direct view dependencies'
}

export function impactHover(ir, componentName, fieldName) {
  if (!ir?.components || !componentName) return null
  const info = renderInsights(ir, componentName)
  const field = info?.fields.find((field) => field.name === fieldName)
  if (!field) return null
  return 'Update impact · ' + describeRenderer(info) + '\n\n' + describeField(field)
}
