// Frame suites declare a single application and provide all effects themselves.
// JS suites opt in by declaring extra inputs alongside their static imports.
import {
  readFileSync,
  readdirSync,
  lstatSync,
  existsSync,
  mkdirSync,
  renameSync,
  writeFileSync
} from 'node:fs'
import { relative, sep, join } from 'node:path'
import { pathToFileURL, fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { isBuiltin } from 'node:module'
import { SourceTextModule } from 'node:vm'
import { projectDependencies } from '../src/project.mjs'
import { runTests } from '../src/testing.mjs'
import { openTestProject, projectPath, testEntry, testSummary } from './test-project.mjs'

const sdkRoot = fileURLToPath(new URL('../', import.meta.url))
const root = process.cwd(),
  folder = join(root, '.frame-cache')
const cacheFile = join(folder, 'tests-v1.json')
const digest = (data) => createHash('sha256').update(data).digest('hex')
const argv = new Set(process.argv.slice(2))
const selected = [...argv].find((arg) => !arg.startsWith('--'))
const changed = argv.has('--changed'),
  explain = argv.has('--explain')
const runner = digest(
  JSON.stringify(
    ['./affected.mjs', '../src/project.mjs', '../src/parser.mjs'].map((f) =>
      digest(readFileSync(new URL(f, import.meta.url)))
    )
  )
)
const toolchain = digest(
  JSON.stringify([
    process.versions,
    process.platform,
    process.arch,
    process.execPath,
    process.env.TZ,
    process.env.LANG
  ])
)
function list(dir) {
  return readdirSync(dir, { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name))
    .flatMap((d) => {
      const file = join(dir, d.name)
      return d.isDirectory() ? list(file) : [file]
    })
}
function inputMap(test, spec) {
  if (!spec || !Array.isArray(spec.inputs)) return { reason: 'no input declaration' }
  if (process.env.NODE_OPTIONS) return { reason: 'NODE_OPTIONS is set' }
  const files = new Map([
    ['@runner', runner],
    ['@runtime', toolchain],
    ['@declaration', digest(JSON.stringify(spec))]
  ])
  function visit(file, sdk = false) {
    // A project may use an SDK installed outside its working directory.
    // Only follow the SDK's own static imports in that namespace.
    const name = sdk ? '@sdk:' + relative(sdkRoot, file).split(sep).join('/') : projectPath(file)
    if (sdk && name.startsWith('@sdk:../')) throw Error('Module outside the SDK')
    if (files.has(name)) return
    if (!sdk) file = name
    const stat = lstatSync(file)
    if (stat.isDirectory()) {
      files.set(name, 'directory')
      for (const child of list(file)) visit(child, sdk)
      return
    }
    if (!stat.isFile()) throw Error('unsupported file ' + name)
    const bytes = readFileSync(file)
    files.set(name, digest(bytes))
    if (name.endsWith('.frame')) {
      const src = bytes.toString('utf8')
      if (name.endsWith('.test.frame')) visit(testEntry(src, name))
      else if (/\b(?:import|js)\b/.test(src)) {
        for (const dependency of projectDependencies(src, name)) {
          if (dependency.endsWith('.mjs'))
            visit(join(sdkRoot, 'vendor/typescript/lib/typescript.js'), true)
          visit(dependency)
        }
      }
      return
    }
    if (!name.endsWith('.mjs')) return
    const source = bytes.toString('utf8')
    if (/\bimport\s*(?:\(|\/)/.test(source)) throw Error('dynamic import in ' + name)
    const mod = new SourceTextModule(source)
    const refs = mod.moduleRequests?.map((r) => r.specifier) ?? mod.dependencySpecifiers
    for (const id of refs) {
      if (isBuiltin(id)) continue
      if (!/^\.{1,2}\/.+\.mjs$/.test(id)) throw Error('unsupported import ' + id)
      visit(fileURLToPath(new URL(id, pathToFileURL(file))), sdk)
    }
  }
  try {
    for (const name of ['package.json', 'package-lock.json']) if (existsSync(name)) visit(name)
    visit(test)
    if (test.endsWith('.test.frame')) {
      visit(join(sdkRoot, 'tools/test-project.mjs'), true)
      visit(join(sdkRoot, 'src/testing.mjs'), true)
    }
    for (const input of spec.inputs) visit(input)
    if (spec.cc) {
      const cc = process.env.CC || 'cc'
      const r = spawnSync(cc, ['--version'], { encoding: 'utf8', timeout: 5000 })
      if (r.status !== 0) throw Error('C compiler unavailable')
      files.set('@compiler', digest(JSON.stringify([cc, process.env.PATH, r.stdout, r.stderr])))
    }
    const inputs = Object.fromEntries(
      [...files.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    )
    return { inputs, key: digest(JSON.stringify(inputs)) }
  } catch (e) {
    return { reason: e.message.split('\n')[0] }
  }
}
function reason(prev, next) {
  if (next.reason) return next.reason
  if (!prev?.inputs) return 'no previous pass'
  if (!changed) return 'full run'
  const names = new Set([...Object.keys(prev.inputs), ...Object.keys(next.inputs)])
  const diff = [...names].filter((name) => prev.inputs[name] !== next.inputs[name])
  return diff.length ? 'changed ' + diff.join(', ') : 'fingerprint changed'
}
function runNodeTests(test) {
  const result = spawnSync(process.execPath, ['--test', '--test-reporter=tap', test], {
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024
  })
  if (result.status !== 0) {
    console.error(result.stdout || '', result.stderr || '', result.error?.message || '')
    return -1
  }
  const count = (label) => Number(result.stdout.match(new RegExp('^# ' + label + ' (\\d+)$', 'm'))?.[1])
  const passed = count('pass')
  if (
    !passed ||
    passed !== count('tests') ||
    count('fail') !== 0 ||
    count('skipped') !== 0 ||
    count('todo') !== 0
  ) {
    return 0
  }
  return passed
}

async function runFrameTests(test) {
  let project
  try {
    project = openTestProject(test)
    const { results, passed, failed } = await runTests(project.source, project.ir)
    for (const result of results) {
      const timing = testSummary(result)
      if (result.ok) console.log('  PASS  ' + result.name + timing)
      else {
        console.error('  FAIL  ' + result.name + timing)
        console.error(project.format(result.error))
      }
    }
    if (
      failed ||
      !passed ||
      passed !== results.length ||
      results.some((r) => !r.ok || !(r.assertions > 0))
    )
      return -1
    return passed
  } catch (error) {
    console.error('  FAIL  ' + test)
    console.error(project ? project.format(error) : error.message)
    return -1
  }
}

async function run() {
  if (selected && !selected.endsWith('.test.frame')) throw Error('Expected a .test.frame file')
  const tests = selected
    ? [projectPath(selected)]
    : existsSync('tests')
      ? list(projectPath('tests'))
          .filter((file) => file.endsWith('.test.mjs') || file.endsWith('.test.frame'))
          .map(projectPath)
      : []
  if (!tests.length) throw Error('No .test.frame or .test.mjs files found under tests/')
  const manifest = 'tests/inputs.json'
  const specs =
    tests.some((t) => t.endsWith('.test.mjs')) && existsSync(manifest)
      ? JSON.parse(readFileSync(projectPath(manifest), 'utf8'))
      : {}
  let prior = {}
  if (lstatSync(folder, { throwIfNoEntry: false })?.isSymbolicLink())
    throw Error('Symlink in test cache path')
  try {
    if (lstatSync(cacheFile).isFile()) prior = JSON.parse(readFileSync(cacheFile, 'utf8')) ?? {}
  } catch {}
  const next = selected ? { ...prior } : {}
  let reused = 0,
    failed = 0
  for (const test of tests) {
    delete next[test]
    const frame = test.endsWith('.test.frame')
    const spec = frame ? { inputs: [] } : specs[test.slice('tests/'.length)]
    const before = inputMap(test, spec),
      previous = prior[test]
    if (
      changed &&
      before.key &&
      previous?.key === before.key &&
      previous?.passed > 0 &&
      JSON.stringify(previous.inputs) === JSON.stringify(before.inputs)
    ) {
      next[test] = previous
      reused++
      if (explain)
        console.log(
          'REUSE',
          test,
          '· same inputs ·',
          previous.passed,
          previous.passed === 1 ? 'test' : 'tests'
        )
      continue
    }
    console.log('RUN  ', test, explain ? '· ' + reason(previous, before) : '')
    const passed = frame ? await runFrameTests(test) : runNodeTests(test)
    if (passed < 0) {
      failed++
      continue
    }
    if (!passed) {
      console.log('     Incomplete or skipped tests. Result not cached.')
      continue
    }
    if (!before.key) continue
    const after = inputMap(test, spec)
    if (before.key !== after.key) {
      console.log('     Inputs changed during this run. Result not cached.')
      continue
    }
    next[test] = { ...after, passed }
  }
  try {
    mkdirSync(folder, { recursive: true })
    const temporary = cacheFile + '.' + process.pid + '.tmp'
    writeFileSync(temporary, JSON.stringify(next, null, 2) + '\n', { flag: 'wx' })
    renameSync(temporary, cacheFile)
  } catch (e) {
    console.error('Could not save test cache:', e.message)
  }
  console.log(
    'Test files · ' + (tests.length - reused) + ' ran · ' + reused + ' reused · ' + failed + ' failed'
  )
  if (failed) process.exitCode = 1
}
try {
  await run()
} catch (e) {
  console.error(e.message)
  process.exitCode = 1
}
