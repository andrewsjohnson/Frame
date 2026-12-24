// Runs inside the actual extension host against a disposable, installed starter.
const vscode = require('vscode')
const assert = require('node:assert/strict')
const { readFileSync, existsSync, writeFileSync } = require('node:fs')
const { join, basename } = require('node:path')
const { setTimeout: wait } = require('node:timers/promises')

async function until(message, work) {
  const end = Date.now() + 30000
  let last
  do {
    try {
      const result = await work()
      if (result) return result
    } catch (error) {
      last = error
    }
    await wait(300)
  } while (Date.now() < end)
  throw last ?? Error('Timeout: ' + message)
}

exports.run = async function () {
  const root = vscode.workspace.workspaceFolders[0].uri.fsPath
  assert.ok(existsSync(join(root, '.frame-editor-fixture')), 'Only run in a disposable starter')
  assert.ok(vscode.workspace.isTrusted)
  const ext = vscode.extensions.getExtension('frame-local.frame-language')
  assert.ok(ext)
  const open = (file) => vscode.workspace.openTextDocument(vscode.Uri.file(join(root, file)))
  const command = (name, doc, pos, ...args) =>
    vscode.commands.executeCommand('vscode.execute' + name + 'Provider', doc.uri, pos, ...args)
  const source = await open('main.tsx')
  await vscode.window.showTextDocument(source)
  const at = (doc, fragment, move = 1) => {
    const offset = doc.getText().indexOf(fragment)
    assert.ok(offset >= 0, fragment)
    return doc.positionAt(offset + move)
  }
  const component = at(source, '<Counter', 2)
  const input = at(source, 'initial=')
  const generated = join(root, 'App.d.frame.ts')
  await until(
    'auto-activation and sync without opening App.frame',
    () => ext.isActive && existsSync(generated)
  )
  assert.match(readFileSync(generated, 'utf8'), /readonly initial\?: number/)
  console.log('PASS initial sync', vscode.version, ext.packageJSON.version)
  const names = (items) => items.map((item) => basename((item.uri ?? item.targetUri).fsPath))
  for (const [cursor, word] of [
    [component, 'Counter'],
    [input, 'initial']
  ]) {
    const definitions = await command('Definition', source, cursor)
    console.log('Frame definitions', word, names(definitions).join(', '))
    const frame = definitions.find((item) => names([item])[0] === 'App.frame')
    assert.ok(frame, word + ' should link to Frame')
    const doc = await open('App.frame')
    assert.equal(doc.getText(frame.range ?? frame.targetSelectionRange), word)
  }
  const tsxEditor = await vscode.window.showTextDocument(source)
  tsxEditor.selection = new vscode.Selection(input, input)
  await vscode.commands.executeCommand('frame.goToSource')
  const jumped = vscode.window.activeTextEditor
  assert.equal(basename(jumped.document.fileName), 'App.frame')
  assert.equal(
    jumped.document.offsetAt(jumped.selection.active),
    jumped.document.getText().indexOf('initial:')
  )
  console.log('PASS direct jump to input declaration')
  await vscode.window.showTextDocument(source)
  const hover = await command('Hover', source, component)
  const docs = hover
    .flatMap((h) => h.contents.map((m) => (typeof m === 'string' ? m : m.value)))
    .join(' ')
    .replaceAll('&nbsp;', ' ')
    .replace(/\s+/g, ' ')
  console.log('PASS hover response', docs.slice(0, 180))
  assert.ok(docs.includes('A small readout with a variable step'), docs.slice(0, 480))
  const refs = await command('Reference', source, input)
  const uses = names(refs)
  console.log('Frame references', uses.join(', '))
  assert.ok(
    uses.includes('App.frame') && uses.includes('main.tsx') && uses.includes('Counter.test.frame')
  )
  const blank = await open('Search.tsx')
  await vscode.window.showTextDocument(blank)
  const items = await command('CompletionItem', blank, at(blank, '<Cou', 4))
  const candidate = items.items.find(
    (item) =>
      item.label === 'Counter' &&
      item.additionalTextEdits?.some((edit) => edit.newText.includes('./App.frame'))
  )
  assert.ok(candidate, 'complete with import')
  console.log('PASS definitions, documentation, references and auto-import')
  const doc = await open('App.frame')
  await vscode.window.showTextDocument(doc)
  assert.equal(doc.languageId, 'frame')
  const rename = await command('DocumentRename', doc, at(doc, 'initial:'), 'starting')
  assert.ok(rename, 'rename provider')
  const edited = rename.entries().map(([uri]) => basename(uri.fsPath))
  assert.deepEqual(edited.sort(), ['App.frame', 'Counter.test.frame', 'main.tsx'])
  assert.ok(await vscode.workspace.applyEdit(rename))
  assert.ok(source.getText().includes('<Counter starting={0}'))
  assert.ok(doc.getText().includes('state count = starting'))
  assert.ok((await open('tests/Counter.test.frame')).getText().includes('starting: 7'))
  await vscode.workspace.saveAll(false)
  await until('declaration refresh after rename', () =>
    readFileSync(generated, 'utf8').includes('readonly starting?: number')
  )
  console.log('PASS project rename and declaration refresh')

  // Verify LSP providers and the project provider can coexist. The fixture
  // lives exclusively inside the temporary, trusted copy of the starter.
  const scratch = [
    'component Scratch() {',
    '    state count = 0',
    '    action bump() { let next = count + 1 edit { count = next } }',
    '    view { Title("Total {count}") Button("Add", onPress: bump) }',
    '}'
  ].join('\n')
  writeFileSync(join(root, 'Scratch.frame'), scratch, { flag: 'wx' })
  const local = await open('Scratch.frame')
  await vscode.window.showTextDocument(local)
  await until('state hover with production update impact', async () => {
    const hover = await command('Hover', local, at(local, '{count}', 2))
    return hover.some((h) =>
      h.contents.some((m) => (m.value ?? m).replaceAll('&nbsp;', ' ').includes('Update impact'))
    )
  })
  const delta = await command('DocumentRename', local, at(local, 'next = count'), 'value')
  assert.ok(delta, 'local rename')
  assert.deepEqual(
    delta.entries().map(([uri]) => basename(uri.fsPath)),
    ['Scratch.frame']
  )
  assert.ok(await vscode.workspace.applyEdit(delta))
  assert.equal(local.getText(), scratch.replaceAll('next', 'value'))
  console.log('PASS local rename and state update impact')
}
