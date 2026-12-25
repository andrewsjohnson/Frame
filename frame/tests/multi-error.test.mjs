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

// Run one source through the CLI, the playground and a language server.
function everywhere(t, { source, at }, tokens) {
  const dir = mkdtempSync(join(tmpdir(), 'frame-errors-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'App.frame')
  writeFileSync(file, source)
  const expected = at.map((at) => {
    const before = source.slice(0, at).split('\n')
    return [before.length, before.at(-1).length + 1]
  })
  const run = spawnSync(process.execPath, [cli, 'check', file], { encoding: 'utf8' })
  assert.equal(run.status, 1)
  assert.deepEqual(
    lines(run.stderr).map((x) => x.slice(0, 2)),
    expected
  )
  assert.ok(run.stderr.endsWith('\n\n' + at.length + ' errors\n'))
  const issues = diagnostics(source)
  assert.deepEqual(
    issues.map((x) => [x.line, x.column]),
    expected
  )
  // Each range covers the token that has to change.
  assert.deepEqual(
    issues.map((x) => source.slice(x.at, x.end)),
    tokens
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
    params: { textDocument: { uri: pathToFileURL(file).href, version: 1, text: source } }
  })
  const { diagnostics: published } = sent.findLast(
    (m) => m.method === 'textDocument/publishDiagnostics'
  ).params
  assert.deepEqual(
    published
      .map((d) => [d.range.start.line + 1, d.range.start.character + 1])
      .sort((a, b) => a[0] - b[0] || a[1] - b[1]),
    expected
  )
}

test('the CLI, playground and language server agree on count and range', (t) => {
  everywhere(t, mixed, ['one', 'n', 'two', '"x"', 'three', 'nope', 'four', 'five'])
})

test('every independent step of an action is checked, on every surface', (t) => {
  const sample = marked(`source load(id: Int) -> String

component A() {
    state name = "x"
    state count = 0
    action local(n: Int) {
        let a = ^one
        let b = a + 1
        if ^two { return }
        if let q = ^three { edit { name = q } } else { edit { count = ^four } }
        edit {
            count = b
            name = ^n
            count = ^five
        }
    }
    latest action read() {
        let reply = try await load(^"x")
        edit {
            name = reply
            count = ^reply
        }
    }
    view { Text(name) }
}
`)
  everywhere(t, sample, ['one', 'two', 'three', 'four', 'n', 'five', '"x"', 'reply'])
})

const world = `type Oops = Offline | Conflict(String)
source load(id: Int) -> String
source user(id: Int) -> String throws Oops
server action save(name: String) -> String
server action risky(name: String) -> String throws Oops
js fn send(text: String) -> String !{Foreign} from "./send.mjs"
component A() {
    state name = "x"
    state count = 0
`
const inAction = (action, fields = '') => {
  const source = world + fields + action + '\n    view { Text("x") }\n}'
  return failures(() => compile(source)).map(
    (e) => e.code + ' ' + source.slice(e.at).match(/^"[^"]*"|^[\w.]+|^./)[0]
  )
}

test('a failed step does not cause more problems', () => {
  // A let, reply, capture or parameter that failed is not reported where it is used.
  for (const [action, expected] of [
    ['action a() { let x = zip let y = x + 1 edit { count = y name = x } }', ['E0202 zip']],
    ['action a(p: String?) { if let v = zip { edit { name = v count = v } } }', ['E0202 zip']],
    ['action a(p: Nope) { edit { name = p count = p } }', ['E0203 p']],
    ['single action a() { let r = try await what(1) edit { name = r count = r } }', ['E1204 what']],
    ['action a() { let t = perform clock.nope() edit { name = t count = t } }', ['E2001 clock.nope']],
    // The first declaration of a repeated name is the one that counts.
    ['action a() { let x = 1 let x = "s" edit { count = x } }', ['E0201 let']]
  ])
    assert.deepEqual(inAction(action), expected, action)
  // The same holds for a field that failed outside the action.
  assert.deepEqual(
    inAction(
      'action a() { optimistic { bad = 1 } let r = try await save("a") edit { name = r } }',
      'state bad = zip\n'
    ),
    ['E0202 zip']
  )
})

test('a reply keeps its type when only the arguments are wrong', () => {
  assert.deepEqual(inAction('action a() { let r = try await save(1) edit { name = r count = r } }'), [
    'E0301 1',
    'E0301 r'
  ])
  assert.deepEqual(
    inAction(
      'latest action a() { parallel { let one = try await load("x") let two = try await load(zip) } edit { count = one name = two } }'
    ),
    ['E0301 "x"', 'E0202 zip', 'E0301 one']
  )
  assert.deepEqual(inAction('latest action a() { let r = try await user("s") edit { count = r } }'), [
    'E0301 "s"',
    'E2403 user',
    'E0301 r'
  ])
})

test('a wrong order of steps does not hide what they contain', () => {
  for (const [action, expected] of [
    [
      'action a() { let r = try await save(1) let q = try await save("b") edit { count = r name = q } }',
      ['E1205 let', 'E0301 1', 'E0301 r']
    ],
    [
      'latest action a() { edit { name = zip } let r = try await load("no") edit { name = r } }',
      ['E2202 edit', 'E0202 zip', 'E0301 "no"']
    ],
    ['action a() { try await store.write(name) edit { name = zip } }', ['E0202 zip', 'E0501 action']],
    [
      'action a(b: Bool) { if b { edit { name = 1 } return } else { return } edit { count = 2 } }',
      ['E0301 1', 'E0415 edit']
    ],
    [
      'single action a() !{Foreign, Async, Fail, State, Bogus} { let r = try await send(1) edit { count = r } }',
      ['E0301 1', 'E0301 r', 'E0413 single']
    ]
  ])
    assert.deepEqual(inAction(action), expected, action)
  // A missing effect is only certain once every step is understood.
  assert.deepEqual(inAction('action a() !{Async} { edit { name = "y" } }'), ['E0413 action'])
  assert.deepEqual(inAction('action a() !{Async} { edit { name = zip } }'), ['E0202 zip'])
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
  assert.deepEqual(
    failures(() => compile(source)).map((e) => e.message),
    expected
  )
  assert.deepEqual(
    diagnostics(source).map((e) => e.message),
    expected
  )
})

test('parser resumes at indented peer declarations', () => {
  const { source, at } = marked(`    fn first() -> Int = ^= 1
    fn second() -> Int = ^* 2
    component A() { view { Text("ok") } }`)
  assert.deepEqual(
    failures(() => compile(source)).map((e) => e.at),
    at
  )
})

const gaps = marked(`fn one() -> String = ^"never closed
fn two( ^-> Int = 2

component A() {
    state name = "ok"
    view {
        Text(name ^§§ 1)
        Text(1 +)
    }
}

fn three() -> Int = 3 ^+
fn four() -> Int = ^constructor
`)

test('text that cannot be read is reported with the problems in other declarations', (t) => {
  everywhere(t, gaps, ['"', '->', '§', '+', 'constructor'])
  const errors = failures(() => compile(gaps.source))
  assert.deepEqual(
    errors.map((e) => e.message),
    [
      'Unclosed string',
      'Expected a name, found ->',
      "Unexpected character '§'",
      'Expected a value after +',
      'Reserved identifier constructor'
    ]
  )
})

test('a declaration that holds unreadable text reports nothing else', () => {
  // Everything after the open string on its line is lost, including a brace.
  const source = `component A() {
    state a = "open
    state b = 1 +
    view { Text(nope) Text("x" §) }
}
fn fine() -> Int = 1
component B() { view { Text("b") } }
`
  const errors = failures(() => compile(source))
  assert.deepEqual(
    errors.map((e) => [e.message, e.at]),
    [['Unclosed string', source.indexOf('"open')]]
  )
})

test('the first problem is the one a file with unreadable text always reported', () => {
  const source = `fn early( -> Int = 1
fn late() -> Int = 2 @ 3
fn last() -> String = "open
component A() { view { Text("a") } }
`
  const errors = failures(() => compile(source))
  assert.deepEqual(
    errors.map((e) => source.slice(e.at, e.at + 2)),
    ['@ ', '->', '"o']
  )
  // One run of strange characters is one problem, and so is one declaration.
  const flood = 'fn a() -> Int = ¤¤¤ ¤ ¤¤ 1 ¤\n'.repeat(30) + 'component A() { view { Text("a") } }\n'
  assert.equal(failures(() => compile(flood)).length, maxErrors)
  assert.equal(
    failures(() => compile('fn a() -> Int = ¤¤¤ ¤ ¤¤ 1 ¤\ncomponent A() { view { Text("a") } }')).length,
    1
  )
})

test('unreadable text in a module is reported in its own file, with its neighbours', () => {
  const show = (files) =>
    failures(() => compileProject(files, 'App.frame')).map((e) => [e.file, e.message])
  const app = 'import { one } from "./lib"\ncomponent App() { view { Text("{one()}") } }\n'
  assert.deepEqual(
    show({
      'App.frame': app,
      'lib.frame': 'export fn one() -> Int = 1 @ 2\nexport fn two( -> Int = 1\n'
    }),
    [
      ['lib.frame', "Unexpected character '@'"],
      ['lib.frame', 'Expected a name, found ->']
    ]
  )
  // An import has to be read before anything else can be.
  const lib = { 'lib.frame': 'export fn one() -> Int = 1\n' }
  assert.deepEqual(show({ 'App.frame': app.replace('"./lib"', '"./lib'), ...lib }), [
    ['App.frame', 'Unclosed string']
  ])
  assert.deepEqual(show({ 'App.frame': app.replace('one }', 'one § }'), ...lib }), [
    ['App.frame', "Unexpected character '§'"]
  ])
})

const faces = marked(`fn one() -> Int = 1 ^😀 2
fn two() -> Int = ^𝒳
fn three() -> Int = 3 ^§ 4
component A() { view { Text("😀 is fine inside text") } }
`)

test('a character outside the basic plane is named and marked whole', (t) => {
  everywhere(t, faces, ['😀', '𝒳', '§'])
  assert.deepEqual(
    failures(() => compile(faces.source)).map((e) => e.message),
    ["Unexpected character '😀'", "Unexpected character '𝒳'", "Unexpected character '§'"]
  )
  // A lone half, which no keyboard types, is still reported and never crashes.
  const half = failures(() => compile('fn one() -> Int = 1 \ud83d 2\ncomponent A() { view { } }'))
  assert.equal(half.length, 1)
  assert.match(half[0].message, /^Unexpected character/)
})
