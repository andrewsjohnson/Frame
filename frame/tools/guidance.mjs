import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { formatFrame } from '../src/format.mjs'
import { addViteStarter } from './vite-starter.mjs'
import { impact, delta } from './impact.mjs'
import { renderInsights, describeRenderer, describeField } from '../src/render-insights.mjs'
import { visitDependencies } from '../src/graph.mjs'

const read = (path) => readFileSync(new URL('../' + path, import.meta.url), 'utf8')
export const version = JSON.parse(read('package.json')).version
const topics = {
  arguments: 'Content',
  components: 'Components',
  state: 'Counter',
  styling: 'Styles',
  resources: 'Search',
  actions: 'Rename',
  imports: 'interop/Inferred',
  effects: 'interop/Clock',
  capabilities: 'Dice',
  callbacks: 'Pool',
  cancellation: 'Lookup',
  parallel: 'Departures',
  recovery: 'Arrivals',
  server: 'Server',
  testing: 'Counter'
}

export function guide(command, args) {
  const [arg] = args
  if (command === 'init') {
    const vite = args.length === 2 && args[1] === '--vite'
    if ((!vite && args.length !== 1) || !arg || arg.startsWith('-'))
      throw Error('Expected frame init new-directory [--vite]')
    const app = formatFrame(read('examples/Counter.frame'))
    const test = formatFrame(
      read('tests/Counter.test.frame').replace('../examples/Counter.frame', '../App.frame'),
      { test: true }
    )
    const instructions =
      read('docs/starter-agents.md') +
      (vite
        ? '\n## Vite development\n\nUse npm run dev for live updates and npx frame for the local CLI. Run npm run check before starting Vite to check Frame and TypeScript together. Run npm test and npm run build before finishing. Keep vendor/frame-language.tgz with the project. Frame owns generated *.d.frame.ts files.\n'
        : '')
    mkdirSync(arg)
    mkdirSync(join(arg, 'tests'))
    for (const [path, body] of [
      ['App.frame', app],
      ['tests/Counter.test.frame', test],
      ['AGENTS.md', instructions]
    ])
      writeFileSync(join(arg, path), body, { flag: 'wx' })
    if (vite) {
      addViteStarter(arg)
      console.log('Created ' + arg + '. From that directory run npm install and npm run dev.')
      return
    }
    console.log('Created ' + arg + '. From that directory run frame context and frame test.')
    return
  }
  const topic = arg ?? '--primer'
  if (args.length > 1 || (topic !== '--primer' && !Object.hasOwn(topics, topic)))
    throw Error('Available topics: --primer, ' + Object.keys(topics).join(', '))
  console.log('Frame ' + version)
  if (topic === '--primer') {
    console.log(
      'Declare typed inputs on a component. Use state for mutable values and let for derived values.'
    )
    console.log('Actions group updates in edit blocks. A view binds controls to state and actions.')
    console.log(
      'Use /// directly above a component for catalog guidance. Check an entry with frame check App.frame.'
    )
    console.log('More examples via frame docs <topic> — ' + Object.keys(topics).join(', '))
  }
  const file =
    topic === 'arguments'
      ? 'docs/Content.frame'
      : topic === 'testing'
        ? 'tests/Counter.test.frame'
        : 'examples/' + (topics[topic] ?? 'Counter') + '.frame'
  console.log('// ' + file + '\n' + read(file))
}

export function describeProject(ir, source, path, focus, json, command, since) {
  const entry = basename(path)
  const files = ir.project?.files ?? [
    { file: entry, start: 0, end: source.length, imports: [], symbols: {} }
  ]
  const aliases = new Map()
  for (const unit of files)
    for (const [name, id] of Object.entries(unit.symbols))
      if (!aliases.has(id) || unit.exports.includes(name)) aliases.set(id, name)
  const display = (id) => aliases.get(id) ?? id
  const typed = (p) => ({ name: p.name, type: p.type.replace(/\b\w+\b/g, display) })
  const functions = new Map(ir.functions.map((fn) => [fn.name, fn]))
  const units = new Map()
  const ids = new Map(
    ir.components.map((c) => {
      const unit = files.find((f) => f.start <= c.at && c.at <= f.end) ?? files.at(-1)
      units.set(c, unit)
      return [c.name, unit.file + '#' + display(c.name)]
    })
  )
  const components = ir.components.map((c) => {
    const id = ids.get(c.name)
    const unit = units.get(c)
    const lines = source.slice(unit.start, c.at).split('\n')
    const line = lines.length
    lines.pop()
    const notes = []
    while (/^\s*\/\/\//.test(lines.at(-1) ?? '')) notes.unshift(lines.pop().trim().slice(3).trim())
    const children = new Set(),
      sources = new Set(),
      seen = new Set()
    function follow(decl) {
      if (!decl || seen.has(decl)) return
      seen.add(decl)
      visitDependencies(decl, (kind, node) => {
        if (kind === 'functions') follow(functions.get(node.name))
        if (kind === 'components' && ids.has(node.name)) children.add(ids.get(node.name))
        if (kind === 'sources') sources.add(display(node.name))
      })
    }
    follow(c)
    return {
      id,
      name: display(c.name),
      line,
      kind: c.react ? 'react' : (c.placement ?? 'client'),
      usage: notes.join(' '),
      props: c.params.map(typed),
      fields: c.fields.map(typed),
      actions: c.actions.map((a) => a.name),
      children: [...children],
      sources: [...sources],
      parents: []
    }
  })
  const index = new Map(components.map((row) => [row.id, row]))
  for (const row of components) for (const child of row.children) index.get(child).parents.push(row.id)
  const matches = components.filter((row) => row.name === focus || row.id === focus)
  if (focus !== undefined && matches.length !== 1)
    throw Error('Expected one component. Choose from ' + [...index.keys()].join(', '))
  const target = matches[0]
  if (command === 'inspect' && target) {
    target.render = renderInsights(ir, ir.components[components.indexOf(target)].name)
    const fallback = target.render.fallback
    if (fallback) {
      const unit = files.find((f) => f.start <= fallback.at && fallback.at <= f.end)
      if (unit) {
        fallback.file = unit.file
        fallback.line = source.slice(unit.start, fallback.at).split('\n').length
      }
    }
  }
  if (command === 'impact') return impact(target, index, path, json)
  const selected = target
    ? new Set([target.id, ...(command === 'inspect' ? [] : [...target.parents, ...target.children])])
    : null
  const result = {
    schema: 'frame.context/1',
    project: createHash('sha256').update(resolve(path)).digest('hex'),
    version,
    entry,
    root: ids.get(ir.entry),
    focus: target?.id,
    files: files.map(({ file, imports, start, end }) => {
      const external = ir.functions
        .filter((fn) => fn.js && fn.at >= start && fn.at <= end)
        .map((fn) => ({
          name: display(fn.name),
          ...fn.js,
          params: fn.params.map(typed),
          result: fn.result.replace(/\b\w+\b/g, display)
        }))
      const hash = createHash('sha256').update(source.slice(start, end))
      if (external.length) hash.update('\0' + JSON.stringify(external))
      return { file, imports, hash: hash.digest('hex'), ...(external.length ? { external } : {}) }
    }),
    components: components.filter((row) => !selected || selected.has(row.id))
  }
  if (since) delta(result, since)
  if (json) return JSON.stringify(result, null, 2)
  const output = ['Frame ' + version + ' · ' + (result.root ?? entry)]
  if (since) {
    for (const key of ['removedFiles', 'removedComponents', 'affectedFiles'])
      if (result[key].length) output.push(key + '  ' + result[key].join(', '))
    if (!result.files.length && !result.removedFiles.length) output.push('No source changes')
  }
  for (const f of result.files) {
    output.push(f.file + (f.imports.length ? ' imports ' + f.imports.join(', ') : ''))
    for (const fn of f.external ?? []) {
      const alias = fn.name === fn.exportName ? '' : ' as ' + fn.name
      output.push(
        '  ' +
          fn.specifier +
          ' · ' +
          fn.exportName +
          alias +
          '(' +
          fn.params.map((p) => p.name + ': ' + p.type).join(', ') +
          ') → ' +
          fn.result +
          ' · ' +
          fn.evidence +
          ' ' +
          (fn.effects.join(', ') || 'pure')
      )
    }
  }
  for (const row of result.components) {
    output.push('', (target === row ? '> ' : '') + row.id + ' · line ' + row.line + ' · ' + row.kind)
    if (row.usage) output.push('  ' + row.usage)
    for (const key of ['props', 'fields', 'actions', 'sources', 'parents', 'children'])
      if (row[key].length)
        output.push(
          '  ' +
            key +
            '  ' +
            row[key].map((v) => (typeof v === 'string' ? v : v.name + ': ' + v.type)).join(', ')
        )
    if (row.render) {
      const issue = row.render.fallback
      const where = issue?.file ? ' (' + issue.file + ':' + issue.line + ')' : ''
      output.push('  ' + describeRenderer(row.render) + where)
      if (row.render.fields.length) output.push('  Possible update impact')
      for (const field of row.render.fields)
        output.push('    ' + field.name + ' → ' + describeField(field))
    }
  }
  return output.join('\n')
}
