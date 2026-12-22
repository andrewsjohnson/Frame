// The CLI resolves each suite inside the caller's project. The imported
// application then follows the same module rules as a normal Frame build.
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { lstatSync, readFileSync } from 'node:fs'
import { openProject } from '../src/project-node.mjs'
import { FrameError } from '../src/parser.mjs'
import { checkTests, parseTests } from '../src/test-syntax.mjs'
import { semanticProgram } from '../src/design.mjs'

export function testSummary({ assertions, elapsed }) {
  return (
    ' · ' +
    assertions +
    (assertions === 1 ? ' assertion' : ' assertions') +
    ' · ' +
    elapsed +
    'ms virtual'
  )
}

export function projectPath(input) {
  const path = relative(process.cwd(), resolve(input))
  const parts = path.split(sep)
  if (!path || isAbsolute(path) || parts[0] === '..' || parts[0] === '.frame-cache')
    throw Error('Input outside the project')
  let file = ''
  for (const part of parts) {
    file = join(file, part)
    const stat = lstatSync(file, { throwIfNoEntry: false })
    if (!stat) break
    if (stat.isSymbolicLink()) throw Error('Symlink in test input: ' + file)
  }
  return parts.join('/')
}

export function testEntry(source, file) {
  const { entry, at } = parseTests(source)
  try {
    const name = projectPath(resolve(dirname(file), entry))
    if (name.toLowerCase().split('/').includes('node_modules'))
      throw Error('Cannot import a test target from node_modules')
    if (!lstatSync(name, { throwIfNoEntry: false })?.isFile())
      throw Error('Missing Frame test target: ' + name)
    return name
  } catch (error) {
    throw new FrameError('E1390', error.message, at)
  }
}

export function openTestProject(path) {
  const file = projectPath(path)
  if (!lstatSync(file, { throwIfNoEntry: false })?.isFile())
    throw Error('Missing Frame test file: ' + file)
  const source = readFileSync(file, 'utf8')
  function format(error) {
    const issue = error instanceof FrameError ? error : new FrameError('E1391', error.message)
    return issue.format(source, file)
  }
  let entry
  try {
    entry = testEntry(source, file)
  } catch (error) {
    throw Error(format(error))
  }
  const app = openProject(entry)
  let ir
  try {
    ir = app.compile({ wasm: false })
  } catch (error) {
    throw Error(app.format(error))
  }
  let suite
  function checked() {
    return (suite ??= checkTests(source, ir))
  }
  return {
    format,
    programFile: entry,
    get programSource() {
      return app.sourceText()
    },
    check() {
      const { cases } = checked()
      let assertions = 0,
        elapsed = 0
      for (const c of cases)
        for (const step of c.steps) {
          if (step.k === 'expect') assertions++
          elapsed += step.ms ?? 0
        }
      return { tests: cases.length, assertions, elapsed }
    },
    fingerprint() {
      // Remove instruction locations only. A literal record can legitimately
      // have a field called "at". The test runner hashes exact bytes separately.
      const { entry, cases } = checked()
      const tests = cases.map(({ name, steps }) => [name, steps.map(({ at, ...step }) => step)])
      return JSON.stringify([semanticProgram(ir), entry, tests])
    },
    ir,
    source
  }
}
