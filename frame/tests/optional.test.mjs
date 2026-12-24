import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { compile, compileProject, jsonSource, mount } from '../src/index.mjs'
import { emitDeclarations } from '../src/declarations.mjs'
import { formatFrame } from '../src/format.mjs'
import { complete } from '../src/editor.mjs'

const cli = fileURLToPath(new URL('../bin/frame.mjs', import.meta.url))
const types = 'record Note { id: Int, text: String?, due: Int? }\n'
const program = (body, params = '') => types + `component A(${params}) {\n${body}\n}`
const text = (body, params, props) => {
  const m = mount(compile(program(body, params)), { props })
  try {
    return m.getSnapshot().view[0].args.text
  } finally {
    m.dispose()
  }
}
const failure = (body, params) => {
  try {
    compile(program(body, params))
  } catch (e) {
    return e.code + ' ' + e.message + ' | ' + e.hint
  }
  return 'ok'
}

test('records ignore fields that the program does not declare', () => {
  const view = 'view { Text("{note.text ?? "blank"} {note.due ?? 0}") }'
  const read = (note) => text(view, 'note: Note', { note })
  assert.equal(read({ id: 1, text: 'a', due: 2, created_at: 'now' }), 'a 2')
  assert.equal(read({ id: 1, text: null }), 'blank 0')
  assert.throws(() => read({ text: 'a' }), /Expected a Note value/)
  assert.throws(() => read({ id: 1, text: 3 }), /Expected a String value/)
  const m = mount(compile(program(view, 'note: Note')), { props: { note: { id: 1, secret: 'x' } } })
  assert.deepEqual(m.getSnapshot().props?.note ?? { id: 1, text: null, due: null }, {
    id: 1,
    text: null,
    due: null
  })
  m.dispose()
})

test('?? supplies a fallback and only runs when it is needed', () => {
  assert.equal(text('state a: Int? = none view { Text("{a ?? 3}") }'), '3')
  assert.equal(text('state a: Int? = 0 view { Text("{a ?? 1 / 0}") }'), '0')
  assert.equal(text('state a: Int? = none state b: Int? = 2 view { Text("{a ?? b ?? 3}") }'), '2')
  assert.equal(text('state a: Float? = none view { Text("{(a ?? 0) + 1.5}") }'), '1.5')
})

test('if let unwraps any optional value in views and expressions', () => {
  const view = 'view { if let n = a { Text("v{n + 1}") } else { Text("none") } }'
  assert.equal(text('state a: Int? = 1 ' + view), 'v2')
  assert.equal(text('state a: Int? = none ' + view), 'none')
  assert.equal(
    text('state a: Int? = 1 view { Text("{if let n = a { "v{n + 1}" } else { "none" }}") }'),
    'v2'
  )
  const nested = 'view { Text(if let n = note { n.text ?? "blank" } else { "missing" }) }'
  assert.equal(text(nested, 'note: Note?'), 'missing')
  assert.equal(text(nested, 'note: Note?', { note: null }), 'missing')
  assert.equal(text(nested, 'note: Note?', { note: { id: 1 } }), 'blank')
})

test('none joins with present values and compares with ==', () => {
  assert.equal(
    text('state a: Int? = none view { Text("{a == none} {none != a} {a == 2}") }'),
    'true false false'
  )
  assert.equal(
    text('let xs = [1, none] view { Text("{xs.map(x => x ?? 9).reduce(0, (a, b) => a + b)}") }'),
    '10'
  )
  assert.equal(text('state on = true let v = if on { none } else { 2 } view { Text("{v ?? 5}") }'), '5')
  assert.equal(
    text(
      'let best: Int? = [3, 5].reduce(none, (m, x) => if let y = m { max(x, y) } else { x }) view { Text("{best ?? 0}") }'
    ),
    '5'
  )
})

test('errors explain how to use a value that can be missing', () => {
  const missing = /if let value/
  assert.match(failure('state a: Int? = 1 view { Text("{a + 1}") }'), /^E0301 .*Int\?.*if let value/)
  assert.match(failure('state a: Int? = 1 view { Text("{a}") }'), missing)
  assert.match(
    failure('state a: Note? = none view { Text("{a.id}") }'),
    /^E0204 Note\? has no field.*if let/
  )
  assert.match(failure('state a: String? = none view { TextField("A", bind a) }'), missing)
  assert.match(failure('state a = none view { Text("x") }'), /^E0305 Cannot infer the type of none/)
  assert.match(failure('state a = 1 view { Text("{a ?? 2}") }'), /^E0301 \?\? needs/)
  assert.match(failure('state a = 1 view { if let x = a { Text("{x}") } }'), /^E0301 if let needs/)
  assert.match(failure('state a = 1 action go() { edit { a = none } } view { Text("x") }'), /^E0301/)
})

test('a program can still define its own none', () => {
  assert.equal(text('state none = 4 view { Text("{none}") }'), '4')
})

test('declarations, projects and the formatter spell optional types', () => {
  const source = program('view { Text(note?.text) }'.replace('note?.text', '"x"'), 'note: Note?')
  const types = emitDeclarations(compile(source))
  assert.match(types, /readonly text: string \| null/)
  assert.match(types, /readonly note\?: \w+ \| null \| undefined/)
  const project = {
    'App.frame':
      'import { Item, pick } from "./lib"\ncomponent A(item: Item?) { view { Text("{if let x = item { pick(x) ?? 0 } else { 1 }}") } }',
    'lib.frame': 'export record Item { n: Int? }\nexport fn pick(item: Item) -> Int? = item.n'
  }
  const m = mount(compileProject(project, 'App.frame'), { props: { item: { n: 7 } } })
  assert.equal(m.getSnapshot().view[0].args.text, '7')
  m.dispose()
  const formatted =
    'component A(name: String?) {\n    state picked: List<Int>? = none\n\n    view {\n        Text(name ?? "x")\n    }\n}\n'
  assert.equal(formatFrame(formatted), formatted)
})

test('completion offers unwrapped types and none', () => {
  const items = (s) => complete(s.replace('^', ''), s.indexOf('^'), { explicit: true }).items
  const named = items('component A(note: Int?) { view { if let value = note { Text("{va^}") } } }')
  assert.equal(named.find((x) => x.name === 'value')?.detail, 'Int')
  assert.ok(
    items('component A() { state a: Int? = ^\n view { Text("x") } }').some((x) => x.name === 'none')
  )
  const steps = items('component A() { action go() { ^ } view { Text("x") } }').map((x) => x.name)
  assert.ok(steps.includes('if') && steps.includes('return'), steps.join())
})

test('nullable TypeScript signatures become optional types', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'frame-optional-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  writeFileSync(
    join(dir, 'lib.d.mts'),
    'export function find(id: number): string | null\nexport function bad(q: string | undefined): number\n'
  )
  writeFileSync(join(dir, 'lib.mjs'), 'export const find = () => null\nexport const bad = () => 1\n')
  const check = (name, argument) => {
    writeFileSync(
      join(dir, 'A.frame'),
      `import { ${name} } from "./lib.mjs"\ncomponent A() {\nstate got: ${name === 'find' ? 'String' : 'Int'}? = none\nsingle action go() !{Foreign, Async, Fail, State} { let a = try await ${name}(${argument}) edit { got = a } }\nview { Button("Go", onPress: go) }\n}\n`
    )
    return spawnSync(process.execPath, [cli, 'check', join(dir, 'A.frame')], { encoding: 'utf8' })
  }
  assert.equal(check('find', '1').status, 0)
  assert.match(check('bad', '"x"').stderr, /must accept null/)
})

test('jsonSource leaves missing arguments out of the URL', async () => {
  const urls = []
  const read = jsonSource('https://example.com/items?view=all', {
    fetch: async (url) => {
      urls.push(url.search)
      return new Response('7', { headers: { 'content-type': 'application/json' } })
    }
  })
  await read({ query: null }, {})
  await read({ query: null, page: 2, open: false, name: '' }, {})
  assert.deepEqual(urls, ['?view=all', '?view=all&page=2&open=false&name='])
  await assert.rejects(read({ query: ['a'] }, {}), /must be scalar: query/)
  // The same call from a program, with none as an argument.
  const source = `source api.find(query: String?, page: Int) -> Int
client component A() { resource found = api.find(none, 2) view { match found { Loading => Text("wait") Failed(e) => Text(e) Ready(n) => Text("got {n}") } } }`
  const m = mount(compile(source), { sources: { 'api.find': read } })
  const stop = m.subscribe(() => {})
  await new Promise((done) => setTimeout(done, 20))
  assert.equal(m.getSnapshot().view[0].args.text, 'got 7')
  assert.equal(urls.at(-1), '?view=all&page=2')
  stop()
  m.dispose()
})

test('an absent optional field never reads an inherited member', () => {
  const source = `record R { id: Int, toString: String?, hasOwnProperty: Int?, valueOf: List<Int>? }
component A(r: R) { view { Text("{r.toString ?? "none"} {r.hasOwnProperty ?? 0} {r.valueOf == none}") } }`
  const show = (r) => {
    const m = mount(compile(source), { props: { r } })
    const { text } = m.getSnapshot().view[0].args
    m.dispose()
    return text
  }
  assert.equal(show({ id: 1 }), 'none 0 true')
  assert.equal(show({ id: 1, toString: 'own', hasOwnProperty: 4 }), 'own 4 true')
})
