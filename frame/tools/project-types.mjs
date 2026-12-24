// Discovery runs in the CLI and in trusted editors. Use the SDK's TypeScript
// reader, never execute a project's Vite config or load TypeScript plugins.
import { lstatSync, readdirSync, readFileSync, realpathSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { spawnSync } from 'node:child_process'
import { openProject } from '../src/project-node.mjs'
import { syncTypes, removeTypes } from './sync-types.mjs'

const require = createRequire(import.meta.url)
const ignored = new Set(['node_modules', 'bower_components', 'dist', 'out', 'build', 'coverage'])
const script = /\.[cm]?[jt]sx?$/i
const sidecar = '.d.frame.ts'
const sourceOf = (path) => path.slice(0, -sidecar.length) + '.frame'
const exists = (path) => lstatSync(path, { throwIfNoEntry: false })

// Neither an editor-provided path nor an import can opt another package in
// to generation or cleanup. In particular, never follow a symlink to a tree.
function inventory(root) {
  const files = new Set(),
    folders = new Map()
  function visit(dir) {
    const names = readdirSync(dir, { withFileTypes: true })
    if (dir !== root && names.some((item) => item.name === 'package.json')) return
    const row = { files: [], directories: [] }
    folders.set(dir, row)
    for (const item of names) {
      const name = item.name
      const child = join(dir, name)
      if (item.isFile()) {
        files.add(child)
        row.files.push(name)
      } else if (item.isDirectory() && !name.startsWith('.') && !ignored.has(name.toLowerCase())) {
        visit(child)
        if (folders.has(child)) row.directories.push(name)
      }
    }
  }
  visit(root)
  return { files, folders }
}

function configs(ts, root, { files, folders }) {
  const list = new Map()
  function fail(issue) {
    throw Error(
      ts
        .formatDiagnostics([issue], {
          getCanonicalFileName: (x) => x,
          getCurrentDirectory: () => root,
          getNewLine: () => '\n'
        })
        .trim()
    )
  }
  const host = {
    ...ts.sys,
    onUnRecoverableConfigFileDiagnostic: fail,
    readDirectory(path, extensions, excludes, includes, depth) {
      return ts.matchFiles(
        path,
        extensions,
        excludes,
        includes,
        ts.sys.useCaseSensitiveFileNames,
        root,
        depth,
        (dir) => folders.get(resolve(dir)) ?? { files: [], directories: [] },
        (p) => p
      )
    }
  }
  function visit(path) {
    if (!files.has(path) || list.has(path)) return
    const config = ts.getParsedCommandLineOfConfigFile(path, { allowJs: true }, host)
    for (const issue of config.errors) if (issue.code !== 18003) fail(issue)
    list.set(path, { path, config })
    for (const ref of config.projectReferences ?? []) visit(resolve(ts.resolveProjectReferencePath(ref)))
  }
  const path = ['tsconfig.json', 'jsconfig.json']
    .map((name) => join(root, name))
    .find((name) => files.has(name))
  if (path) visit(path)
  else
    list.set(null, {
      path: null,
      config: { fileNames: [...files].filter((f) => script.test(f)), options: {} }
    })
  return [...list.values()]
}

// A scan for import-like text alone would also match JSX text and regular
// expressions. Only visit actual static, type, CommonJS and dynamic imports.
function moduleSpecifiers(ts, file) {
  const text = readFileSync(file, 'utf8')
  const modules = []
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest)
  function visit(node) {
    let value
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) value = node.moduleSpecifier
    else if (ts.isImportTypeNode(node)) value = node.argument.literal
    else if (ts.isExternalModuleReference(node)) value = node.expression
    else if (
      ts.isCallExpression(node) &&
      (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(node.expression) && node.expression.text === 'require'))
    )
      value = node.arguments[0]
    if (value && ts.isStringLiteralLike(value))
      modules.push({ specifier: value.text, pos: value.getStart(source), end: value.end })
    ts.forEachChild(node, visit)
  }
  visit(source)
  return { modules, broken: source.parseDiagnostics.length > 0 }
}

export function discoverEntries(directory = process.cwd()) {
  const root = realpathSync(directory)
  const ts = require('../vendor/typescript/lib/typescript.js')
  const tree = inventory(root)
  const { files, folders } = tree
  const projects = configs(ts, root, tree)
  let broken = false
  const imports = [],
    entries = new Set()
  // Resolve paths, rootDirs and relative imports exactly as TS would *after*
  // generation. A stale declaration cannot make a deleted component resolve.
  const host = {
    fileExists(file) {
      const path = resolve(file)
      return files.has(path.endsWith(sidecar) ? sourceOf(path) : path)
    },
    readFile(file) {
      if (files.has(resolve(file))) return ts.sys.readFile(file)
    },
    directoryExists: (dir) => folders.has(resolve(dir)),
    getCurrentDirectory: () => root
  }
  for (const { config } of projects) {
    const pending = new Set(config.fileNames.map((f) => resolve(f)))
    for (const file of pending) {
      if (!files.has(file) || !script.test(file) || file.endsWith(sidecar)) continue
      const source = moduleSpecifiers(ts, file)
      if (source.broken) broken = true
      for (const { specifier, pos, end } of source.modules) {
        const direct = specifier.startsWith('./') || specifier.startsWith('../')
        if (!direct && !specifier.endsWith('.frame') && !config.options.paths && !config.options.baseUrl)
          continue
        const { resolvedModule } = ts.resolveModuleName(specifier, file, config.options, host)
        const target = resolvedModule && resolve(resolvedModule.resolvedFileName)
        if (target && !target.endsWith(sidecar)) {
          // Follow local barrel modules, including imports outside "include".
          if (script.test(target)) pending.add(target)
          continue
        }
        if (!target && !specifier.endsWith('.frame')) continue
        const entry = target ? sourceOf(target) : direct ? resolve(dirname(file), specifier) : undefined
        if (!entry) continue
        if (!files.has(entry)) {
          const local = relative(root, entry)
          if (isAbsolute(local) || local.split(sep)[0] === '..' || exists(entry)) continue
        }
        entries.add(entry)
        imports.push({ file, specifier, entry, pos, end })
      }
    }
  }
  const sidecars = [...files].filter((file) => file.endsWith(sidecar))
  return { root, entries: [...entries].sort(), imports, sidecars, projects, broken }
}

export function syncProject(directory = process.cwd()) {
  const { root, entries, sidecars, projects, broken } = discoverEntries(directory)
  const selected = new Set(entries)
  const removed = [],
    errors = []
  for (const entry of entries) {
    try {
      syncTypes(entry, root)
    } catch (error) {
      errors.push(error.message)
    }
  }
  for (const path of sidecars) {
    const source = sourceOf(path)
    const orphan = !exists(source)
    if (!orphan && (selected.has(source) || errors.length || broken)) continue
    if (removeTypes(path, source, root, orphan)) removed.push(path)
  }
  if (errors.length) throw Error(errors.join('\n'))
  return { entries, removed, root, projects }
}

export function checkProject(directory = process.cwd()) {
  const { entries, removed, root, projects } = syncProject(directory)
  const targets = projects.filter(
    ({ path, config }) => path && (config.fileNames.length || !config.projectReferences?.length)
  )
  if (!entries.length && !targets.length) {
    // Plain Frame starters do not need a TypeScript installation.
    const file = join(root, 'App.frame')
    if (!exists(file)) throw Error('No Frame imports, App.frame or TypeScript project found.')
    const project = openProject(file)
    try {
      project.compile({ library: true, wasm: false })
    } catch (error) {
      throw Error(project.format(error, 'App.frame'), { cause: error })
    }
    entries.push(file)
  }
  if (targets.length) {
    // Only an explicit project check runs the host's installed compiler.
    let tsc
    try {
      tsc = createRequire(join(root, 'package.json')).resolve('typescript/bin/tsc')
    } catch {
      throw Error(
        'Install TypeScript in this project to run frame check, or run frame sync for declarations only.'
      )
    }
    for (const { path } of targets) {
      const result = spawnSync(
        process.execPath,
        [tsc, '--project', path, '--noEmit', '--pretty', 'false'],
        { cwd: root, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }
      )
      if (result.error) throw result.error
      if (result.status !== 0)
        throw Error((result.stdout + result.stderr).trim() || 'TypeScript check failed for ' + path)
    }
  }
  return { entries, removed, checked: targets.length }
}
