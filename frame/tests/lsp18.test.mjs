import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL, fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { languageServer } from '../tools/lsp.mjs'

const message = (method, params = {}, id) => ({ jsonrpc: '2.0', method, params, id })
function frame(m) {
  const body = JSON.stringify(m)
  return 'Content-Length: ' + Buffer.byteLength(body) + '\r\n\r\n' + body
}
function parse(buffer) {
  const out = []
  while (buffer.length) {
    const end = buffer.indexOf('\r\n\r\n')
    assert.ok(end > 0)
    const size = Number(buffer.subarray(0, end).toString().split(':')[1])
    out.push(JSON.parse(buffer.subarray(end + 4, end + 4 + size).toString()))
    buffer = buffer.subarray(end + 4 + size)
  }
  return out
}
function setup(t) {
  const root = mkdtempSync(join(tmpdir(), 'frame lsp-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const put = (file, text) => writeFileSync(join(root, file), text)
  const uri = (file) => pathToFileURL(join(root, file)).href
  return { root, put, uri }
}
test('real stdio handles UTF-8 framing, input buffers, signatures, recovery and clean shutdown', (t) => {
  const { root, put, uri } = setup(t)
  put(
    'text.d.mts',
    'export function titleCase(value:string):string\nexport function slow():Promise<string>'
  )
  const lines = [
    'import { titleCase as title assume pure } from "./text.mjs"',
    'component Card() { view { Text("🍋") Text(title("green")) } }'
  ]
  const text = lines.join('\r\n')
  const doc = { uri: uri('Card.frame'), languageId: 'frame', text, version: 1 }
  const call = lines[1].indexOf('title')
  const request = (id, kind, character, line = 1) =>
    message(
      'textDocument/' + kind,
      { textDocument: { uri: doc.uri }, position: { line, character } },
      id
    )
  const change = (version, text) =>
    message('textDocument/didChange', {
      textDocument: { uri: doc.uri, version },
      contentChanges: [{ text }]
    })
  const input = [
    message('initialize', { capabilities: {} }, 0),
    message('initialized'),
    message('textDocument/didOpen', { textDocument: doc }),
    request(1, 'hover', call + 2),
    request(2, 'definition', call + 1),
    request(3, 'signatureHelp', call + 6),
    request(4, 'completion', call + 3),
    request(5, 'completion', 9, 0),
    change(2, text.replace('"green"', 'true')),
    change(1, text),
    change(3, text),
    change(4, text.replace('title("green")', 'tit')),
    request(6, 'completion', call + 3),
    message('textDocument/didClose', { textDocument: doc }),
    message('shutdown', {}, 7),
    message('exit')
  ]
    .map(frame)
    .join('')
  const r = spawnSync(
    process.execPath,
    [fileURLToPath(new URL('../bin/frame.mjs', import.meta.url)), 'lsp'],
    { cwd: root, input, timeout: 30000 }
  )
  assert.equal(r.status, 0, String(r.stderr))
  const out = parse(r.stdout)
  const answer = (id) => out.find((m) => m.id === id).result
  assert.equal(answer(0).capabilities.textDocumentSync.change, 1)
  assert.match(answer(1).contents.value, /title\(value: String\) → String/)
  assert.match(answer(1).contents.value, /Assumed pure/)
  assert.equal(answer(2).uri, uri('text.d.mts'))
  assert.equal(answer(2).range.start.character, 16)
  assert.equal(answer(3).signatures[0].parameters[0].label, 'value')
  assert.equal(answer(4)[0].textEdit.range.start.character, call)
  assert.deepEqual(
    answer(5).map((i) => i.label),
    ['titleCase', 'slow']
  )
  assert.equal(answer(6)[0].label, 'title')
  assert.equal(answer(7), null)
  const issues = out.filter((m) => m.method === 'textDocument/publishDiagnostics').map((m) => m.params)
  assert.deepEqual(
    issues.map((d) => d.version),
    [1, 2, 3, 4, 4]
  )
  assert.deepEqual(
    issues.map((d) => d.diagnostics.length),
    [0, 1, 0, 1, 0]
  )
  const error = issues[1].diagnostics[0]
  assert.equal(error.code, 'E0301')
  assert.deepEqual(error.range.start, { line: 1, character: call + 6 })
})
test('unsaved Frame dependencies update their consumers and closing restores the disk copy', (t) => {
  const { put, uri, root } = setup(t)
  const child = 'export fn caption(text:String) -> String = text'
  put('Text.frame', child)
  const messages = []
  const send = languageServer(
    (m) => messages.push(m),
    () => {},
    'test'
  )
  send(message('initialize', {}, 1))
  const open = (file, text) =>
    send(message('textDocument/didOpen', { textDocument: { uri: uri(file), text, version: 1 } }))
  const app = 'import { caption } from "./Text"\ncomponent App(){view{ Text(caption("ok")) }}'
  open('App.frame', app)
  send(
    message(
      'textDocument/definition',
      { textDocument: { uri: uri('App.frame') }, position: { line: 1, character: 30 } },
      2
    )
  )
  assert.equal(messages.at(-1).result.uri, uri('Text.frame'))
  const diagnostics = () =>
    messages.filter((m) => m.params?.uri === uri('App.frame')).at(-1).params.diagnostics
  assert.deepEqual(diagnostics(), [])
  open('Text.frame', 'export fn caption(text:Int) -> String = "{text}"')
  assert.equal(diagnostics()[0].code, 'E0301')
  send(message('textDocument/didClose', { textDocument: { uri: uri('Text.frame') } }))
  assert.deepEqual(diagnostics(), [])
  assert.equal(readFileSync(join(root, 'Text.frame'), 'utf8'), child)
})
test('declaration changes refresh diagnostics through file notifications', (t) => {
  const { put, uri } = setup(t)
  const messages = []
  const send = languageServer(
    (m) => messages.push(m),
    () => {},
    'test'
  )
  send(message('initialize', {}, 1))
  put('text.d.mts', 'export function label(text:string):string')
  send(
    message('textDocument/didOpen', {
      textDocument: {
        uri: uri('App.frame'),
        text: 'import { label assume pure } from "./text.mjs"\nexport fn name() -> String = label("x")',
        version: 1
      }
    })
  )
  assert.deepEqual(messages.at(-1).params.diagnostics, [])
  put('text.d.mts', 'export function label(text:number):string')
  send(message('workspace/didChangeWatchedFiles', { changes: [{ uri: uri('text.d.mts'), type: 2 }] }))
  assert.equal(messages.at(-1).params.diagnostics[0].code, 'E0301')
})
