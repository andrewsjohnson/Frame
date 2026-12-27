// The SDK owns its TypeScript compiler. Never require a package from the
// user's project or invoke an install script to discover its signatures.
import { createRequire } from 'node:module'
import { join, dirname, resolve as absolute } from 'node:path'
import { readFileSync, statSync } from 'node:fs'
import { FrameError } from './parser.mjs'
import { isJSModule } from './project.mjs'
const require = createRequire(import.meta.url)
const standardFiles = new Map()
const identifier = (name) =>
  /^[a-zA-Z_]\w*$/.test(name) && !['constructor', 'prototype', '__proto__'].includes(name)

function problem(file, at, code, message, hint = '') {
  const error = new FrameError(code, message, at, hint)
  error.file = file
  throw error
}

function getSignature(ts, checker, symbol) {
  const target = symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol
  const decl = target.valueDeclaration
  if (!decl || checker.getTypeOnlyAliasDeclaration(symbol))
    throw Error('expected a runtime function export')
  const type = checker.getTypeOfSymbolAtLocation(target, decl)
  const signatures = type.getCallSignatures()
  if (signatures.length !== 1)
    throw Error(signatures.length ? 'overloads require a wrapper' : 'expected a function')
  const sig = signatures[0]
  if (sig.typeParameters?.length || sig.thisParameter) throw Error('generic or this-bound signature')
  // A type can hold itself, as in type Tree = Tree[]. Frame has no such type.
  const open = new Set()
  function convert(t, input) {
    if (open.has(t)) throw Error('a type that holds itself is unsupported')
    open.add(t)
    try {
      return converted(t, input)
    } finally {
      open.delete(t)
    }
  }
  function converted(t, input) {
    const nonNull = checker.getNonNullableType(t)
    if (nonNull !== t && t.flags & ts.TypeFlags.Union) {
      // Frame passes null for a missing value, so an input has to accept it.
      if (input && !t.types.some((x) => x.flags & ts.TypeFlags.Null))
        throw Error('an optional input must accept null')
      return '?<' + convert(nonNull, input) + '>'
    }
    if (t.flags & ts.TypeFlags.String) return 'String'
    if (t.flags & ts.TypeFlags.Number) return 'Int'
    if (t.flags & ts.TypeFlags.Boolean) return 'Bool'
    if (checker.isArrayType(t)) {
      if (input && t.symbol?.name !== 'ReadonlyArray') throw Error('array inputs must be readonly')
      return 'List<' + convert(checker.getTypeArguments(t)[0], input) + '>'
    }
    throw Error('unsupported type ' + checker.typeToString(t))
  }
  // Use the required prefix. Packages frequently put an options object
  // last, and calling with that argument absent preserves JS defaults.
  const params = []
  const names = new Set(sig.parameters.map((p) => p.name))
  let optional = false
  for (const [i, p] of sig.parameters.entries()) {
    const site = p.valueDeclaration
    if (!site || site.dotDotDotToken) throw Error('rest parameters require a wrapper')
    if (site.questionToken || site.initializer || p.flags & ts.SymbolFlags.Optional) {
      optional = true
      continue
    }
    if (optional) throw Error('expected optional parameters at the end')
    let name = p.name
    if (!identifier(name)) {
      // A valid TS name such as $x needs a Frame-safe fallback. Preserve
      // real names like arg0 even when they occur later in the signature.
      name = 'arg' + i
      while (names.has(name)) name += '_'
      names.add(name)
    }
    params.push({
      name,
      type: convert(checker.getTypeOfSymbolAtLocation(p, site), true)
    })
  }
  const returned = checker.getReturnTypeOfSignature(sig)
  const promised = checker.getPromisedTypeOfPromise(returned)
  const result = convert(promised ?? returned, false)
  const sf = decl.getSourceFile()
  const token = decl.name ?? decl
  const point = (at) => {
    const { line, character } = sf.getLineAndCharacterOfPosition(at)
    return { line, character }
  }
  return {
    params,
    result,
    optional,
    ...(promised && { async: true }),
    definition: { path: sf.fileName, range: { start: point(token.getStart(sf)), end: point(token.end) } }
  }
}

// Use the import conditions of the .mjs output, including package exports,
// re-exports and types-only package entries. No tsconfig or plugins are loaded.
function inspect(file, specifier, dependencies, observed) {
  const ts = require('../vendor/typescript/lib/typescript.js')
  const virtual = ts.normalizePath(file + '.mts')
  const source = 'import * as Host from ' + JSON.stringify(specifier)
  const options = {
    module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext,
    target: ts.ScriptTarget.ES2022,
    lib: ['lib.es2022.d.ts'],
    types: [],
    strict: true,
    noEmit: true,
    skipLibCheck: true
  }
  const host = ts.createCompilerHost(options, true)
  const read = host.getSourceFile.bind(host)
  const lib = dirname(ts.getDefaultLibFilePath(options))
  if (observed) {
    // Keep the failed candidates too. Adding a higher-priority declaration
    // or changing package exports can change an otherwise unchanged import.
    for (const method of ['fileExists', 'directoryExists', 'readFile']) {
      const original = host[method].bind(host)
      host[method] = (path, ...args) => {
        const value = original(path, ...args)
        if (dirname(path) !== lib) observed.set(absolute(path), { method, value })
        return value
      }
    }
  }
  host.getSourceFile = (path, ...args) => {
    if (path === virtual) return ts.createSourceFile(path, source, options.target, true)
    if (!/\.d\.[cm]?ts$/i.test(path)) return undefined
    if (dirname(path) === lib) {
      if (!standardFiles.has(path)) standardFiles.set(path, read(path, ...args))
      return standardFiles.get(path)
    }
    dependencies.add(path)
    const unit = read(path, ...args)
    if (observed) observed.set(absolute(path), { method: 'readFile', value: unit?.text })
    return unit
  }
  const program = ts.createProgram([virtual], options, host)
  const unit = program.getSourceFile(virtual)
  const checker = program.getTypeChecker()
  const symbol = checker.getSymbolAtLocation(unit.statements[0].moduleSpecifier)
  if (!symbol) return null
  const namespace = checker.getTypeAtLocation(unit.statements[0].importClause.namedBindings.name)
  const table = new Map()
  for (const entry of checker.getExportsOfModule(symbol)) {
    if (!identifier(entry.name) || entry.name === 'default') continue
    try {
      // An export type * barrel lists the original symbol, including its
      // function signature, but exposes no callable value at runtime.
      if (!checker.getPropertyOfType(namespace, entry.name))
        throw Error('expected a runtime function export')
      table.set(entry.name, getSignature(ts, checker, entry))
    } catch (e) {
      table.set(entry.name, { reason: e.message })
    }
  }
  return table
}

function unchanged(observed) {
  for (const [path, { method, value }] of observed) {
    try {
      if (method === 'readFile') {
        if (readFileSync(path, 'utf8').replace(/^\uFEFF/, '') !== value) return false
      } else {
        const stat = statSync(path, { throwIfNoEntry: false })
        if (!!(method === 'directoryExists' ? stat?.isDirectory() : stat?.isFile()) !== value)
          return false
      }
    } catch {
      return false
    }
  }
  return true
}

export function declarationResolver(root, { incremental = false } = {}) {
  const tables = new Map(),
    dependencies = new Set(),
    bindings = new Map()
  let previous = new Map()
  const watched = new Set()
  const stats = { reused: 0, inspected: 0 }
  function lookup(file, specifier) {
    if (!isJSModule(specifier)) return null
    const key = dirname(file) + '\0' + specifier
    if (!tables.has(key)) {
      let info = previous.get(key)
      if (info?.table && unchanged(info.observed)) stats.reused++
      else {
        const observed = incremental ? new Map() : undefined
        const inputs = new Set()
        const table = inspect(join(root, file), specifier, inputs, observed)
        info = { table, observed, inputs }
        stats.inspected++
      }
      for (const path of info.inputs) dependencies.add(path)
      if (incremental) for (const path of info.observed.keys()) watched.add(path)
      tables.set(key, info)
    }
    return tables.get(key).table
  }
  function resolve(file, clauses) {
    const functions = []
    const names = new Map()
    bindings.set(file, names)
    for (const { specifier, at, names: imports } of clauses) {
      const table = lookup(file, specifier)
      if (!table)
        problem(
          file,
          at,
          'E1801',
          'No TypeScript declarations found for ' + specifier,
          'Supply a matching .d.mts or .d.ts file, or use an explicit js fn declaration.'
        )
      for (const item of imports) {
        const info = table.get(item.name)
        if (!info) problem(file, item.at, 'E1802', 'No named function ' + item.name + ' in ' + specifier)
        if (info.reason)
          problem(
            file,
            item.at,
            'E1803',
            'Cannot infer ' + item.name + ' from ' + specifier + ' — ' + info.reason,
            'Use an adapter with concrete data types.'
          )
        const fn = {
          at: item.at,
          name: item.local,
          param: null,
          params: info.params.map((p) => ({ ...p, at: item.at })),
          result: info.result,
          js: { specifier, exportName: item.name, ...item.contract, ...(info.async && { async: true }) }
        }
        names.set(item.local, { ...info, ...fn.js })
        functions.push(fn)
      }
    }
    return functions
  }
  return {
    lookup,
    resolve,
    dependencies,
    bindings,
    stats,
    watched,
    reset() {
      if (incremental) previous = new Map(tables)
      watched.clear()
      tables.clear()
      dependencies.clear()
      bindings.clear()
    }
  }
}
