#!/usr/bin/env node
import { createHash } from 'node:crypto'
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { resolve, join, basename, dirname, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'
import { spawnSync } from 'node:child_process'
import { formatFrame } from '../src/format.mjs'
import { allErrors, FrameError } from '../src/parser.mjs'
import { auditEffects, printEffects } from '../tools/effects.mjs'
import { openProject } from '../src/project-node.mjs'
import { openTestProject, testSummary } from '../tools/test-project.mjs'
import { componentCatalog, verifiedCatalog } from '../src/component-catalog.mjs'
import { emitWasm } from '../src/wasm.mjs'
import { serve } from '../src/dev.mjs'
import { clientProgram } from '../src/target.mjs'
import { emitC } from '../src/native.mjs'
import { emitJS, emitHTML, emitReact, emitReactClient, emitRSC } from '../src/web.mjs'
import { emitDeclarations } from '../src/declarations.mjs'
import { emitCSS, semanticProgram } from '../src/design.mjs'
import { guide, describeProject, version } from '../tools/guidance.mjs'
import { serveLSP } from '../tools/lsp.mjs'
import { syncTypes } from '../tools/sync-types.mjs'
import { checkProject, syncProject } from '../tools/project-types.mjs'
const help = `Frame ${version}  /  stable

  frame lsp                               run the language server over stdio
  frame fmt [--write|--check] file.frame ...   print one file or write/check a batch
  frame init directory [--vite]           create a new app, test and AGENTS.md
  frame sync [file.frame ...]             sync declarations for project imports or explicit entries
  frame check                             sync entries and type-check this project
  frame docs [--primer|topic]             read local Frame examples
  frame context [file.frame] [--focus Component | --since baseline.json] [--json]
  frame impact Component [file.frame] [--json]   trace consumers and candidate tests
  frame inspect Component [file.frame] [--json]   explain production update dependencies
  frame effects file.frame [--json] [--strict]  audit JavaScript effect claims
  frame check file.frame [--fingerprint]  hash the checked program without source offsets
  frame check file.test.frame             check test syntax, inputs and assertions
  frame test [file.test.frame] [--changed] [--explain]
                                         discover .test.frame and .test.mjs under tests/
  frame catalog file.frame|file.test.frame     print a component catalog as JSON
  frame dev file.frame [--port 4141]      watch the entry and its imports
  frame run file.frame                    run native terminal program
  frame build file.frame [--target js|html|css|react|react-client|rsc|types|native|wasm|c|ir] [-o path]

Use --direct for experimental React specialization with automatic fallback.
Use --shared-runtime with react, react-client or rsc to import the runtime from
the installed frame-language package, so several modules keep one copy of it.
HTML builds are self-contained. React modules import the host's React.
Use react-client for a React Server Components client entry.
Use --source-map with react, react-client or rsc for inline maps and runtime locations.
Use js -o folder for standalone exported functions and TypeScript declarations.
Use rsc -o folder for a server page, separate client module, types and manifest.
Use types for a .d.mts declaration alongside either React module.
Native builds and run require a C11 compiler (cc or CC).
Existing build outputs require --force.`
const [cmd, file, ...flags] = process.argv.slice(2)
let project
function formatFiles(args) {
  const paths = args.filter((a) => !a.startsWith('-'))
  const flags = args.filter((a) => a.startsWith('-'))
  const mode = flags[0]
  if (
    !paths.length ||
    paths.some((p) => !p.endsWith('.frame')) ||
    flags.length > 1 ||
    (mode ? !['--write', '--check'].includes(mode) : paths.length !== 1)
  )
    throw Error('Expected frame fmt file.frame or frame fmt --write|--check file.frame ...')
  const seen = new Set()
  const files = []
  // Preflight the entire batch, including grammar and round-trip checks.
  // An incomplete last input must never cause a partial formatting pass.
  for (const path of paths) {
    const st = lstatSync(path)
    if (!st.isFile() || (mode === '--write' && st.nlink !== 1))
      throw Error('Choose a regular Frame file without links: ' + path)
    const identity = st.dev + ':' + st.ino
    if (seen.has(identity)) continue
    seen.add(identity)
    const bytes = readFileSync(path)
    const source = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
    let formatted
    try {
      formatted = formatFrame(source, { test: path.endsWith('.test.frame') })
    } catch (error) {
      if (error instanceof FrameError)
        throw Error(
          allErrors(error)
            .map((e) => e.format(source, path))
            .join('\n\n')
        )
      throw error
    }
    if (!mode) return process.stdout.write(formatted)
    if (source !== formatted) files.push({ path, formatted, bytes, st })
  }
  if (mode === '--check') {
    for (const { path } of files) console.error('Needs formatting  ' + path)
    if (files.length) process.exitCode = 1
    return
  }
  for (const { path, formatted, bytes, st } of files) {
    // Keep the original intact if writing fails. Rename only a complete
    // sibling file and refuse to replace concurrent editor changes.
    const dir = mkdtempSync(join(dirname(path), '.frame-fmt-'))
    try {
      const staged = join(dir, 'source')
      writeFileSync(staged, formatted, { flag: 'wx' })
      chmodSync(staged, st.mode & 0o777)
      const current = lstatSync(path)
      if (
        current.dev !== st.dev ||
        current.ino !== st.ino ||
        current.nlink !== 1 ||
        current.mode !== st.mode ||
        !bytes.equals(readFileSync(path))
      )
        throw Error('File changed during formatting: ' + path)
      renameSync(staged, path)
      console.log('Formatted  ' + path)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }
}
async function main() {
  // `frame build --help` should explain itself too, not report an unknown flag.
  if (
    !cmd ||
    ['help', '-h', '--help'].includes(cmd) ||
    [file, ...flags].some((x) => x === '--help' || x === '-h')
  ) {
    console.log(help)
    return
  }
  if (cmd === '--version') {
    console.log(version)
    return
  }
  if (cmd === 'lsp') return serveLSP(version)
  if (cmd === 'fmt' || cmd === 'format') return formatFiles(process.argv.slice(3))
  if ((cmd === 'sync' || cmd === 'check') && file === undefined) {
    const { entries, removed, checked } = cmd === 'sync' ? syncProject() : checkProject()
    console.log(
      (cmd === 'sync' ? 'Synced' : 'OK') +
        '  ' +
        entries.length +
        ' Frame entr' +
        (entries.length === 1 ? 'y' : 'ies') +
        (removed.length ? ' · ' + removed.length + ' stale declaration(s) removed' : '') +
        (checked ? ' · ' + checked + ' TypeScript project(s)' : '')
    )
    return
  }
  if (cmd === 'sync') {
    for (const input of [file, ...flags]) console.log(syncTypes(input))
    return
  }
  if (cmd === 'docs' || cmd === 'init') return guide(cmd, process.argv.slice(3))
  if (['context', 'inspect', 'impact'].includes(cmd)) {
    const args = process.argv.slice(3)
    const json = args.includes('--json')
    if (json) args.splice(args.indexOf('--json'), 1)
    let focus
    let since
    if (cmd === 'context' && args.includes('--since')) {
      since = args.splice(args.indexOf('--since'), 2)[1]
      if (!since || since.startsWith('-') || args.includes('--focus'))
        throw Error('Expected --since baseline.json without --focus')
    }
    if (cmd !== 'context') focus = args.shift()
    else if (args.includes('--focus')) {
      const pair = args.splice(args.indexOf('--focus'), 2)
      if (!pair[1]) throw Error('Expected a component after --focus')
      focus = pair[1]
    }
    const path = args.shift() ?? 'App.frame'
    if (
      args.length ||
      path.startsWith('-') ||
      !path.endsWith('.frame') ||
      path.endsWith('.test.frame') ||
      (cmd !== 'context' && !focus) ||
      focus?.startsWith('-')
    )
      throw Error(
        'Expected frame context [file.frame] [--focus Component] or frame inspect|impact Component [file.frame]'
      )
    project = openProject(path)
    const ir = project.compile({ wasm: false, library: cmd === 'context' })
    console.log(describeProject(ir, project.sourceText(), path, focus, json, cmd, since))
    return
  }
  if (cmd === 'effects') {
    if (!file || file.startsWith('-') || flags.some((f) => !['--json', '--strict'].includes(f)))
      throw Error(help)
    project = openProject(file)
    const ir = project.compile({ library: true, wasm: false })
    printEffects(auditEffects(ir, basename(file)), flags)
    return
  }
  if (cmd === 'catalog') {
    if (!file?.endsWith('.frame') || flags.length)
      throw Error('Expected frame catalog file.frame or file.test.frame')
    let data
    if (file.endsWith('.test.frame')) {
      project = openTestProject(file)
      data = await verifiedCatalog(project.source, project.ir, {
        source: project.programSource,
        file: basename(project.programFile)
      })
      if (data.examples.some((row) => row.status === 'failed')) process.exitCode = 1
    } else {
      project = openProject(file)
      const ir = project.compile({ wasm: false })
      data = componentCatalog(ir, { source: project.sourceText(), file: basename(file) })
    }
    console.log(JSON.stringify(data, null, 2))
    return
  }
  if (cmd === 'test') {
    const options = process.argv.slice(3)
    const files = options.filter((arg) => !['--changed', '--explain'].includes(arg))
    if (files.length > 1 || files.some((name) => name.startsWith('-') || !name.endsWith('.test.frame')))
      throw Error('Expected frame test [file.test.frame] [--changed] [--explain]')
    const script = fileURLToPath(new URL('../tools/affected.mjs', import.meta.url))
    const r = spawnSync(
      process.execPath,
      ['--experimental-vm-modules', '--no-warnings', script, ...options],
      { stdio: 'inherit' }
    )
    if (r.error) throw r.error
    process.exitCode = r.status ?? 1
    return
  }
  if (cmd === 'dev' && file) {
    if (flags.length && (flags.length !== 2 || flags[0] !== '--port' || !/^\d+$/.test(flags[1])))
      throw Error('Expected --port NUMBER')
    const server = serve(file, Number(flags[1] ?? 4141))
    server.once('listening', () =>
      console.log('Frame live · http://127.0.0.1:' + server.address().port + ' · ' + file)
    )
    server.on('error', (err) => {
      console.error(err.message)
      process.exitCode = 1
    })
    return
  }
  if (!['check', 'build', 'run'].includes(cmd) || !file) throw Error(help)
  let target = cmd === 'run' ? 'native' : 'html',
    out,
    direct = false,
    shared = false,
    sourceMap = false,
    fingerprint = false,
    force = false
  while (flags.length) {
    const f = flags.shift()
    if (f === '--target' && cmd === 'build') target = flags.shift()
    else if (f === '--direct' && cmd === 'build') direct = true
    else if (f === '--shared-runtime' && cmd === 'build') shared = true
    else if (f === '--source-map' && cmd === 'build') sourceMap = true
    else if (f === '-o' && cmd === 'build' && flags[0]) out = flags.shift()
    else if (f === '--fingerprint' && cmd === 'check') fingerprint = true
    else if (f === '--force') force = true
    else throw Error('Unknown or incomplete flag ' + f)
  }
  if (cmd === 'check' && file.endsWith('.test.frame')) {
    project = openTestProject(file)
    const info = project.check()
    if (fingerprint) console.log(createHash('sha256').update(project.fingerprint()).digest('hex'))
    else
      console.log(
        'OK  ' +
          file +
          '  ·  ' +
          info.tests +
          (info.tests === 1 ? ' test' : ' tests') +
          testSummary(info)
      )
    return
  }
  project = openProject(file)
  if (sourceMap && !['react', 'react-client', 'rsc'].includes(target))
    throw Error('--source-map requires --target react, react-client or rsc')
  if (direct && !['react', 'react-client'].includes(target)) throw Error('--direct needs a React target')
  if (shared && !['react', 'react-client', 'rsc'].includes(target))
    throw Error('--shared-runtime requires --target react, react-client or rsc')
  // A Direct module carries almost no runtime, so there is nothing to share.
  if (shared && direct) throw Error('Use --direct or --shared-runtime, not both')
  let fallback = sourceMap ? 'source maps require the regular renderer' : null
  const maps = sourceMap
    ? { sourceMap: project.sources, entry: basename(file), sharedRuntime: shared }
    : direct
      ? {
          direct,
          onDirectFallback: (reason) => {
            fallback = reason
          }
        }
      : shared
        ? { sharedRuntime: true }
        : undefined
  const library = target === 'js' || cmd === 'check'
  const ir = project.compile({ library, wasm: target !== 'js' })
  if (cmd === 'check') {
    if (fingerprint) {
      console.log(createHash('sha256').update(semanticProgram(ir)).digest('hex'))
      return
    }
    console.log(
      'OK  ' +
        file +
        '  ·  ' +
        (ir.entry ?? 'library') +
        '  ·  ' +
        ir.components.length +
        ' component(s)'
    )
    return
  }
  function locateImports(outputDir) {
    for (const f of ir.functions) {
      if (!f.js?.specifier.startsWith('./')) continue
      const unit = ir.project?.files.find((u) => u.start <= f.at && f.at <= u.end)
      const source = resolve(dirname(file), dirname(unit?.file ?? basename(file)), f.js.specifier)
      project.paths.add(source)
      const path = relative(outputDir, source).split(sep).map(encodeURIComponent).join('/')
      f.js.specifier = path.startsWith('../') ? path : './' + path
    }
  }
  if (target === 'rsc' || target === 'js') {
    const dir = resolve(out || basename(file, '.frame') + '.' + (target === 'js' ? 'lib' : 'rsc'))
    locateImports(dir)
    const files = target === 'js' ? emitJS(ir) : emitRSC(ir, maps)
    // Preflight every destination before writing any sibling.
    for (const name of Object.keys(files)) {
      const dest = join(dir, name)
      const stat = lstatSync(dest, { throwIfNoEntry: false })
      if (stat && (!stat.isFile() || project.isInput(dest) || stat.nlink !== 1))
        throw Error('Choose a regular output different from input files and links: ' + dest)
      if (stat && !force) throw Error(dest + ' exists. Use --force to replace it.')
    }
    mkdirSync(dir, { recursive: true })
    for (const [name, content] of Object.entries(files))
      writeFileSync(join(dir, name), content, { flag: force ? 'w' : 'wx' })
    console.log('Built ' + target + '  ' + dir)
    if (shared && target === 'rsc')
      console.log('Shared runtime · imports frame-language/runtime, built with Frame ' + version)
    return
  }
  const extensions = {
    native: '',
    html: '.html',
    css: '.css',
    react: '.mjs',
    'react-client': '.mjs',
    types: '.d.mts',
    c: '.c',
    ir: '.json',
    wasm: '.wasm'
  }
  if (!Object.hasOwn(extensions, target))
    throw Error('Expected target html, css, native, react, react-client, rsc, types, wasm, c or ir')
  const path = resolve(out || basename(file, '.frame') + extensions[target])
  locateImports(dirname(path))
  if (cmd !== 'run') {
    if (project.isInput(path)) throw Error('Choose an output different from the input and its imports')
    if (!force && existsSync(path)) throw Error(path + ' exists. Use --force to replace it.')
  }
  if (target === 'native') {
    const c = emitC(ir)
    const work = mkdtempSync(join(tmpdir(), 'frame-'))
    try {
      const dest = cmd === 'run' ? join(work, 'app') : path
      const source = join(work, 'app.c')
      writeFileSync(source, c)
      const r = spawnSync(process.env.CC || 'cc', ['-std=c11', '-O2', source, '-o', dest], {
        stdio: 'inherit'
      })
      if (r.error) throw r.error
      if (r.status !== 0) throw Error('Native compilation failed')
      if (cmd === 'run') {
        const child = spawnSync(dest, [], { stdio: 'inherit' })
        if (child.error) throw child.error
        process.exitCode = child.status ?? 1
        return
      }
    } finally {
      rmSync(work, { recursive: true, force: true })
    }
  } else {
    const emit = {
      html: emitHTML,
      css: (p) => emitCSS(clientProgram(p)),
      react: emitReact,
      'react-client': emitReactClient,
      types: emitDeclarations,
      c: emitC,
      wasm: emitWasm,
      ir: (p) => JSON.stringify(p, null, 2) + '\n'
    }[target]
    writeFileSync(path, emit(ir, maps), { flag: force ? 'w' : 'wx' })
  }
  console.log('Built ' + target + '  ' + path)
  if (shared) console.log('Shared runtime · imports frame-language/runtime, built with Frame ' + version)
  if (direct)
    console.log(fallback ? 'Direct fallback · ' + fallback : 'Direct · specialized React output')
}
try {
  await main()
} catch (e) {
  console.error(project ? project.format(e) : e.message)
  process.exitCode = 1
}
