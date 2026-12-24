const vscode = require('vscode')
const { LanguageClient, TransportKind } = require('vscode-languageclient/node')
let client

exports.activate = async function activate(context) {
  const watcher = vscode.workspace.createFileSystemWatcher(
    '**/{*.frame,*.mjs,*.d.ts,*.d.mts,*.d.cts,package.json}'
  )
  context.subscriptions.push(watcher)
  client = new LanguageClient(
    'frame',
    'Frame Language',
    { module: context.asAbsolutePath('dist/tools/server.mjs'), transport: TransportKind.stdio },
    { documentSelector: [{ scheme: 'file', language: 'frame' }], synchronize: { fileEvents: watcher } }
  )
  const ready = require('./providers.cjs').install(context)
  await Promise.all([client.start(), ready])
}
exports.deactivate = () => client?.stop()
