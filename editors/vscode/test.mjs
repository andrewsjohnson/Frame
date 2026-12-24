import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { spawnSync } from 'node:child_process'
import vm from 'node:vm'

test('client activates for workspace files and starts a stdio server', async () => {
  const pkg = JSON.parse(readFileSync('package.json'))
  const grammar = JSON.parse(readFileSync(pkg.contributes.grammars[0].path))
  assert.equal(grammar.scopeName, pkg.contributes.grammars[0].scopeName)
  assert.deepEqual(pkg.contributes.languages[0].extensions, ['.frame'])
  JSON.parse(readFileSync(pkg.contributes.languages[0].configuration))
  const extension = {}
  let started = false,
    stopped = false
  const watcher = {}
  const modules = {
    './providers.cjs': { install() {} },
    vscode: { workspace: { createFileSystemWatcher: () => watcher } },
    'vscode-languageclient/node': {
      TransportKind: { stdio: 1 },
      LanguageClient: class {
        constructor(id, title, server, client) {
          assert.equal(server.module, resolve('dist/tools/server.mjs'))
          assert.equal(server.transport, 1)
          assert.equal(client.documentSelector[0].language, 'frame')
          assert.equal(client.synchronize.fileEvents, watcher)
        }
        start() {
          started = true
        }
        stop() {
          stopped = true
        }
      }
    }
  }
  new vm.Script(readFileSync('extension.cjs', 'utf8')).runInNewContext({
    exports: extension,
    require: (name) => modules[name]
  })
  new vm.Script(readFileSync(pkg.main, 'utf8'))
  await extension.activate({ subscriptions: [], asAbsolutePath: resolve })
  assert.equal(started, true)
  await extension.deactivate()
  assert.equal(stopped, true)
})

test('bundled server reads TypeScript declarations, formats, reports errors and recovers', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'frame-vscode-'))
  t.after(() => rmSync(root, { force: true, recursive: true }))
  writeFileSync(join(root, 'word.d.mts'), 'export function word(x: string): string')
  const uri = pathToFileURL(join(root, 'Demo.frame')).href
  const lines = [
    'import { word assume pure } from "./word.mjs"',
    'component Demo() { view { Text(word("ok")) } }'
  ]
  const text = lines.join('\n')
  const doc = { uri, languageId: 'frame', text, version: 1 }
  function packet(method, params = {}, id) {
    const body = JSON.stringify({ jsonrpc: '2.0', method, params, id })
    return 'Content-Length: ' + Buffer.byteLength(body) + '\r\n\r\n' + body
  }
  const change = (version, text) =>
    packet('textDocument/didChange', { textDocument: { uri, version }, contentChanges: [{ text }] })
  const input = [
    packet('initialize', { capabilities: {} }, 0),
    packet('initialized'),
    packet('textDocument/didOpen', { textDocument: doc }),
    packet(
      'textDocument/hover',
      { textDocument: { uri }, position: { line: 1, character: lines[1].indexOf('word') + 1 } },
      1
    ),
    packet(
      'textDocument/formatting',
      { textDocument: { uri }, options: { tabSize: 4, insertSpaces: true } },
      2
    ),
    change(2, text.replace('"ok"', 'true')),
    change(3, text),
    packet('shutdown', {}, 3),
    packet('exit')
  ].join('')
  const child = spawnSync(process.execPath, [resolve('dist/tools/server.mjs'), '--stdio'], {
    input,
    encoding: 'utf8',
    cwd: root,
    timeout: 20000
  })
  assert.equal(child.status, 0, child.stderr)
  const messages = child.stdout
    .split(/Content-Length: \d+\r\n\r\n/)
    .slice(1)
    .map((s) => JSON.parse(s))
  const result = (id) => messages.find((m) => m.id === id).result
  assert.equal(result(0).capabilities.documentFormattingProvider, true)
  assert.match(result(1).contents.value, /word\(x: String\)/)
  assert.ok(result(2)[0].newText.includes('\n    view'))
  assert.equal(result(3), null)
  const diagnostics = messages
    .filter((m) => m.method === 'textDocument/publishDiagnostics')
    .map((m) => m.params.diagnostics.length)
  assert.deepEqual(diagnostics, [0, 1, 0])
})

test('trusted activation syncs local metadata, skips generated output and honors opt-out', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'frame-open-'))
  t.after(() => rmSync(root, { force: true, recursive: true }))
  const { mkdirSync } = await import('node:fs')
  const bin = join(root, 'node_modules', 'frame-language', 'bin')
  mkdirSync(bin, { recursive: true })
  writeFileSync(
    join(root, 'package.json'),
    JSON.stringify({ devDependencies: { 'frame-language': 'file:vendor/frame-language.tgz' } })
  )
  writeFileSync(
    join(bin, 'frame.mjs'),
    "import {appendFileSync} from 'node:fs'; appendFileSync('calls.txt',process.argv[2]+'\\n')"
  )
  const rootFolder = { uri: { fsPath: root, scheme: 'file' }, name: 'test' }
  const { createRequire } = await import('node:module')
  const req = createRequire(import.meta.url)
  const entries = new Map()
  const ignored = () => ({ dispose() {} })
  let onSave,
    autoSync = true
  const mock = {
    workspace: {
      isTrusted: false,
      workspaceFolders: [rootFolder],
      getWorkspaceFolder: () => rootFolder,
      getConfiguration: () => ({ get: () => autoSync }),
      onDidSaveTextDocument(fn) {
        onSave = fn
        return ignored()
      },
      onDidChangeWorkspaceFolders: ignored,
      createFileSystemWatcher: () => ({ onDidCreate: ignored, onDidDelete: ignored, dispose() {} })
    },
    languages: new Proxy({}, { get: () => ignored }),
    window: { createOutputChannel: () => ({ appendLine() {}, dispose() {} }) },
    commands: {
      registerCommand(id, callback) {
        entries.set(id, callback)
        return ignored()
      }
    }
  }
  const api = {}
  new vm.Script(readFileSync('providers.cjs', 'utf8')).runInNewContext({
    exports: api,
    require: (name) => (name === 'vscode' ? mock : req(name)),
    process,
    setTimeout,
    clearTimeout
  })
  const subscriptions = []
  const open = () => api.install({ subscriptions })
  t.after(() => subscriptions.forEach((item) => item.dispose()))
  const calls = () => readFileSync(join(root, 'calls.txt'), 'utf8')
  await open()
  assert.throws(calls, /ENOENT/)
  mock.workspace.isTrusted = true
  await open()
  assert.equal(calls(), 'sync\n')
  const save = (path) => onSave({ uri: { scheme: 'file', fsPath: join(root, path) } })
  save('App.d.frame.ts')
  save('node_modules/dep/App.tsx')
  await new Promise((r) => setTimeout(r, 520))
  assert.equal(calls(), 'sync\n')
  save('App.tsx')
  save('App.frame')
  for (let i = 0; i < 60 && calls() === 'sync\n'; i++) await new Promise((r) => setTimeout(r, 100))
  assert.equal(calls(), 'sync\nsync\n')
  autoSync = false
  await open()
  assert.equal(calls(), 'sync\nsync\n')
  await entries.get('frame.sync')()
  assert.equal(calls(), 'sync\nsync\nsync\n')
  assert.deepEqual([...entries.keys()].sort(), ['frame.goToSource', 'frame.renameProp', 'frame.sync'])
})
