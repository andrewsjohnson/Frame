import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { Worker } from 'node:worker_threads'
import { once } from 'node:events'
import { query } from './dist/tools/bridge.mjs'

function project(t) {
  const root = mkdtempSync(join(tmpdir(), 'frame-bridge-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const path = (name) => join(root, name)
  const put = (name, source) => {
    mkdirSync(dirname(path(name)), { recursive: true })
    writeFileSync(path(name), source)
  }
  const get = (name) => readFileSync(path(name), 'utf8')
  const ask = (op, name, word, options = {}) => {
    const source = options.changes?.find(([k]) => k === path(name))?.[1] ?? get(name)
    const index = source.indexOf(word)
    assert.ok(index >= 0, word)
    return query({ op, root, path: path(name), offset: index + 1, ...options })
  }
  return { root, path, put, get, ask }
}

function apply(source, changes) {
  const starts = [0]
  for (const m of source.matchAll(/\n/g)) starts.push(m.index + 1)
  const offset = (p) => starts[p.line] + p.character
  for (const change of changes)
    source = source.slice(0, offset(change.start)) + change.insert + source.slice(offset(change.end))
  return source
}

test('compiled worker follows imports, aliased JSX and prop positions including unsaved UTF-16 text', async (t) => {
  const { root, path, put, ask } = project(t)
  put('Card.frame', 'component Card(title: String){view{Text(title)}}')
  const host = "import Alias from './Card.frame'\nconst node = <Alias title='x'/>"
  put('host.tsx', host)
  assert.equal(ask('definition', 'host.tsx', 'Alias').file, path('Card.frame'))
  assert.equal(ask('definition', 'host.tsx', 'Card.frame').file, path('Card.frame'))
  assert.equal(ask('definition', 'host.tsx', 'Alias title').start.character, 10)
  assert.equal(ask('definition', 'host.tsx', 'title').start.character, 15)
  const worker = new Worker(resolve('dist/tools/bridge.mjs'))
  t.after(() => worker.terminate())
  const changes = [
    [
      path('Card.frame'),
      '/// A 🍋\r\n/// second line\r\nexport component Card(title: String){view{Text(title)}}'
    ]
  ]
  worker.postMessage({
    id: 7,
    request: { op: 'hover', root, path: path('host.tsx'), offset: host.indexOf('title'), changes }
  })
  const [response] = await once(worker, 'message')
  assert.equal(response.id, 7)
  assert.equal(response.result.docs, 'A 🍋\nsecond line')
  assert.equal(response.result.detail, 'Card.title: String')
  const definition = ask('definition', 'host.tsx', 'title', { changes })
  assert.deepEqual(definition.start, { line: 2, character: 22 })
})

test('rename works from TSX and Frame and updates tests and direct Frame callers, preserving shadowing and shorthand', (t) => {
  const { root, path, put, get, ask } = project(t)
  put(
    'Card.frame',
    `/// Keep title in documentation.
export component Card(title: String) {
  view { Text("title = {title.trim()}") }
}`
  )
  put(
    'host.tsx',
    `import Box from './Card.frame'
const title = 'x'
const first = <Box title={title}></Box>
function another(Box: any){ return <Box title="other" /> }`
  )
  put(
    'two.jsx',
    `import Alias from './Card.frame'
export const element = <Alias title="hello" />`
  )
  put(
    'Caller.frame',
    `import { Card as Entry } from "./Card"
component Caller(title: String) {view{Entry(title:)}}`
  )
  put(
    'tests/Check.test.frame',
    `import "../Card.frame"
test "title" { mount Card(title: "ok") expect Text("title = ok") }`
  )
  put(
    'node_modules/library/broken.tsx',
    'import Bad from "../../Card.frame"; const box=<Bad {...props}/>'
  )
  const propRefs = ask('references', 'host.tsx', 'title={')
  assert.equal(propRefs.length, 6)
  assert.equal(ask('references', 'Card.frame', 'title: String', { includeDeclaration: false }).length, 5)
  assert.equal(ask('definition', 'host.tsx', 'title="other"'), null)
  const tsEdits = ask('rename', 'host.tsx', 'title={', { newName: 'caption' })
  const frameEdits = ask('rename', 'Card.frame', 'title.trim', { newName: 'caption' })
  assert.deepEqual(
    frameEdits.sort((a, b) => a.file.localeCompare(b.file)),
    tsEdits.sort((a, b) => a.file.localeCompare(b.file))
  )
  const changed = (file) =>
    apply(
      get(file),
      tsEdits.filter((e) => e.file === path(file))
    )
  assert.match(
    changed('Card.frame'),
    /Keep title in documentation\.[\s\S]+Card\(caption: String\)[\s\S]+title = \{caption.trim\(\)\}/
  )
  assert.match(changed('host.tsx'), /Box caption=\{title\}/)
  assert.match(changed('host.tsx'), /Box title="other"/)
  assert.match(changed('two.jsx'), /Alias caption=/)
  assert.match(changed('Caller.frame'), /Entry\(caption: title\)/)
  assert.match(changed('tests/Check.test.frame'), /mount Card\(caption: "ok"\)/)
  const callerEdits = ask('rename', 'Caller.frame', 'title: String', { newName: 'heading' })
  assert.match(apply(get('Caller.frame'), callerEdits), /Entry\(title: heading\)/)
  assert.ok(tsEdits.every((e) => e.file.startsWith(root)))
})

test('unsafe renames are refused before edits and ignore JSX lookalikes', (t) => {
  const { put, ask } = project(t)
  put('Card.frame', 'component Card(title: String, count: Int = 0){view{Text(title)}}')
  const rename = (newName) => ask('rename', 'Card.frame', 'title', { newName })
  assert.throws(() => rename('key'), /React host/)
  assert.throws(() => rename('count'), /already uses/)
  assert.throws(() => rename('bad-name'), /ordinary/)
  assert.throws(() => rename('state'), /Expected a name/)
  put('a.tsx', "import Card from './Card.frame'; export const x = <Card {...opts} />")
  assert.throws(() => rename('heading'), /spread props/)
  put('a.tsx', "import Card from './Card.frame'; const copy = Card")
  assert.throws(() => rename('heading'), /outside JSX/)
  put('a.tsx', "export {default} from './Card.frame'")
  assert.throws(() => rename('heading'), /indirect imports/)
  put('a.tsx', "const copy = import('./Card.frame')")
  assert.throws(() => rename('heading'), /dynamic imports/)
  put(
    'a.tsx',
    `// import Card from './Card.frame'
const x = '<Card title="yes" />'`
  )
  assert.equal(ask('definition', 'a.tsx', 'title'), null)
  assert.equal(rename('heading').length, 2)
})

test('auto-import offers unbound JSX entries, preserving directives and excluding collisions, server code and tests', (t) => {
  const { put, path, ask } = project(t)
  put('cards/Mini.frame', '/// A small panel\ncomponent Panel(){view{Text("Panel")}}')
  put('cards/Remote.frame', 'server component PanelServer(){view{Text("Secret")}}')
  put('cards/Omit.test.frame', 'component PanelTest(){view{Text("Test")}}')
  const complete = (text) =>
    ask('completion', 'host.tsx', '<', { changes: [[path('host.tsx'), text]], offset: text.length })
  const answer = complete('"use client"\r\nconst result=<Pan')
  assert.equal(answer.length, 1)
  assert.equal(complete('const view=<')[0].name, 'Panel')
  assert.equal(answer[0].name, 'Panel')
  assert.equal(answer[0].docs, 'A small panel')
  assert.equal(answer[0].at.line, 0)
  assert.ok(answer[0].insert.includes('import Panel from "./cards/Mini.frame"'))
  assert.deepEqual(complete('const Panel=1; const element=<Pan'), [])
  assert.deepEqual(complete("import Alias from './cards/Mini.frame'; const element=<Pan"), [])
  assert.deepEqual(complete('// <Pan'), [])
  assert.deepEqual(complete('const comparison=1<Pan'), [])
  assert.deepEqual(complete("const note='<Pan"), [])
})

test('tsconfig aliases resolve before declarations exist, and paths outside the workspace stay private', (t) => {
  const { root, put, path, ask } = project(t)
  put(
    'tsconfig.json',
    JSON.stringify({ compilerOptions: { moduleResolution: 'Bundler', paths: { '@/*': ['./src/*'] } } })
  )
  put('src/Panel.frame', 'component Panel(label: String){view{Text(label)}}')
  put(
    'App.tsx',
    `import P from '@/Panel.frame'
const item = <P label="yes" />`
  )
  assert.equal(ask('definition', 'App.tsx', 'label').file, path('src/Panel.frame'))
  const external = mkdtempSync(join(tmpdir(), 'frame-external-'))
  t.after(() => rmSync(external, { force: true, recursive: true }))
  writeFileSync(join(external, 'External.frame'), 'component Exclusive(){view{Text("outside")}}')
  put('App.tsx', `import P from '${join(external, 'External.frame')}'; const item=<P/>`)
  assert.equal(ask('definition', 'App.tsx', 'P/'), null)
  if (process.platform !== 'win32') {
    symlinkSync(external, join(root, 'link'), 'dir')
    put('App.tsx', "import P from './link/External.frame'; const item=<P/>")
    assert.equal(ask('definition', 'App.tsx', 'P/'), null)
  }
})
