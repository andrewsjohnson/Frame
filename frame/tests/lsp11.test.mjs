import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'
import { languageServer } from '../tools/lsp.mjs'
import { editorCache } from '../tools/editor-cache.mjs'
import { createProjectCompiler, compileProject } from '../src/project.mjs'
import { compile } from '../src/check.mjs'
import { declarationResolver } from '../src/typescript-node.mjs'
import { impactHover } from '../src/render-insights.mjs'

function setup(t) {
  const root = mkdtempSync(join(tmpdir(), 'frame-tools-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const uri = (file) => pathToFileURL(join(root, file)).href
  const put = (file, text) => writeFileSync(join(root, file), text)
  const log = []
  const send = languageServer(
    (m) => log.push(m),
    () => {},
    'test'
  )
  const request = (method, params = {}) => {
    send({ method, params, id: log.length + 1 })
    return log.at(-1)
  }
  const capabilities = request('initialize', {
    capabilities: { workspace: { workspaceEdit: { documentChanges: true } } }
  }).result.capabilities
  assert.ok(capabilities.referencesProvider && capabilities.renameProvider.prepareProvider)
  assert.deepEqual(capabilities.codeActionProvider.codeActionKinds, ['quickfix'])
  const open = (text, file = 'App.frame') => {
    const textDocument = { uri: uri(file), version: 3 }
    send({ method: 'textDocument/didOpen', params: { textDocument: { ...textDocument, text } } })
    const call = (method, position, extra) =>
      request('textDocument/' + method, {
        textDocument,
        position,
        ...extra
      })
    const at = (fragment, step = 0) => {
      const index = text.indexOf(fragment)
      assert.notEqual(index, -1, fragment)
      const lines = text.slice(0, index + step).split('\n')
      return { line: lines.length - 1, character: lines.at(-1).length }
    }
    const diagnostics = () =>
      log.filter((m) => m.params?.uri === textDocument.uri).at(-1).params.diagnostics
    return { at, call, diagnostics, textDocument }
  }
  return { send, put, uri, log, open, root }
}
const counter = readFileSync(new URL('../examples/Counter.frame', import.meta.url), 'utf8')
const tasks = readFileSync(new URL('../examples/Tasks.frame', import.meta.url), 'utf8')

test('finds independent errors with quick fixes scoped to the current source and version', (t) => {
  const { open, put, log } = setup(t)
  put('Word.frame', 'export fn word() -> String = "Hello"')
  const text =
    'import { word } from "./Word"\r\n' +
    'component App() { state count = 0 view { Text("🐈") Ttile(word()) Row { Text(42) Text("{coutn}") } } }'
  const { at, call, diagnostics, textDocument } = open(text)
  assert.deepEqual(
    diagnostics().map((e) => e.code),
    ['E0210', 'E0301', 'E0202']
  )
  assert.deepEqual(
    diagnostics().map((e) => e.range.start),
    [at('Ttile'), at('42'), at('coutn')]
  )
  const range = diagnostics()[2].range
  const result = call('codeAction', null, { range, context: { diagnostics: diagnostics() } }).result
  assert.equal(result.length, 1)
  assert.deepEqual(result[0].edit.documentChanges, [
    { textDocument, edits: [{ range, newText: 'count' }] }
  ])
  assert.equal(result[0].kind, 'quickfix')
  assert.deepEqual(call('codeAction', null, { range, context: { only: ['refactor'] } }).result, [])
  assert.ok(log.every((m) => !m.error))
})

test('reports independent functions, every one of them, and throws the first compiler error', (t) => {
  const { open } = setup(t)
  const text = 'fn x() -> Int = true\nfn y() -> String = 1\ncomponent App(){view{Text(y())}}'
  assert.equal(open(text).diagnostics().length, 2)
  assert.throws(
    () => compile(text),
    (e) => e.message === 'Expected Int, found Bool' && e.additional.length === 1
  )
  assert.equal(open('component A(){view{' + 'Text(1) '.repeat(40) + '}}').diagnostics().length, 40)
  const broken = open('component A(){view{Text("x")}')
  const range = broken.diagnostics()[0].range
  assert.equal(
    broken.call('codeAction', null, { range }).result[0].edit.documentChanges[0].edits[0].newText,
    '}'
  )
})

test('scopes hover, navigation and references to the selected field, including interpolation', (t) => {
  const { open } = setup(t)
  const { at, call, diagnostics } = open(counter)
  assert.deepEqual(diagnostics(), [])
  const read = at('{count}', 2),
    declaration = at('count = initial')
  const symbol = call('definition', read).result
  assert.deepEqual(symbol.range.start, declaration)
  const hover = call('hover', read).result.contents.value
  assert.match(hover, /state count: Int/)
  const impact = impactHover(compile(counter, { wasm: false }), 'Counter', 'count')
  assert.ok(impact && hover.includes(impact))
  assert.equal(call('hover', declaration).result.contents.value, hover)
  const refs = call('references', read, { context: { includeDeclaration: false } }).result
  assert.equal(refs.length, 5)
  assert.ok(refs.every(({ range }) => range.start.line !== declaration.line))
  assert.equal(call('prepareRename', read).result, null)
  assert.equal(call('prepareRename', at('initial: Int')).result, null)
  assert.deepEqual(
    call('definition', at('onPress: increment', 10)).result.range.start,
    at('increment()')
  )
  assert.deepEqual(call('definition', at('double(count)', 8)).result.range.start, declaration)
})

test('renames local bindings only, detects capture and expands shorthand without changing its label', (t) => {
  const { open } = setup(t)
  const text =
    'fn plus(delta: Int) -> Int = delta + 1\n' +
    'component App(){ state total = 7 action add(){ let delta = total edit { total += plus(delta:) } } view { Text("delta is {total}") } }'
  const { at, call, diagnostics, textDocument } = open(text)
  assert.deepEqual(diagnostics(), [])
  assert.equal(call('prepareRename', at('delta:)')).result.placeholder, 'delta')
  const rename = (newName) => call('rename', at('delta = total'), { newName })
  assert.equal(rename('total').error.code, -32803)
  assert.equal(rename('in valid').error.code, -32803)
  assert.equal(rename('view').error.code, -32803)
  const result = rename('amount').result.documentChanges
  assert.deepEqual(result, [
    {
      textDocument,
      edits: [
        { range: { start: at('delta = total'), end: at('delta = total', 5) }, newText: 'amount' },
        { range: { start: at('delta:)', 6), end: at('delta:)', 6) }, newText: ' amount' }
      ]
    }
  ])
  const shadow = open(
    'component Nested(){ state outer = 1 let sum = [1].map(n => n + outer) view { Text("{sum.count()}") } }'
  )
  assert.deepEqual(shadow.diagnostics(), [])
  assert.equal(shadow.call('rename', shadow.at('n =>'), { newName: 'outer' }).error.code, -32803)
  assert.equal(
    shadow.call('rename', shadow.at('n =>'), { newName: 'item' }).result.documentChanges[0].edits.length,
    2
  )
})

test('references stay in the owning loop or callback when adjacent bindings share a name', (t) => {
  const { open } = setup(t)
  const { at, call, diagnostics } = open(tasks)
  assert.deepEqual(diagnostics(), [])
  const callback = call('references', at('task =>'), {
    context: { includeDeclaration: true }
  }).result
  const loop = call('references', at('for task', 5), {
    context: { includeDeclaration: true }
  }).result
  assert.equal(callback.length, 3)
  assert.equal(loop.length, 5)
  assert.ok(callback.every((r) => r.range.start.line < loop[0].range.start.line))
  const edits = call('rename', at('for task', 5), { newName: 'row' }).result.documentChanges[0].edits
  assert.equal(edits.length, loop.length)
})

test('reuses unchanged checked bodies, rebases locations and invalidates a changed contract', () => {
  const editor = editorCache(),
    build = createProjectCompiler()
  const files = new Map([
    ['App.frame', 'import { label } from "./Label"\ncomponent App(){state n = 1 view {Text(label(n))}}'],
    ['Label.frame', 'export fn label(n: Int) -> String = "{n}"']
  ])
  function run() {
    const ir = build(files, 'App.frame', { editor, wasm: false })
    assert.deepEqual(ir, compileProject(files, 'App.frame', { wasm: false }))
  }
  run()
  assert.deepEqual(editor.stats.reused, [])
  files.set('Label.frame', 'export fn label(n: Int) -> String = "Longer label {n}"')
  run()
  assert.deepEqual(editor.stats.reused, ['App'])
  assert.equal(editor.stats.checked.length, 1)
  files.set('Label.frame', 'export fn label(n: String) -> String = n')
  assert.throws(run, /Expected String, found Int/)
  files.set('App.frame', files.get('App.frame').replace('label(n)', 'label("{n}")'))
  run()
  // A new recursive dependency must still invalidate the global graph.
  const fns = 'fn a() -> Int = b() fn b() -> Int = 1 component App() {view{ Text("{a()}") }}'
  compile(fns, { editor, wasm: false })
  assert.throws(() => compile(fns.replace('= 1', '= a()'), { editor, wasm: false }), /Recursion/)
})

test('resolves TypeScript once per unchanged dependency graph and refreshes only affected entries', (t) => {
  const { put, uri, root, send, log, open } = setup(t)
  put('Label.d.mts', 'export { label } from "./impl.mjs"')
  put('impl.d.mts', 'export function label(n: number): string')
  const resolver = declarationResolver(root, { incremental: true })
  const input = () => {
    resolver.reset()
    return resolver.lookup('App.frame', './Label.mjs').get('label').params[0].type
  }
  assert.equal(input(), 'Int')
  assert.equal(input(), 'Int')
  assert.equal(resolver.stats.reused, 1)
  const app = open(
    'import { label assume pure } from "./Label.mjs"\ncomponent App(){view{ Text(label(2)) }}'
  )
  open(counter, 'Unrelated.frame')
  assert.deepEqual(app.diagnostics(), [])
  put('impl.d.mts', 'export function label(n: string): string')
  assert.equal(input(), 'String')
  assert.equal(resolver.stats.inspected, 2)
  log.length = 0
  send({
    method: 'workspace/didChangeWatchedFiles',
    params: {
      changes: [
        { uri: uri('impl.d.mts'), type: 2 },
        { uri: uri('impl.d.mts'), type: 2 }
      ]
    }
  })
  assert.equal(log.length, 1)
  assert.equal(app.diagnostics()[0].code, 'E0301')
  put('impl.d.mts', 'export function label(n: number): string')
  send({
    method: 'workspace/didChangeWatchedFiles',
    params: { changes: [{ uri: uri('impl.d.mts'), type: 2 }] }
  })
  assert.deepEqual(app.diagnostics(), [])
})

test('signature help exposes separate map callback overloads', (t) => {
  const { open } = setup(t)
  const { at, call } = open('component A(names: List<String>) { let labels = names.map((name, i) => "{i}:{name}") view {} }')
  const result = call('signatureHelp', at('names.map(', 'names.map('.length)).result
  assert.equal(result.signatures.length, 2)
  assert.match(result.signatures[0].label, /transform: \(String\) -> U/)
  assert.match(result.signatures[1].label, /transform: \(String, Int\) -> U/)
  assert.deepEqual(result.signatures.map((x) => x.parameters), [[{ label: 'transform' }], [{ label: 'transform' }]])
})
