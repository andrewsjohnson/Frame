// Project linking is independent of storage. A reader receives paths within
// one root, and the ordinary Frame checker sees resolved declarations.
import { allErrors, collectErrors, FrameError, parse, scan, jsContract } from './parser.mjs'
import { builtins, yielding, widgets, newerWidgets, compileParsed, resolveSlotBlocks } from './check.mjs'
import { styleProperties } from './style-check.mjs'

const groups = ['themes', 'sources', 'records', 'functions', 'components', 'unions', 'models']
const positions = new Set(['at', 'valueAt', 'methodAt', 'end', 'insert'])
const std = new Map([
  [
    'std/text',
    [
      'contains',
      'endsWith',
      'length',
      'lower',
      'replace',
      'split',
      'startsWith',
      'toFloat',
      'toInt',
      'trim',
      'upper'
    ]
  ],
  [
    'std/collections',
    'all any append at count drop filter find first join last lookup map reduce remove reverse rotate sortBy sum take'.split(
      ' '
    )
  ]
])
std.set(
  'std/time',
  'addDays addDuration addHours addMinutes addMonths addSeconds addYears date dateOf dateText dateTime dateTimeIn dateTimeText day daysBetween duration durationBetween hour inHours inMilliseconds inMinutes inSeconds instantIn instantText minute month second secondsBetween timeOf timeOfDay timeOfDayText toDate toDateTime toInstant toTimeOfDay weekday year'.split(
    ' '
  )
)
const reserved = new Set([
  ...Object.keys(widgets).filter((name) => !newerWidgets.has(name)),
  ...Object.keys(builtins).filter((name) => !yielding.has(name)),
  'Int',
  'Float',
  'String',
  'Color',
  'Length',
  'Bool',
  'Paths',
  'Action',
  'View',
  'List',
  'Resource',
  'Binding',
  'Style',
  'Range',
  'store',
  'store.write'
])
const prefix = '__Fm_'
const typeParam = prefix + 'P_'
const originalParam = (name) => (name.startsWith(typeParam) ? name.slice(typeParam.length) : name)
// A live editor may probe a partially typed expression using the last good
// dependency graph. Neither source text nor this parse cache enters the IR.
const snapshots = new WeakMap()
const declaration = /^(record|type|source|fn|model|style|theme|component|server|client)$/
const point = (def, message = 'Declared here') => ({ file: def.file, at: def.at, message })
function problem(file, at, message, code = 'E0901', related) {
  const error = new FrameError(code, message, at)
  error.file = file
  if (related) error.related = related
  throw error
}
function fileError(e, file) {
  if (e instanceof RangeError) e = new FrameError('E0102', 'Expression nesting limit exceeded')
  if (e instanceof FrameError) for (const error of allErrors(e)) error.file ??= file
  throw e
}
function pathOf(input, base = '', at = 0) {
  if (base && std.has(input)) return input
  if (
    typeof input !== 'string' ||
    !input ||
    input.length > 512 ||
    /^[\\/]|[\\:\0-\x1f?#]/.test(input) ||
    (base && !/^\.\.?\//.test(input))
  )
    problem(
      base || String(input),
      at,
      'Use a relative Frame module path or a standard library module',
      'E0902'
    )
  const parts = base ? base.split('/').slice(0, -1) : []
  for (const part of input.split('/')) {
    if (part === '..') {
      if (!parts.length) problem(base || input, at, 'An import cannot leave the project root', 'E0902')
      parts.pop()
    } else if (part !== '.') {
      if (!/^[\w-]+(?:\.[\w-]+)*$/.test(part))
        problem(base || input, at, 'Invalid module path ' + input, 'E0902')
      parts.push(part)
    }
  }
  if (!parts.length || /(^|\/)\.{1,2}$/.test(input))
    problem(base || input, at, 'Missing file name', 'E0902')
  const path = parts.join('/')
  if (path.length > 512) problem(base || input, at, 'Module path is too long', 'E0902')
  return path.endsWith('.frame') ? path : path + '.frame'
}

// Only explicit .js/.mjs extensions and package names select the Node
// resolver. Virtual projects never acquire filesystem access implicitly.
export function isJSModule(raw) {
  if (
    typeof raw !== 'string' ||
    raw.length > 512 ||
    raw.startsWith('std/') ||
    raw.split('/').some((p, i) => p === '..' || (p === '.' && i > 0))
  )
    return false
  return (
    /^\.\/(?:[\w.-]+\/)*[\w.-]+\.(?:mjs|js)$/.test(raw) ||
    /^(?:@[\w-]+\/)?[\w-][\w.-]*(?:\/[\w.-]+)*$/.test(raw)
  )
}

// Only top-level import clauses and export markers need new grammar.
// Mask those ranges so the parser retains original UTF-16 offsets.
function header(source, file, { syntaxOnly = false } = {}) {
  if (source.length > 100000) problem(file, 0, 'Source exceeds 100,000 characters', 'E0102')
  // Unreadable text is reported when the body is parsed, with its neighbours.
  // Inside an import there is no body to parse, so it is reported here.
  const unreadable = []
  const tokens = scan(source, 0, unreadable)
  const readable = (token) => {
    if (token.k === 'unreadable')
      problem(file, token.at, unreadable.find((e) => e.at === token.at).message, 'E0100')
  }
  const exports = new Set(),
    imports = [],
    external = [],
    blanks = []
  let i = 0,
    depth = 0
  const current = () => tokens[i]
  const eat = (v) => current().v === v && !!tokens[i++]
  function need(v) {
    readable(current())
    if (!eat(v)) problem(file, current().at, "Expected '" + v + "' in import")
  }
  function id() {
    readable(current())
    if (current().k !== 'id') problem(file, current().at, 'Expected an imported name')
    return tokens[i++].v
  }
  while (current().k !== 'end') {
    const t = current()
    if (!depth && eat('import')) {
      need('{')
      const names = []
      while (true) {
        const at = current().at
        let name = id()
        while (eat('.')) name += '.' + id()
        const local = eat('as') ? id() : name
        const contract = jsContract(eat, need, id)
        names.push({ name, local, at, ...(contract && { contract }) })
        if (eat('}')) break
        need(',')
        if (eat('}')) break
      }
      need('from')
      const path = current()
      readable(path)
      if (path.k !== 'string') problem(file, path.at, 'Expected a quoted module path')
      let raw
      try {
        raw = JSON.parse(path.v)
      } catch {
        problem(file, path.at, 'Invalid module path literal', 'E0902')
      }
      if (isJSModule(raw)) external.push({ specifier: raw, at: path.at, names })
      else {
        const annotated = names.find((n) => n.contract)
        if (annotated)
          problem(file, annotated.at, 'Only JavaScript imports take an effect contract', 'E1902')
        imports.push({ file: syntaxOnly ? raw : pathOf(raw, file, path.at), at: path.at, names })
      }
      blanks.push([t.at, path.at + path.v.length])
      i++
    } else if (!depth && eat('export')) {
      const react = current().v === 'react' && tokens[i + 1]?.v === 'component'
      readable(current())
      if (!react && !declaration.test(current().v)) problem(file, current().at, 'Export a declaration')
      blanks.push([t.at, t.at + t.v.length])
      exports.add(current().at)
    } else {
      if ('({['.includes(t.v)) depth++
      if (')}]'.includes(t.v)) depth--
      i++
    }
  }
  const chars = source.split('')
  for (const [from, to] of blanks)
    for (let n = from; n < to; n++) if (chars[n] !== '\n' && chars[n] !== '\r') chars[n] = ' '
  return { imports, external, exports, body: chars.join('') }
}
export { header as parseModuleHeader }
// The editor can still recover finished imports from an unfinished body.
export function externalImports(source, file) {
  return header(source, file).external
}

export function projectDependencies(source, file) {
  file = pathOf(file)
  try {
    const { imports, external, body } = header(source, file)
    // Import declarations can change without any Frame files changing.
    // The test cache must not certify a graph it cannot fully fingerprint.
    if (external.length)
      problem(file, external[0].at, 'External type declarations require resolution', 'E0902')
    const dependencies = new Set(imports.map((i) => i.file).filter((f) => !std.has(f)))
    // An explicit checked adapter is compiled into the program. Its source
    // must participate in test invalidation even when there are no imports.
    if (/\bjs\b/.test(body)) {
      const dir = file.slice(0, file.lastIndexOf('/') + 1)
      for (const f of parse(body, { module: true }).functions) {
        if (f.js?.evidence !== 'checked') continue
        if (!f.js.specifier.startsWith('./') || !f.js.specifier.endsWith('.mjs'))
          problem(file, f.at, 'Checked adapters need local .mjs files', 'E1903')
        dependencies.add(dir + f.js.specifier.slice(2))
      }
    }
    return [...dependencies]
  } catch (e) {
    fileError(e, file)
  }
}

function describe(source, file) {
  try {
    const { imports, external, exports, body } = header(source, file)
    const ast = parse(body, { module: true })
    return { ast, imports, external, exports, source }
  } catch (e) {
    fileError(e, file)
  }
}
function identity(file) {
  // Escape every non-alphanumeric, including underscores, so a separator
  // can never be confused with a character in a module's name.
  return (
    prefix +
    file.length +
    '_' +
    file.slice(0, -6).replace(/[^A-Za-z0-9]/g, (x) => '_' + x.charCodeAt(0).toString(16) + '_') +
    '__'
  )
}
function declare(unit, name, def, at = def.at) {
  const earlier = unit.scope.get(name)
  if (earlier) problem(unit.file, at, 'Duplicate module binding ' + name, 'E0904', point(earlier))
  if (name.startsWith(prefix) || (reserved.has(name) && (!def.std || def.name !== name)))
    problem(unit.file, at, 'Reserved module name ' + name, 'E0904')
  unit.scope.set(name, def)
}
function declarations(file, part, entry) {
  const unit = { ...part, file, scope: new Map(), locals: new Map(), public: new Map() }
  const id = identity(file)
  function add(name, kind, at, pub, group) {
    const external =
      kind === 'sources' || (file === entry && kind === 'components' && name === unit.ast.entry)
    const def = { name, kind, at, file, pub, group, id: external ? name : id + name }
    declare(unit, name, def)
    unit.locals.set(name, def)
    if (pub) unit.public.set(name, def)
    return def
  }
  for (const kind of groups)
    for (const d of unit.ast[kind]) {
      const decl = add(d.name, kind, d.at, unit.exports.has(d.at))
      if (kind === 'components') decl.params = d.params
      if (d.variants) decl.cases = d.variants.map((v) => add(v.name, 'variants', v.at, decl.pub, d.name))
    }
  return unit
}
function bindImports(unit, all) {
  for (const dep of unit.imports) {
    const exported = all.get(dep.file)?.public
    for (const imported of dep.names) {
      const { name, at, local } = imported
      const binding =
        exported?.get(name) ??
        (std.get(dep.file)?.includes(name)
          ? { name, id: name, at: 0, file: dep.file, kind: 'functions', pub: true, std: true }
          : null)
      if (!binding) {
        const hidden = all.get(dep.file)?.locals.get(name)
        if (hidden)
          problem(
            unit.file,
            at,
            name + ' is private in ' + dep.file,
            'E0905',
            point(hidden, 'Add export here to make this name public.')
          )
        problem(unit.file, at, 'No export named ' + name + ' in ' + dep.file, 'E0905')
      }
      declare(unit, local, binding, at)
      for (const variant of binding.cases ?? []) declare(unit, variant.name, variant, at)
    }
  }
}

// Qualify declarations and references on a fresh AST. Text, labels, named
// argument keys, field selectors and lexical bindings keep their spellings.
function link(unit, globalNames) {
  const { scope, file } = unit
  const ast = structuredClone(unit.ast)
  const signatures = []
  const hidden = (name, x) => {
    const other = globalNames.get(name)
    if (name.startsWith(prefix))
      problem(file, x.at, 'Internal module names are not available in source', 'E0905')
    if (other && !scope.has(name) && !reserved.has(name))
      problem(file, x.at, 'The name ' + name + ' is not imported in ' + file, 'E0905', point(other))
  }
  function symbol(name, x, allowed) {
    const def = scope.get(name)
    // Another file can define a function that shares a newer built-in's name.
    if (!def && yielding.has(name) && allowed.includes('functions')) {
      x.builtin = true
      return name
    }
    if (!def) hidden(name, x)
    if (def && !allowed.includes(def.kind))
      problem(file, x.at, 'Cannot use ' + name + ' here', 'E0202', point(def))
    return def?.id ?? name
  }
  for (const kind of groups)
    for (const d of ast[kind]) {
      const decl = unit.locals.get(d.name)
      d.name = decl.id
      const generics = new Map()
      // A type parameter in a library must not conflict with an unrelated
      // declaration in the entry file. Keep generic substitution lexical.
      if (d.param)
        d.param = d.param
          .split(',')
          .map((name) => {
            if (scope.has(name) || reserved.has(name) || name.startsWith(prefix))
              problem(file, d.at, 'Type parameter conflicts with ' + name, 'E0201')
            const id = decl.id === decl.name ? name : typeParam + name
            generics.set(name, id)
            return id
          })
          .join(',')
      function type(t, x, pub = false) {
        return t?.replace(/[A-Za-z_]\w*/g, (name) => {
          if (generics.has(name)) return generics.get(name)
          if (reserved.has(name)) return name
          const def = scope.get(name)
          if (!def && newerWidgets.has(name)) return name
          if (!def) hidden(name, x)
          if (!def) return name
          if (!['records', 'unions'].includes(def.kind))
            problem(file, x.at, 'Expected a type, found ' + name, 'E0203', point(def))
          if (pub && !def.pub)
            problem(
              file,
              x.at,
              'Exported ' + decl.name + ' exposes private type ' + name,
              'E0906',
              point(def, 'Export this type or change the signature.')
            )
          return def.id
        })
      }
      const owners = new Set((d.owns ?? []).map((x) => x.name))
      function property(name, value, locals) {
        if (styleProperties[name] === 'Enum' && value.k === 'ref') return
        if (
          (value.name === 'stroke' || value.name === 'blur') &&
          value.k === 'call' &&
          ['Stroke', 'Blur'].includes(styleProperties[name])
        )
          walk(value.args, locals)
        else walk(value, locals)
      }
      function walk(x, locals) {
        if (!x || typeof x !== 'object') return
        if (Array.isArray(x)) {
          for (const child of x) walk(child, locals)
          return
        }
        switch (x.k) {
          case 'property':
            return property(x.name, x.value, locals)
          case 'ref':
            if (x.path.length === 1 && !locals.has(x.path[0]))
              x.path[0] = symbol(x.path[0], x, ['functions', 'variants'])
            return
          case 'request': {
            const src = scope.get(x.name)
            if (src?.kind === 'sources') x.name = src.id
            else {
              hidden(x.name, x)
              problem(file, x.at, 'Unknown source ' + x.name, 'E0703')
            }
            break
          }
          case 'await': {
            if (x.recover) walk(x.recover, locals)
            const call = x.value
            if (call.k !== 'call' || call.receiver || call.name === 'store.write') break
            // A qualified host name has no implicit receiver. Do not resolve
            // just its last segment as an imported function or model method.
            const binding = scope.get(call.name)
            if (!binding) hidden(call.name, call)
            if (binding?.kind !== 'sources' && binding?.kind !== 'functions')
              problem(file, call.at, 'Unknown server action ' + call.name, 'E1204')
            call.name = binding.id
            return walk(call.args, locals)
          }
          case 'call': {
            const path = x.name.split('.')
            const method = path.pop()
            // A same-named scalar local is not callable and the checker can
            // fall back to a global function. Reject internal spellings first.
            if (method.startsWith(prefix)) hidden(method, x)
            if (x.name === 'store.write') break
            if (!x.receiver && scope.get(x.name)?.kind === 'sources') {
              x.name = scope.get(x.name).id
              break
            }
            if (path.length === 1 && owners.has(path[0])) break
            const chained = x.receiver || path.length
            if (!locals.has(method)) {
              const id = symbol(
                method,
                x,
                chained ? ['functions'] : ['functions', 'records', 'variants']
              )
              if (chained && id !== method) x.chainSpelling = method
              x.name = [...path, id].join('.')
            }
            break
          }
          case 'slot':
            // Slot labels name inputs, never module symbols. Their contents
            // resolve in the caller's lexical scope, including loop items.
            return walk(x.children, locals)
          case 'widget': {
            const control =
              Object.hasOwn(widgets, x.name) &&
              !(newerWidgets.has(x.name) && scope.get(x.name)?.kind === 'components')
            if (!control) {
              const def = scope.get(x.name)
              x.name = symbol(x.name, x, ['components'])
              if (def) resolveSlotBlocks(x, def.params, (name) => scope.get(name)?.kind === 'components')
            }
            for (const arg of x.args) {
              if (control && arg.name === 'theme' && arg.value.path)
                arg.value.path[0] = symbol(arg.value.path[0], arg.value, ['themes'])
              else if (!control) walk(arg.value, locals)
              else if (!['part', 'themeMode'].includes(arg.name)) property(arg.name, arg.value, locals)
            }
            walk(x.key, locals)
            walk(x.children, locals)
            return
          }
          case 'lambda':
            for (const p of x.params) if (p.type) p.type = type(p.type, p)
            return walk(x.body, new Set([...locals, ...x.params.map((p) => p.name)]))
          case 'recover':
          case 'match':
            walk(x.value, locals)
            for (const arm of x.arms) {
              if (
                !['Loading', 'Ready', 'Failed'].includes(arm.name) ||
                scope.get(arm.name)?.kind === 'variants'
              )
                arm.name = symbol(arm.name, arm, ['variants'])
              walk(arm.body, new Set([...locals, ...arm.names]))
            }
            return
          case 'for': {
            walk(x.list, locals)
            const block = new Set([...locals, x.item])
            walk(x.key, block)
            if (x.index) block.add(x.index)
            return walk(x.children, block)
          }
          case 'choose':
          case 'if':
            walk(x.test, locals)
            walk(x.yes, x.capture ? new Set([...locals, x.capture]) : locals)
            return walk(x.no, locals)
        }
        for (const child of Object.values(x)) walk(child, locals)
      }
      const params = new Set()
      for (const p of d.params ?? []) {
        p.type = type(p.type, p, decl.pub)
        walk(p.init, new Set())
        params.add(p.name)
      }
      if (d.result) d.result = type(d.result, d, decl.pub)
      if (d.failureType) d.failureType = type(d.failureType, d, decl.pub)
      if (d.mutation) {
        d.invalidates = d.invalidates.map((name, i) => {
          const site = d.invalidationSites[i]
          const binding = scope.get(name)
          if (!binding) hidden(name, site)
          if (binding?.kind !== 'sources')
            problem(file, site.at, 'Expected a public source to invalidate, found ' + name, 'E1202')
          return binding.id
        })
      }
      for (const member of d.variants ?? []) {
        member.name = unit.locals.get(member.name).id
        member.types = member.types.map((t) => type(t, member, decl.pub))
      }
      if (d.value) walk(d.value, params)
      if (d.fields) {
        for (const own of d.owns) {
          own.from = symbol(own.from, own, ['models'])
          walk(own.args, params)
        }
        const bound = new Set([...params, ...owners, ...d.actions.map((a) => a.name)])
        for (const field of d.fields) {
          if (field.annotation) field.annotation = type(field.annotation, field)
          walk(field.value, bound)
          if (field.recover) walk(field.recover, bound)
          bound.add(field.name)
        }
        for (const action of d.actions) {
          const locals = new Set(bound)
          for (const p of action.params) {
            p.type = type(p.type, p, kind === 'models' && decl.pub)
            locals.add(p.name)
          }
          const walkSteps = (steps, locals) => {
            for (const step of steps) {
              if (step.k === 'branch') {
                walk(step.test, locals)
                walkSteps(step.yes, new Set([...locals, ...(step.capture ? [step.capture] : [])]))
                walkSteps(step.no, new Set(locals))
                continue
              }
              // Reserve sibling names for the checker's dependency diagnostic.
              if (step.k === 'parallel')
                for (const read of step.reads) if (read.name) locals.add(read.name)
              walk(step, locals)
              if (step.k === 'guard' && step.capture) locals.add(step.capture)
              if (step.k === 'let' || (step.k === 'await' && step.name)) locals.add(step.name)
            }
          }
          walkSteps(action.steps, locals)
        }
        walk(d.views, bound)
      }
      if (decl.pub)
        signatures.push([
          kind,
          d.name,
          d.placement,
          d.hostName,
          d.param,
          d.params?.map((p) => [p.name, p.type, !!p.init, p.positional]),
          d.result,
          d.failureType,
          d.hostEffects,
          d.invalidates,
          d.variants?.map((v) => [v.name, v.types])
        ])
    }
  return { ast, signatures }
}

function move(node, delta, seen) {
  if (!node || typeof node !== 'object' || !delta) return
  // Checked React calls can share a declaration's default expression. The
  // editor must translate each source offset only once after cloning a view.
  if (seen?.has(node)) return
  seen?.add(node)
  for (const [key, value] of Object.entries(node)) {
    if (positions.has(key) && typeof value === 'number') node[key] += delta
    else if (value && typeof value === 'object') move(value, delta, seen)
  }
}

export function projectLocation(ir, offset) {
  for (const item of ir?.project?.files ?? []) {
    if (offset >= item.start && offset <= item.end) return { file: item.file, at: offset - item.start }
  }
  return { file: undefined, at: offset }
}

function diagnose(e, ir, byId) {
  for (const extra of e.additional ?? []) mapDiagnostic(extra, ir, byId)
  throw mapDiagnostic(e, ir, byId)
}
function mapDiagnostic(e, ir, byId) {
  if (!(e instanceof FrameError)) throw e
  if (!e.file) Object.assign(e, projectLocation(ir, e.at))
  function display(id) {
    const sym = byId.get(id)
    if (!sym) return originalParam(id)
    if (!e.related && sym.file !== e.file) e.related = point(sym)
    return id === sym.name ? sym.name : sym.file + '::' + sym.name
  }
  e.message = e.message.replace(/\b__Fm_\w+/g, display)
  e.hint = e.hint.replace(/\b__Fm_\w+/g, display)
  return e
}

// Constructor lookup is nominal while checking. Runtime tags are part of
// the provider's data format, and each match already has a known sum type.
function restoreTags(ir, byId) {
  const tag = (id) => (byId.get(id)?.kind === 'variants' ? byId.get(id).name : id)
  function walk(node) {
    if (!node || typeof node !== 'object') return
    if (node.k === 'call' && node.target === 'variant') node.name = tag(node.name)
    if (node.k === 'match' || node.k === 'recover') for (const arm of node.arms) arm.name = tag(arm.name)
    for (const child of Object.values(node)) walk(child)
  }
  for (const sum of ir.unions) for (const v of sum.variants) v.name = tag(v.name)
  for (const module of ir.project.files)
    for (const name in module.symbols) module.symbols[name] = tag(module.symbols[name])
  for (const group of ['functions', 'models', 'components']) walk(ir[group])
}

function build(files, entry, options, cache, stats) {
  const read =
    typeof files === 'function'
      ? files
      : (file) =>
          files instanceof Map ? files.get(file) : Object.hasOwn(files, file) ? files[file] : undefined
  entry = pathOf(entry)
  const graph = new Map(),
    loading = new Set(),
    order = [],
    next = new Map()
  let size = 0
  // Files are independent until they are linked. Report what is wrong in each.
  const errors = collectErrors()
  function attempt(run) {
    try {
      return run()
    } catch (e) {
      if (!(e instanceof FrameError)) throw e
      errors.add(e)
    }
  }
  function load(file, parent = entry, at = 0) {
    if (loading.has(file))
      problem(parent, at, 'Import cycle: ' + [...loading, file].join(' → '), 'E0903')
    if (graph.has(file)) return
    const source = read(file)
    if (typeof source !== 'string') problem(parent, at, 'Module not found: ' + file, 'E0902')
    size += source.length
    if (graph.size >= 256 || size > 1000000)
      problem(parent, at, 'Project exceeds 256 files or 1,000,000 characters', 'E0102')
    let part = cache?.get(file)?.part
    if (part && part.source === source) stats.reused.push(file)
    else {
      part = describe(source, file)
      stats.parsed.push(file)
    }
    next.set(file, { part })
    // Keep raw parse results independent of any previous declaration files.
    if (part.external.length) {
      if (!options.resolveJS)
        problem(file, part.external[0].at, 'Use the Frame CLI for JavaScript module inference', 'E0902')
      const functions = options.resolveJS(file, part.external)
      part = { ...part, ast: { ...part.ast, functions: [...part.ast.functions, ...functions] } }
    }
    if (file === entry && !part.external.length && !part.imports.length && !part.exports.size) {
      if (!part.ast.entry) problem(file, source.length, 'Define a component to run', 'E0100')
      return part
    }
    const unit = declarations(file, part, entry)
    graph.set(file, unit)
    loading.add(file)
    for (const dep of unit.imports)
      if (!std.has(dep.file) && !errors.full) attempt(() => load(dep.file, file, dep.at))
    loading.delete(file)
    order.push(unit)
  }
  const single = attempt(() => load(entry))
  errors.finish()
  if (single) {
    try {
      const ir = compileParsed(structuredClone(single.ast), options)
      cache.clear()
      cache.set(entry, { part: single })
      return ir
    } catch (e) {
      fileError(e, entry)
    }
  }
  const root = graph.get(entry)
  if (!root.ast.entry && !options.library)
    problem(entry, root.source.length, 'Define a component to run', 'E0100')
  const linked = { version: 4, ...Object.fromEntries(groups.map((g) => [g, []])), entry: root.ast.entry }
  const globalNames = new Map(),
    byId = new Map(),
    reactHosts = new Map(),
    sources = new Map()
  const project = { entry, files: [] }
  for (const unit of order) {
    for (const def of unit.locals.values()) {
      globalNames.set(def.name, def)
      byId.set(def.id, def)
    }
    attempt(() => bindImports(unit, graph))
  }
  errors.finish()
  let start = 0
  const linkUnit = (unit) => {
    const { file } = unit
    let lowered
    try {
      lowered = link(unit, globalNames)
      move(lowered.ast, start)
    } catch (e) {
      fileError(e, file)
    }
    const { ast, signatures } = lowered
    // Linked declarations have distinct nominal identities. Their React
    // registry key stays public even when an import renames a component.
    // Host props are named, so reordering them preserves the contract.
    for (const d of ast.components) {
      if (!d.react) continue
      const contract = JSON.stringify(
        d.params.map((p) => [p.name, p.type, !!p.init]).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      )
      const first = reactHosts.get(d.hostName)
      if (first && first.contract !== contract)
        problem(
          file,
          d.at - start,
          'Conflicting React component signatures for ' + d.hostName,
          'E0907',
          point(first)
        )
      if (!first) reactHosts.set(d.hostName, { file, at: d.at - start, contract })
    }
    for (const d of ast.sources) {
      const first = sources.get(d.name)
      // A private source cannot be redeclared under a shared contract in
      // a different file, even when all argument and result types agree.
      const contract = JSON.stringify([
        d.placement,
        d.params.map((p) => [p.name, p.type]),
        d.result,
        d.failureType,
        d.invalidates
      ])
      if (first && first.contract !== contract)
        problem(
          file,
          d.at - start,
          'Conflicting host source signatures for ' + d.name,
          'E0907',
          point(first)
        )
      if (!first) {
        sources.set(d.name, { file, at: d.at - start, contract })
        linked.sources.push(d)
      }
    }
    for (const g of groups) if (g !== 'sources') linked[g].push(...ast[g])
    const end = start + unit.source.length
    project.files.push({
      file,
      start,
      end,
      imports: [...new Set(unit.imports.map((d) => d.file))],
      exports: [...unit.public.keys()],
      symbols: Object.fromEntries([...unit.scope].map(([name, def]) => [name, def.id]))
    })
    next.get(file).signatures = signatures
    start = end + 1
  }
  for (const unit of order) attempt(() => linkUnit(unit))
  errors.finish()
  linked.project = project
  if (options.probeFile) {
    const unit = project.files.find((f) => f.file === options.probeFile)
    if (unit) options = { ...options, probeAt: options.probeAt + unit.start }
  }
  let ir
  try {
    ir = compileParsed(linked, options)
  } catch (e) {
    diagnose(e, linked, byId)
  }
  if (ir.unions.length) restoreTags(ir, byId)
  for (const d of ir.models) {
    const def = byId.get(d.name)
    if (!def.pub) continue
    const labels = []
    for (const field of d.fields) {
      for (const name of field.type.match(/[a-zA-Z_]\w*/g) ?? []) {
        const symbol = byId.get(name)
        if (symbol && !symbol.pub)
          problem(
            def.file,
            def.at,
            'An exported model exposes private type ' + symbol.name,
            'E0906',
            point(symbol)
          )
      }
      labels.push([field.k, field.name, field.type])
    }
    next
      .get(def.file)
      .signatures.push([
        d.name,
        labels,
        d.actions.map((a) => [a.name, a.params.map((p) => [p.name, p.type])])
      ])
  }
  for (const fn of ir.functions) {
    const def = byId.get(fn.name)
    if (def?.pub && fn.callbackEffects)
      next.get(def.file).signatures.push([fn.name, 'callbackEffects', fn.callbackEffects])
  }
  for (const [file, data] of next) {
    data.signature = JSON.stringify(data.signatures)
    delete data.signatures
    if (cache?.get(file)?.signature !== data.signature) stats.interfacesChanged.push(file)
  }
  if (cache) {
    cache.clear()
    for (const [file, data] of next) cache.set(file, data)
  }
  snapshots.set(ir, { files: next, resolveJS: options.resolveJS, library: options.library })
  return ir
}

export function createProjectCompiler() {
  const cache = new Map()
  const compile = (files, entry, options = {}) => {
    const stats = { parsed: [], reused: [], interfacesChanged: [] }
    const ir = build(files, entry, options, cache, stats)
    compile.stats = stats
    return ir
  }
  return compile
}

export function compileProject(files, entry, options = {}) {
  return createProjectCompiler()(files, entry, options)
}

// Client-side completions must also exclude unmarked helpers that call a
// server fn. Follow the checked references or the available syntax tree.
export function serverFunctionNames(functions) {
  const hidden = new Set(
    functions.filter((d) => d.placement === 'server' || d.serverOnly).map((d) => d.name)
  )
  if (!hidden.size) return hidden
  const callers = new Map()
  for (const d of functions) {
    const pending = [d.value]
    while (pending.length) {
      const x = pending.pop()
      if (!x || typeof x !== 'object') continue
      let name
      if (x.k === 'function' || x.target === 'fn') name = x.name
      else if (x.k === 'call' && !x.target) {
        const key = x.name.split('.').at(-1)
        if (!d.params.some((p) => p.name === key && p.type.startsWith('('))) name = key
      } else if (
        x.k === 'ref' &&
        !x.origin &&
        x.path.length === 1 &&
        !d.params.some((p) => p.name === x.path[0])
      )
        name = x.path[0]
      if (name) {
        if (!callers.has(name)) callers.set(name, new Set())
        callers.get(name).add(d.name)
      }
      for (const child of Object.values(x)) pending.push(child)
    }
  }
  for (const name of hidden) for (const caller of callers.get(name) ?? []) hidden.add(caller)
  return hidden
}

// Provide editor signatures in the spelling and coordinate space of one
// module. Imported declarations have at = -1. This view is never executable.
export function projectFileIR(ir, file) {
  if (!ir?.project) return ir
  const unit = ir.project.files.find((f) => f.file === file)
  if (!unit) return null
  const aliases = new Map()
  for (const [name, id] of Object.entries(unit.symbols)) {
    if (!aliases.has(id)) aliases.set(id, [])
    aliases.get(id).push(name)
  }
  // Infer transitive requirements before hiding unimported declarations.
  const serverFns = serverFunctionNames(ir.functions)
  const view = { ...ir }
  const local = (id) => aliases.get(id)?.[0] ?? originalParam(id)
  const translate = (t) => t.replace(/[A-Za-z_]\w*/g, local)
  const displayNames = new Map()
  Object.defineProperty(view, 'displayType', {
    value(type) {
      return type.replace(/[A-Za-z_]\w*/g, (id) => displayNames.get(id) ?? local(id))
    }
  })
  function rewrite(node) {
    if (!node || typeof node !== 'object') return
    if (node.mutation) node.invalidates = node.invalidates.map(local)
    if (node.target === 'read' || node.target === 'mutation' || node.target === 'foreign')
      node.name = local(node.name)
    for (const [k, v] of Object.entries(node)) {
      if (
        typeof v === 'string' &&
        ['type', 'result', 'failureType', 'annotation', 'from', 'param'].includes(k)
      )
        node[k] = translate(v)
      else if (k === 'types' && Array.isArray(v)) node[k] = v.map(translate)
      else if (typeof v === 'object') rewrite(v)
    }
  }
  for (const g of groups) {
    view[g] = []
    for (const d of ir[g]) {
      const names = aliases.get(d.name)
      if (!names && g !== 'records' && g !== 'unions') continue
      for (const name of names ?? [d.name]) {
        const copy = structuredClone(d)
        copy.name = name
        if (!names) {
          copy.hidden = true
          const owner = ir.project.files.find((f) => d.at >= f.start && d.at <= f.end)
          copy.displayName = Object.keys(owner.symbols).find((k) => owner.symbols[k] === name) ?? name
          displayNames.set(name, owner.file + '::' + copy.displayName)
        }
        if (d.at >= unit.start && d.at <= unit.end) move(copy, -unit.start, new WeakSet())
        else {
          copy.at = -1
          if (g === 'functions' && !d.placement && serverFns.has(d.name)) copy.serverOnly = true
        }
        if (copy.variants) for (const v of copy.variants) v.name = local(v.name)
        rewrite(copy)
        view[g].push(copy)
      }
    }
  }
  for (const [name, id] of Object.entries(unit.symbols))
    if (name !== id && Object.hasOwn(builtins, id)) {
      const { param, args, result } = builtins[id]
      const params = args.map((s) => {
        const [name, type] = s.split(':')
        return { name, type }
      })
      view.functions.push({ name, param, params, result, at: -1 })
    }
  const snapshot = snapshots.get(ir)
  const cached = snapshot?.files
  if (cached)
    Object.defineProperty(view, 'probe', {
      value(candidate, offset) {
        const read = (path) => (path === file ? candidate : cached.get(path)?.part.source)
        try {
          build(
            read,
            ir.project.entry,
            {
              wasm: false,
              probeAt: offset,
              probeFile: file,
              resolveJS: snapshot.resolveJS,
              library: snapshot.library
            },
            new Map(cached),
            { parsed: [], reused: [], interfacesChanged: [] }
          )
        } catch (e) {
          if (e.code !== 'E_PROBE' || e.file !== file) return
          rewrite(e.locals)
          return { receiverType: translate(e.receiverType), functions: view.functions, locals: e.locals }
        }
      }
    })
  return view
}
