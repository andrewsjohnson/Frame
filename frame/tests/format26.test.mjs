import test from 'node:test'
import assert from 'node:assert/strict'
import {
  linkSync,
  lstatSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'
import { spawnSync } from 'node:child_process'
import { formatFrame } from '../src/format.mjs'
import { compile, semanticProgram, checkTests } from '../src/index.mjs'
import { openProject } from '../src/project-node.mjs'
import { componentCatalog } from '../src/component-catalog.mjs'
import { languageServer } from '../tools/lsp.mjs'

const read = (path) => readFileSync(path, 'utf8')
const simple = 'component Hello(){view{Text("🌊")}}'
const canonical = 'component Hello() {\n    view {\n        Text("🌊")\n    }\n}\n'
function stable(source, options) {
  const formatted = formatFrame(source, options)
  assert.equal(formatFrame(formatted, options), formatted)
  return formatted
}

test('one deterministic layout, line endings, UTF-8 BOM and a final newline', () => {
  assert.equal(stable(simple), canonical)
  assert.equal(stable(simple, { indent: 2 }), canonical.replaceAll('    ', '  '))
  assert.equal(stable(simple, { indent: '\t' }), canonical.replaceAll('    ', '\t'))
  assert.equal(stable('\ufeff' + simple + '\r\n'), '\ufeff' + canonical.replaceAll('\n', '\r\n'))
  assert.equal(stable('  '), '')
  assert.equal(stable(' // 👋  '), '// 👋  \n')
  for (const opts of [{ indent: 0 }, { indent: ' ' }, { indent: 99 }, { lineWidth: 1 }])
    assert.throws(() => formatFrame(simple, opts), RangeError)
})

test('preserves doc comments, blank-line boundaries, trailing notes and literal spellings', () => {
  const source = `/// Detached note

component A(){view{ Text("https://example.org/a//b") // URL
Text( // text follows
"\\u2600 {2+3}" // literal
)}} /// Trailing
/// Press to reset.
/// Resets this counter.
component B(){view{ A() }}`
  const output = stable(source)
  assert.match(output, /Text\("https:\/\/example.org\/a\/\/b"\) \/\/ URL/)
  assert.ok(output.includes('"\\u2600 {2+3}" // literal'))
  assert.deepEqual(output.match(/\/\/[^\n]*/g), source.match(/\/\/[^\n]*/g))
  const notes = (s) => componentCatalog(compile(s), { source: s }).components.map((c) => c.usage)
  assert.deepEqual(notes(source), [undefined, 'Press to reset. Resets this counter.'])
  assert.deepEqual(notes(output), notes(source))
})

test('marks statement boundaries directly from syntax, including angle brackets, unary operators and optional commas', () => {
  const source =
    'component A(){state data:List<List<Int>>=[[1]] state n=0 action move()!{State}{edit{n=n- -1}} view{if n>=0 && n<10{Text("n",padding:4px)}else{Text("done")}}}'
  const result = stable(source)
  assert.ok(result.includes('state data: List<List<Int>> = [[1]]\n    state n = 0'))
  assert.ok(result.includes('action move() !{State} {'))
  assert.ok(result.includes('n = n - -1'))
  assert.ok(result.includes('if n >= 0 && n < 10 {'))
  assert.ok(result.includes('Text("n", padding: 4px)'))
  assert.ok(result.includes('} else {'))
  assert.equal(semanticProgram(compile(result)), semanticProgram(compile(source)))
  assert.equal(stable('fn head<T>(x:T)->T=x'), 'fn head<T>(x: T) -> T = x\n')
  assert.equal(stable('fn f(n:Int)->Bool=!(n<=0)'), 'fn f(n: Int) -> Bool = !(n <= 0)\n')
})

test('standalone modules retain import order, contracts, parent paths and exports without opening files', () => {
  const source =
    'import{time as instant ! {Time},unit assume pure}from"./clock.mjs"import{lookup}from"../Shared"export fn get(a:Int)->Int=lookup(a)'
  const result = stable(source)
  assert.equal(
    result,
    'import { time as instant !{Time}, unit assume pure } from "./clock.mjs"\nimport { lookup } from "../Shared"\n\nexport fn get(a: Int) -> Int = lookup(a)\n'
  )
  assert.throws(() => formatFrame('import {a} frm "./lib"'), { code: 'E0901' })
  assert.throws(() => formatFrame('component A(){view{'), { code: 'E0100' })
  // A source of any length is formatted.
  assert.equal(formatFrame(' '.repeat(100001)), '')
})

test('breaks nested argument lists and long chains, preserving resource durations', () => {
  const source =
    'source find(term:String)->String component A(){resource r=find("one").debounce(200ms).cacheFor(1min).latest()view{Text("message",padding:4px,opacity:0.75)}}'
  const result = stable(source, { lineWidth: 38 })
  assert.ok(
    result.includes('find("one")\n        .debounce(200ms)\n        .cacheFor(1min)\n        .latest()')
  )
  assert.ok(
    result.includes(
      'Text(\n            "message",\n            padding: 4px,\n            opacity: 0.75\n        )'
    )
  )
})

test('test sidecars keep negative integers, comments and test step order', () => {
  const source =
    'import "./App.frame"test "negative" {mount App(-2) // initial\nadvance 20ms expect state.n==-2}'
  const result = stable(source, { test: true })
  assert.equal(
    result,
    'import "./App.frame"\n\ntest "negative" {\n    mount App(-2) // initial\n    advance 20ms\n    expect state.n == -2\n}\n'
  )
  const ir = compile('component App(initial:Int){state n=initial view{Text("{n}")}}')
  assert.doesNotThrow(() => checkTests(result, ir))
  assert.throws(() => formatFrame('import "./App.frame"', { test: true }), { code: 'E1302' })
})

test('format every example in memory twice, then compare checked program fingerprints across imports', () => {
  const buffers = new Map()
  function visit(dir) {
    for (const d of readdirSync(dir, { withFileTypes: true })) {
      if (d.name.startsWith('.') || d.name === 'node_modules') continue
      const path = join(dir, d.name)
      if (d.isDirectory()) visit(path)
      else if (d.isFile() && path.endsWith('.frame') && !path.endsWith('.test.frame'))
        buffers.set(path, stable(read(path)))
    }
  }
  visit(realpathSync('examples'))
  assert.ok(buffers.size > 20)
  for (const file of buffers.keys()) {
    const checked = (b) =>
      semanticProgram(
        openProject(file, undefined, { buffers: b }).compile({ library: true, wasm: false })
      )
    assert.equal(checked(buffers), checked(), file)
  }
})

function temporary(t) {
  const root = mkdtempSync(join(tmpdir(), 'frame format '))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  return root
}
const cli = (...args) =>
  spawnSync(process.execPath, ['bin/frame.mjs', 'fmt', ...args], { encoding: 'utf8', timeout: 30000 })

test('CLI prints by default, reports all unformatted files, preflights before writing, avoids rewriting clean files', (t) => {
  const dir = temporary(t),
    a = join(dir, 'A.frame'),
    b = join(dir, 'B.frame')
  writeFileSync(a, simple, { mode: 0o600 })
  const permissions = lstatSync(a).mode & 0o777
  writeFileSync(b, 'component B(){')
  assert.equal(cli(a).stdout, canonical)
  assert.equal(read(a), simple)
  const invalid = cli('--write', a, b)
  assert.equal(invalid.status, 1)
  assert.match(invalid.stderr, /B\.frame:1:\d+  E0100/)
  assert.equal(read(a), simple)
  writeFileSync(b, simple)
  const check = cli('--check', a, b)
  assert.equal(check.status, 1)
  assert.ok(check.stderr.includes(a) && check.stderr.includes(b))
  assert.equal(read(b), simple)
  assert.equal(cli('--write', a, b).status, 0)
  assert.equal(read(a), canonical)
  assert.equal(read(b), canonical)
  assert.equal(lstatSync(a).mode & 0o777, permissions)
  const st = lstatSync(a)
  assert.equal(cli('--check', a, b).status, 0)
  assert.equal(cli('--write', a).stdout, '')
  assert.equal(lstatSync(a).ino, st.ino)
  for (const args of [[a, b], ['--write', '--check', a], ['--unknown', a], ['--write']])
    assert.equal(cli(...args).status, 1)
})

test('CLI refuses symlinks and multiply linked outputs and never writes malformed UTF-8', (t) => {
  const dir = temporary(t),
    a = join(dir, 'A.frame'),
    b = join(dir, 'B.frame'),
    c = join(dir, 'C.frame')
  writeFileSync(a, simple)
  if (process.platform !== 'win32') {
    symlinkSync(a, b)
    assert.equal(cli('--write', b).status, 1)
  }
  linkSync(a, c)
  assert.equal(cli('--write', a).status, 1)
  assert.equal(read(a), simple)
  const invalid = join(dir, 'Bad.frame')
  const bytes = Buffer.from([47, 47, 255])
  writeFileSync(invalid, bytes)
  assert.equal(cli('--write', invalid).status, 1)
  assert.deepEqual(readFileSync(invalid), bytes)
})

test('LSP formats unsaved UTF-16 buffers and tests, handles changes and returns no edits for clean files', (t) => {
  const dir = temporary(t)
  let seq = 0
  const results = []
  const handle = languageServer(
    (m) => results.push(m),
    () => {},
    'test'
  )
  function call(method, params = {}) {
    const id = ++seq
    handle({ method, params, id })
    return results.find((r) => r.id === id)
  }
  assert.equal(call('initialize').result.capabilities.documentFormattingProvider, true)
  const file = join(dir, 'Screen.frame')
  writeFileSync(file, '// unchanged')
  const uri = pathToFileURL(file).href
  call('textDocument/didOpen', { textDocument: { uri, text: simple, version: 1 } })
  const fmt = (uri, options) => call('textDocument/formatting', { textDocument: { uri }, options })
  const [edit] = fmt(uri, { tabSize: 2, insertSpaces: true }).result
  assert.deepEqual(edit.range, {
    start: { line: 0, character: 0 },
    end: { line: 0, character: simple.length }
  })
  assert.equal(edit.newText, canonical.replaceAll('    ', '  '))
  assert.equal(fmt(uri, { insertSpaces: false }).result[0].newText, canonical.replaceAll('    ', '\t'))
  const change = (version, text) =>
    call('textDocument/didChange', { textDocument: { uri, version }, contentChanges: [{ text }] })
  change(2, canonical)
  assert.deepEqual(fmt(uri).result, [])
  change(3, 'component Screen(')
  assert.equal(fmt(uri).error.code, -32803)
  assert.equal(read(file), '// unchanged')
  const testUri = pathToFileURL(join(dir, 'Case.test.frame')).href
  const text = 'import "./Screen.frame" test "hello"{mount Hello()expect Text("🌊")}'
  call('textDocument/didOpen', { textDocument: { uri: testUri, text, version: 1 } })
  assert.equal(fmt(testUri).result[0].newText, formatFrame(text, { test: true }))
  call('textDocument/didClose', { textDocument: { uri: testUri } })
  assert.equal(fmt(testUri).result, null)
})
