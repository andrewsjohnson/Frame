// Run compiler and project searches away from the extension host. Inputs and
// output spans are UTF-16, just like the Frame parser, TypeScript and VS Code.
import { parentPort } from 'node:worker_threads'
import { createRequire } from 'node:module'
import { dirname, basename, resolve, relative, join, sep, isAbsolute } from 'node:path'
import { existsSync, lstatSync, readdirSync } from 'node:fs'
import { parse, scan } from '../../frame/src/parser.mjs'
import { parseModuleHeader } from '../../frame/src/project.mjs'
import { openProject } from '../../frame/src/project-node.mjs'
import { parseTests } from '../../frame/src/test-syntax.mjs'

const ts = createRequire(import.meta.url)('../vendor/typescript/lib/typescript.js')
const hidden = new Set(['node_modules', 'dist', 'build', 'out', 'coverage', 'vendor'])
const special = new Set([
  'key',
  'ref',
  'className',
  'style',
  'components',
  'partProps',
  'frameMode',
  'frameTheme',
  'children'
])
const isSource = (path) =>
  /\.(?:frame|[cm]?[jt]sx?)$/i.test(path) && !/\.d\.(?:frame\.)?[cm]?ts$/.test(path)

function walk(node, visit, parent) {
  if (!node || typeof node !== 'object' || visit(node, parent) === false) return
  for (const value of Object.values(node)) walk(value, visit, node)
}

function inputReferences(component, report) {
  const params = new Set(component.params.map((p) => p.name))
  // Lambda parameters can shadow component inputs. Other local declarations
  // are checked for collisions by Frame.
  function visit(node, outer, scope) {
    if (!node || typeof node !== 'object') return
    if (node.k === 'lambda') {
      const nested = new Set(scope)
      for (const param of node.params) nested.delete(param.name)
      visit(node.body, node, nested)
      return
    }
    let name
    if (node.k === 'ref') name = node.path[0]
    else if (node.k === 'call' && !node.receiver) name = node.name.split('.')[0]
    else if (node.k === 'slot' && !node.children) name = node.name
    if (name && scope.has(name)) report(name, node.at, outer?.shorthand ? outer.end : undefined)
    for (const value of Object.values(node)) visit(value, node, scope)
  }
  for (const list of [component.fields, component.actions, component.views, component.owns])
    visit(list, null, params)
}

function frameInfo(file, source) {
  if (file.endsWith('.test.frame')) return { suite: parseTests(source) }
  const { body, imports } = parseModuleHeader(source, basename(file), { syntaxOnly: true })
  const ast = parse(body, { module: true })
  const component = ast.components.find((c) => c.name === ast.entry)
  if (!component || component.placement === 'server') return { ast, imports }
  const nameAt = scan(body).find((t) => t.at > component.at && t.v === component.name).at
  const lines = source.slice(0, component.at).split(/\r?\n/)
  lines.pop()
  const comments = []
  while (/^\s*\/\/\//.test(lines.at(-1) ?? ''))
    comments.unshift(lines.pop().replace(/^\s*\/\/\/\s?/, ''))
  return { file, ast, imports, component, nameAt, docs: comments.join('\n') }
}

function tsProgram(file, text) {
  const options = { noLib: true, noResolve: true, allowJs: true, jsx: ts.JsxEmit.ReactJSX }
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
  const host = {
    ...ts.createCompilerHost(options),
    getSourceFile: (f) => (f === file ? source : undefined)
  }
  const checker = ts.createProgram([file], options, host).getTypeChecker()
  return { source, checker }
}

function coordinates(text) {
  const starts = [0]
  for (let i = 0; i < text.length; i++) if (text[i] === '\n') starts.push(i + 1)
  return (offset) => ts.computeLineAndCharacterOfPosition(starts, offset)
}

function workspace(root, buffers) {
  const files = new Map()
  const valid = (path) => {
    const rel = relative(root, path)
    if (isAbsolute(rel) || !rel || !isSource(path)) return false
    let prefix = root
    for (const part of rel.split(sep)) {
      if (part.startsWith('.') || hidden.has(part)) return false
      prefix = join(prefix, part)
      if (lstatSync(prefix, { throwIfNoEntry: false })?.isSymbolicLink()) return false
      if (prefix !== path && existsSync(join(prefix, 'package.json'))) return false
    }
    return true
  }
  function read(file) {
    if (files.has(file)) return files.get(file)
    if (!valid(file)) return
    const text = buffers.get(file) ?? ts.sys.readFile(file)
    if (text === undefined) return
    const doc = { file, text, position: coordinates(text) }
    files.set(file, doc)
    if (file.endsWith('.frame')) {
      try {
        Object.assign(doc, frameInfo(file, text))
      } catch {
        doc.invalid = true
      }
    }
    return doc
  }
  function list(onlyFrame = false) {
    const all = new Set(buffers.keys())
    function search(dir) {
      if (dir !== root && existsSync(join(dir, 'package.json'))) return
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (entry.name.startsWith('.') || hidden.has(entry.name)) continue
        const file = join(dir, entry.name)
        if (entry.isDirectory()) search(file)
        else if (entry.isFile() && isSource(file)) all.add(file)
      }
    }
    search(root)
    return Array.from(all).filter((f) => !onlyFrame || f.endsWith('.frame'))
  }
  const configs = new Map()
  function imported(file, specifier) {
    if (!specifier.endsWith('.frame')) return
    if (specifier.startsWith('.')) return read(resolve(dirname(file), specifier))
    const config = ['tsconfig.json', 'jsconfig.json']
      .map((name) =>
        ts.findConfigFile(
          dirname(file),
          (f) => !relative(root, f).startsWith('..') && ts.sys.fileExists(f),
          name
        )
      )
      .find(Boolean)
    if (!config) return
    if (!configs.has(config)) {
      const { config: json } = ts.readConfigFile(config, ts.sys.readFile)
      const parsed = ts.parseJsonConfigFileContent(
        json ?? {},
        { ...ts.sys, readDirectory: () => [] },
        dirname(config)
      )
      configs.set(config, parsed.options)
    }
    const fromDts = (s) => s.replace(/\.d\.frame\.ts$/, '.frame')
    const { resolvedModule } = ts.resolveModuleName(specifier, file, configs.get(config), {
      ...ts.sys,
      fileExists: (path) => ts.sys.fileExists(fromDts(path))
    })
    if (resolvedModule) return read(fromDts(resolvedModule.resolvedFileName))
  }
  return { read, list, imported }
}

// Index only symbol-bound default imports. JSX with a shadowing local name
// belongs to the local declaration, even if its props have identical names.
function scriptUses(ws, doc, add, unsafe) {
  if (!doc.text.includes('.frame')) return
  const { source, checker } = tsProgram(doc.file, doc.text)
  const aliases = new Map()
  for (const item of source.statements) {
    if (!ts.isImportDeclaration(item) && !ts.isExportDeclaration(item)) continue
    const spec = item.moduleSpecifier
    if (!spec || !ts.isStringLiteral(spec)) continue
    const target = ws.imported(doc.file, spec.text)
    if (!target?.component) continue
    const clause = item.importClause
    if (!clause?.name || clause.isTypeOnly || clause.namedBindings || source.parseDiagnostics.length)
      unsafe(target, 'Check indirect imports, type imports or incomplete source')
    if (!clause?.name || clause.isTypeOnly) continue
    aliases.set(clause, target)
    add(target, null, clause.name.getStart(), clause.name.end)
    add(target, null, spec.getStart() + 1, spec.end - 1, { path: true })
  }
  function visit(node) {
    if (ts.isImportTypeNode(node) || ts.isExternalModuleReference(node)) {
      const spec = ts.isImportTypeNode(node) ? node.argument.literal : node.expression
      if (spec && ts.isStringLiteralLike(spec)) {
        const target = ws.imported(doc.file, spec.text)
        if (target) unsafe(target, 'Check indirect imports')
      }
    }
    if (
      ts.isCallExpression(node) &&
      node.arguments.length &&
      (node.expression.kind === ts.SyntaxKind.ImportKeyword || node.expression.text === 'require') &&
      ts.isStringLiteral(node.arguments[0])
    ) {
      const target = ws.imported(doc.file, node.arguments[0].text)
      if (target) unsafe(target, 'Check dynamic imports')
    }
    if (ts.isExportSpecifier(node)) {
      const symbol = checker.getExportSpecifierLocalTargetSymbol(node)
      const target = aliases.get(symbol?.declarations?.[0])
      if (target) unsafe(target, 'Check re-exported components')
    }
    if (ts.isIdentifier(node)) {
      const parent = node.parent
      if (ts.isImportClause(parent)) return
      const symbol = ts.isShorthandPropertyAssignment(parent)
        ? checker.getShorthandAssignmentValueSymbol(parent)
        : checker.getSymbolAtLocation(node)
      const target = aliases.get(symbol?.declarations?.[0])
      if (target) {
        add(target, null, node.getStart(), node.end)
        if (parent.tagName !== node) unsafe(target, 'Check uses of the component outside JSX')
        else if (parent.attributes) {
          for (const attr of parent.attributes.properties) {
            if (ts.isJsxSpreadAttribute(attr)) unsafe(target, 'Check spread props')
            else if (ts.isIdentifier(attr.name)) {
              const name = attr.name.text
              add(target, name, attr.name.getStart(), attr.name.end)
            }
          }
        }
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
}

function frameUses(ws, doc, add) {
  const argument = (target, arg) => {
    if (arg.name)
      add(target, arg.name, arg.at, arg.at + arg.name.length, { shortLabel: arg.shorthand && arg.end })
  }
  if (doc.suite) {
    const target = ws.imported(doc.file, doc.suite.entry)
    for (const test of doc.suite.cases) {
      const mount = test.steps[0]
      if (target?.component?.name !== mount.name) continue
      add(target, null, mount.site.at, mount.site.at + mount.name.length)
      for (const arg of mount.args) argument(target, arg)
    }
    return
  }
  if (!doc.ast) return
  const local = new Map()
  if (doc.component) {
    const { component: c, nameAt } = doc
    local.set(c.name, doc)
    add(doc, null, nameAt, nameAt + c.name.length, { definition: true })
    for (const p of c.params) add(doc, p.name, p.at, p.at + p.name.length, { definition: true })
    inputReferences(c, (name, at, shortValue) => add(doc, name, at, at + name.length, { shortValue }))
  }
  for (const dep of doc.imports) {
    const target = ws.imported(doc.file, dep.file.endsWith('.frame') ? dep.file : dep.file + '.frame')
    if (!target?.component) continue
    for (const imported of dep.names)
      if (imported.name === target.component.name) {
        local.set(imported.local, target)
        add(target, null, imported.at, imported.at + imported.name.length)
      }
  }
  walk(doc.ast.components, (node) => {
    if (node.k !== 'widget' || node.bare) return
    const target = local.get(node.name)
    if (!target) return
    add(target, null, node.at, node.at + node.name.length)
    for (const arg of node.args) argument(target, arg)
  })
}

function signature(target) {
  const c = target.component
  return (
    'component ' +
    c.name +
    '(' +
    c.params.map((p) => p.name + ': ' + p.type + (p.init ? ' = …' : '')).join(', ') +
    ')'
  )
}

function complete(ws, doc, offset) {
  const prefix = doc.text.slice(0, offset).match(/<([A-Z]\w*)?$/)
  if (!prefix || !/\.[jt]sx$/.test(doc.file)) return []
  // A bare '<' at the trigger point has no JSX parent until a name exists.
  const text = prefix[1]
    ? doc.text
    : doc.text.slice(0, offset) + 'FramePlaceholder/>' + doc.text.slice(offset)
  const { source, checker } = tsProgram(doc.file, text)
  const at = ts.getTokenAtPosition(source, prefix.index)
  if (
    at.kind !== ts.SyntaxKind.LessThanToken ||
    !(ts.isJsxOpeningElement(at.parent) || ts.isJsxSelfClosingElement(at.parent))
  )
    return []
  const taken = new Set(
    checker
      .getSymbolsInScope(at, ts.SymbolFlags.Value | ts.SymbolFlags.Alias)
      .map((symbol) => symbol.name)
  )
  const imports = new Set()
  let after = 0
  for (const item of source.statements) {
    if (ts.isImportDeclaration(item)) {
      const target = ws.imported(doc.file, item.moduleSpecifier?.text ?? '')
      if (target && item.importClause?.name) imports.add(target.file)
    } else if (!ts.isExpressionStatement(item) || !ts.isStringLiteral(item.expression)) break
    after = item.end
  }
  if (!after && doc.text.startsWith('#!')) after = doc.text.indexOf('\n') + 1
  const eol = doc.text.includes('\r\n') ? '\r\n' : '\n'
  const results = []
  for (const file of ws.list(true)) {
    const target = ws.read(file)
    const name = target?.component?.name
    if (
      !name ||
      !/^[A-Z]/.test(name) ||
      taken.has(name) ||
      imports.has(file) ||
      !name.startsWith(prefix[1] ?? '')
    )
      continue
    let path = relative(dirname(doc.file), file).split(sep).join('/')
    if (!path.startsWith('.')) path = './' + path
    const statement = 'import ' + name + ' from ' + JSON.stringify(path)
    results.push({
      name,
      path,
      signature: signature(target),
      docs: target.docs,
      at: doc.position(after),
      insert: after ? eol + statement + eol : statement + eol
    })
  }
  return results
}

function inspect(ws, doc) {
  const uses = [],
    issues = []
  const add = (target, prop, from, to, flags = {}) =>
    uses.push({ target, prop, doc, from, to, ...flags })
  const unsafe = (target, message) => issues.push({ target, message })
  if (doc.file.endsWith('.frame')) frameUses(ws, doc, add)
  else scriptUses(ws, doc, add, unsafe)
  return { uses, issues }
}

function location({ doc, from, to }) {
  return { file: doc.file, start: doc.position(from), end: doc.position(to) }
}

function rename(uses, issues, target, param, newName, buffers) {
  if (!/^[a-zA-Z_][a-zA-Z_0-9]*$/.test(newName) || special.has(newName))
    throw Error('Choose an ordinary Frame input name distinct from React host props.')
  if (param.name === newName) return []
  if (uses.some((u) => u.prop === newName)) throw Error('This component already uses ' + newName + '.')
  if (issues.length) throw Error(issues[0] + '. Automatic rename would be incomplete.')
  // A lambda may introduce a binding even when no other declaration does.
  walk(target.component, (node) => {
    if (node.k === 'lambda' && node.params.some((p) => p.name === newName))
      throw Error('The new name would conflict with a callback parameter.')
  })
  const pending = new Map()
  for (const use of uses) {
    if (use.prop !== param.name) continue
    const { doc, from, to } = use
    if (doc.text.slice(from, to) !== param.name) throw Error('The source changed. Try again.')
    let insert = newName,
      end = to
    if (use.shortValue || use.shortLabel) {
      // Preserve the other side of Frame's shorthand when just one symbol changes.
      end = use.shortValue || use.shortLabel
      if (!/^\s*:$/.test(doc.text.slice(to, end))) throw Error('Expand the shorthand before renaming.')
      insert = use.shortValue ? param.name + ': ' + newName : newName + ': ' + param.name
    }
    if (!pending.has(doc)) pending.set(doc, [])
    pending.get(doc).push({ doc, from, to: end, insert })
  }
  const edits = []
  const updated = new Map(buffers)
  for (const [doc, changes] of pending) {
    let text = doc.text,
      prior = text.length
    for (const change of changes.sort((a, b) => b.from - a.from)) {
      if (change.to > prior) throw Error('This input also supplies a shorthand label. Expand it first.')
      prior = change.from
      text = text.slice(0, change.from) + change.insert + text.slice(change.to)
      edits.push({
        ...location(change),
        insert: change.insert,
        expected: doc.text.slice(change.from, change.to)
      })
    }
    updated.set(doc.file, text)
  }
  for (const doc of pending.keys()) {
    if (doc.suite) parseTests(updated.get(doc.file))
    else if (doc.ast) {
      const project = openProject(doc.file, undefined, { buffers: updated })
      try {
        project.compile({ wasm: false, library: true })
      } catch (error) {
        throw Error(project.format(error))
      }
    }
  }
  return edits
}

export function query({ root, path, offset, op, newName, includeDeclaration = true, changes = [] }) {
  const buffers = new Map(changes)
  // Match the CLI's nested package boundaries for multi-package folders.
  const local = relative(root, path)
  if (isAbsolute(local)) return null
  let dir = root
  for (const part of local.split(sep).slice(0, -1)) {
    if (part.startsWith('.') || hidden.has(part)) return null
    dir = join(dir, part)
    if (lstatSync(dir, { throwIfNoEntry: false })?.isSymbolicLink()) return null
    if (existsSync(join(dir, 'package.json'))) root = dir
  }
  const ws = workspace(root, buffers)
  const doc = ws.read(path)
  if (!doc) return null
  if (op === 'completion') return complete(ws, doc, offset)
  const index = inspect(ws, doc)
  const chosen = index.uses.find((u) => u.from <= offset && offset <= u.to)
  if (!chosen) return null
  const { target, prop } = chosen
  const c = target.component
  const param = prop && c.params.find((p) => p.name === prop)
  if (prop && !param) return null
  const pos = param ? param.at : target.nameAt
  if (op === 'definition') return location({ doc: target, from: pos, to: pos + (prop || c.name).length })
  if (op === 'hover')
    return {
      range: location(chosen),
      signature: signature(target),
      docs: target.docs,
      detail: param ? c.name + '.' + prop + ': ' + param.type : undefined
    }
  if (op === 'rename' || op === 'prepare') {
    if (!param || special.has(param.name) || /^View\??$/.test(param.type)) return null
    if (op === 'prepare') return { range: location(chosen), name: prop }
  }
  const uses = [],
    issues = []
  for (const file of ws.list()) {
    const candidate = ws.read(file)
    if (!candidate) continue
    if (file !== target.file && !candidate.text.includes('.frame') && !file.endsWith('.frame')) continue
    if (candidate.invalid && candidate.text.includes(basename(target.file, '.frame')))
      issues.push('Check ' + file)
    const info = candidate === doc ? index : inspect(ws, candidate)
    for (const u of info.uses) if (u.target === target) uses.push(u)
    for (const issue of info.issues) if (issue.target === target) issues.push(issue.message)
  }
  if (op === 'references')
    return uses
      .filter((u) => u.prop === prop && !u.path && (includeDeclaration || !u.definition))
      .map(location)
  if (op === 'rename') return rename(uses, issues, target, param, newName, buffers)
  return null
}

parentPort?.on('message', ({ id, request }) => {
  try {
    parentPort.postMessage({ id, result: query(request) })
  } catch (error) {
    parentPort.postMessage({ id, error: error.message })
  }
})
