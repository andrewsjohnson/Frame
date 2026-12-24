import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { compile, compileProject, diagnostics } from '../src/index.mjs'
import { allErrors, maxErrors } from '../src/parser.mjs'
import { languageServer } from '../tools/lsp.mjs'

const cli = fileURLToPath(new URL('../bin/frame.mjs', import.meta.url))
// Each marked name is one problem. The caret is its exact start.
function marked(text) {
  const at = []
  let source = ''
  for (const c of text) c === '^' ? at.push(source.length) : (source += c)
  return { source, at }
}
const failures = (run) => {
  try {
    run()
  } catch (e) {
    return allErrors(e)
  }
  return []
}
const lines = (text) =>
  [...text.matchAll(/^\S*?\.frame:(\d+):(\d+)  (E\d+)/gm)].map((m) => [+m[1], +m[2], m[3]])

const mixed = marked(`fn twice(n: Int) -> Int = n * ^one
fn label(n: Int) -> String = ^n

component A(start: Int = ^"x") {
    state count = ^two
    state name: Int = ^"x"
    let shown = count + 1
    let next = shown + 1
    let other = ^three
    action go() {
        edit {
            ^nope = 1
        }
    }
    action add() {
        edit {
            count = count + 1
        }
    }
    view {
        Text("{shown} {next}")
        Text(^four)
        if name == 1 {
            Text(^five)
        }
        Button("Add", onPress: add)
    }
}
`)
mixed.source = mixed.source.replace('(start: Int = "x")', '(start: Int = 1)  ')
mixed.at.splice(2, 1)

test('one compile reports every independent problem and nothing that follows from it', () => {
  const errors = failures(() => compile(mixed.source))
  assert.deepEqual(
    errors.map((e) => e.at).sort((a, b) => a - b),
    mixed.at
  )
  assert.ok(errors.every((e) => /^E\d{4}$/.test(e.code)))
  assert.equal(errors[0].message, 'Unknown name one')
})

test('the CLI, playground and language server agree on count and range', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'frame-errors-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'App.frame')
  writeFileSync(file, mixed.source)
  const expected = mixed.at.map((at) => {
    const before = mixed.source.slice(0, at).split('\n')
    return [before.length, before.at(-1).length + 1]
  })
  const run = spawnSync(process.execPath, [cli, 'check', file], { encoding: 'utf8' })
  assert.equal(run.status, 1)
  assert.deepEqual(
    lines(run.stderr).map((x) => x.slice(0, 2)),
    expected
  )
  assert.match(run.stderr, /\n\n8 errors\n$/)
  const issues = diagnostics(mixed.source)
  assert.deepEqual(
    issues.map((x) => [x.line, x.column]),
    expected
  )
  // Each range covers the token that has to change.
  assert.deepEqual(
    issues.map((x) => mixed.source.slice(x.at, x.end)),
    ['one', 'n', 'two', '"x"', 'three', 'nope', 'four', 'five']
  )
  const sent = []
  const server = languageServer(
    (m) => sent.push(m),
    () => {},
    'test'
  )
  const handle = server.handle ?? server
  handle({ id: 1, method: 'initialize', params: { capabilities: {} } })
  handle({
    method: 'textDocument/didOpen',
    params: { textDocument: { uri: pathToFileURL(file).href, version: 1, text: mixed.source } }
  })
  const { diagnostics: published } = sent.findLast(
    (m) => m.method === 'textDocument/publishDiagnostics'
  ).params
  assert.deepEqual(
    published
      .map((d) => [d.range.start.line + 1, d.range.start.character + 1])
      .sort((a, b) => a[0] - b[0]),
    expected
  )
})

test('syntax errors in separate declarations are reported together', () => {
  const { source, at } = marked(`fn a(n: Int) -> Int = n ^+

component A() {
    state x = ^= 2
    view { Text("a") }
}

record P { a: Int }

component B() {
    view { Text("b" ^}
}

component C() {
    view { Text("c") }
}
`)
  assert.deepEqual(
    failures(() => compile(source)).map((e) => e.at),
    at
  )
})

test('a missing brace is one problem at the declaration after it', () => {
  const source =
    'component A() {\n    view {\n        Text("a")\n    }\n\ncomponent B() {\n    view {\n        Text("b")\n    }\n}\n'
  const errors = failures(() => compile(source))
  assert.equal(errors.length, 1)
  assert.equal(errors[0].at, source.indexOf('component B'))
})

test('a project reports syntax, import and type problems in each file', () => {
  const show = (files) =>
    failures(() => compileProject(files, 'App.frame')).map((e) => [
      e.file,
      files[e.file].slice(e.at).match(/^\w+|^./)?.[0]
    ])
  const app = (body) =>
    `import { a } from "./a"\nimport { b } from "./b"\ncomponent App() { view { Text("${body}") } }`
  assert.deepEqual(
    show({
      'App.frame': app('{a(1)} {zed}'),
      'a.frame': 'export fn a(n: Int) -> Int = bad1',
      'b.frame': 'export fn b(n: Int) -> Int = bad2'
    }),
    [
      ['a.frame', 'bad1'],
      ['b.frame', 'bad2'],
      ['App.frame', 'zed']
    ]
  )
  // The export is blanked before parsing, so later lines must still recover.
  assert.deepEqual(
    show({
      'App.frame': app('{a(1)}'),
      'a.frame': 'export fn a(n: Int) -> Int = = 1\nexport fn c(n: Int) -> Int = * 2',
      'b.frame': 'export fn b(n: Int) -> = Int'
    }),
    [
      ['a.frame', '='],
      ['a.frame', '*'],
      ['b.frame', '=']
    ]
  )
  assert.deepEqual(
    show({
      'App.frame': app('{a(1)}'),
      'a.frame': 'export fn other(n: Int) -> Int = 1',
      'b.frame': 'export fn b(n: Int) -> Int = n'
    }),
    [['App.frame', 'a']]
  )
})

test('one misspelled type or name does not repeat at every use', () => {
  const type = failures(() =>
    compile(
      'component A() { state n: Intt = 1 let m = n + 1 action go(x: Intt) { edit { n = x } } view { Text("{m}") Button("Go", onPress: go(1)) } }'
    )
  )
  assert.ok(
    type.every((e) => e.message === 'Unknown type Intt'),
    type.map((e) => e.message).join()
  )
  const own = failures(() =>
    compile(
      'model M() { state a = missing let b = a } component A() { own m = M() own k = M() view { Text("{m.b} {k.a}") } }'
    )
  )
  assert.deepEqual(
    own.map((e) => e.message),
    ['Unknown name missing']
  )
})

test('an annotated field keeps its type after a bad value', () => {
  const { source, at } = marked(
    'component A() { state n: Int = ^"x" let m = n + 1 let bad = n + ^"y" view { Text("{m}") } }'
  )
  assert.deepEqual(
    failures(() => compile(source)).map((e) => e.at),
    at
  )
})

test('reports stop at the limit, and a single problem prints as before', (t) => {
  const many = 'component A() { view { ' + 'Text(1) '.repeat(40) + '} }'
  assert.equal(failures(() => compile(many)).length, maxErrors)
  assert.equal(diagnostics(many).length, maxErrors)
  const [only, ...rest] = failures(() => compile('component A() { view { Text(1) } }'))
  assert.equal(rest.length, 0)
  assert.equal('additional' in only, false)
  const dir = mkdtempSync(join(tmpdir(), 'frame-errors-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  writeFileSync(join(dir, 'A.frame'), 'component A() { view { Text(1) } }')
  const run = spawnSync(process.execPath, [cli, 'check', join(dir, 'A.frame')], { encoding: 'utf8' })
  assert.equal(lines(run.stderr).length, 1)
  assert.doesNotMatch(run.stderr, /1 error/)
})

test('spelling fixes still reveal what they hide, in original positions', () => {
  const source = 'component A() { state title = "x" view { Text("{titel} {titel}") Text(mystery) } }'
  const found = diagnostics(source)
  assert.deepEqual(
    found.map((x) => [source.slice(x.at, x.end), x.fix?.text]),
    [
      ['titel', 'title'],
      ['titel', 'title'],
      ['mystery', undefined]
    ]
  )
  assert.equal(found[0].at, source.indexOf('titel'))
  assert.equal(found[1].at, source.lastIndexOf('titel'))
})

test('missing types do not suppress unrelated missing value names', () => {
  const source = 'component A() { state p: Foo = 1 view { Text(Foo) Text(abc) } }'
  const expected = ['Unknown type Foo', 'Unknown name Foo', 'Unknown name abc']
  assert.deepEqual(failures(() => compile(source)).map((e) => e.message), expected)
  assert.deepEqual(diagnostics(source).map((e) => e.message), expected)
})

test('parser resumes at indented peer declarations', () => {
  const { source, at } = marked(`    fn first() -> Int = ^= 1
    fn second() -> Int = ^* 2
    component A() { view { Text("ok") } }`)
  assert.deepEqual(failures(() => compile(source)).map((e) => e.at), at)
})
