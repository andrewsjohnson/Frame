const vscode = require('vscode')
const { Worker } = require('node:worker_threads')
const { execFile } = require('node:child_process')
const { existsSync, readFileSync } = require('node:fs')
const { join, relative, sep } = require('node:path')
const scriptLanguages = ['typescriptreact', 'javascriptreact', 'typescript', 'javascript']
const scripts = scriptLanguages.map((language) => ({ scheme: 'file', language }))
const sources = [...scripts, { scheme: 'file', language: 'frame' }]
const point = (p) => new vscode.Position(p.line, p.character)
const range = (r) => new vscode.Range(point(r.start), point(r.end))
const location = (r) => new vscode.Location(vscode.Uri.file(r.file), range(r))

function bridge(context) {
  let serial = 0,
    worker
  const pending = new Map()
  function stop(reason) {
    for (const done of pending.values()) done({ error: reason })
    pending.clear()
    worker = undefined
  }
  context.subscriptions.push({
    dispose() {
      worker?.terminate()
    }
  })
  return (request, token) =>
    new Promise((resolve, reject) => {
      if (!worker) {
        worker = new Worker(context.asAbsolutePath('dist/tools/bridge.mjs'), { execArgv: [] })
        const active = worker
        worker.on('message', (m) => pending.get(m.id)?.(m))
        worker.on('error', (error) => {
          if (worker === active) stop(error.message)
        })
        worker.on('exit', () => {
          if (worker === active) stop('Frame editor service stopped.')
        })
      }
      const id = ++serial
      const listener = token?.onCancellationRequested(() => pending.get(id)?.({ result: null }))
      pending.set(id, ({ result, error }) => {
        pending.delete(id)
        listener?.dispose()
        if (error) reject(Error(error))
        else resolve(result)
      })
      worker.postMessage({ id, request })
    })
}

function attachProviders(context) {
  const send = bridge(context)
  async function ask(op, doc, pos, token, extra = {}) {
    const folder = vscode.workspace.getWorkspaceFolder(doc.uri)
    if (!vscode.workspace.isTrusted || !folder || token?.isCancellationRequested) return
    const scriptsOnly = scriptLanguages.includes(doc.languageId)
    if (scriptsOnly && op !== 'completion' && !doc.getText().includes('.frame')) return
    const documents = vscode.workspace.textDocuments.filter(
      (d) =>
        d.uri.scheme === 'file' &&
        (d === doc || d.isDirty) &&
        (scriptLanguages.includes(d.languageId) || d.languageId === 'frame') &&
        vscode.workspace.getWorkspaceFolder(d.uri)?.uri.fsPath === folder.uri.fsPath
    )
    const versions = documents.map((d) => d.version)
    const changes = documents.map((d) => [d.uri.fsPath, d.getText()])
    const result = await send(
      {
        root: folder.uri.fsPath,
        path: doc.uri.fsPath,
        offset: doc.offsetAt(pos),
        op,
        changes,
        ...extra
      },
      token
    )
    if (token?.isCancellationRequested || documents.some((d, i) => d.version !== versions[i])) return
    return result
  }
  async function edits(doc, pos, newName, token) {
    const result = await ask('rename', doc, pos, token, { newName })
    if (!result) return
    // Read through VS Code to include dirty editors and guard a source file
    // that changed on disk while the worker was gathering the edit.
    const files = new Map()
    await Promise.all(
      [...new Set(result.map((r) => r.file))].map(async (file) => {
        files.set(file, await vscode.workspace.openTextDocument(vscode.Uri.file(file)))
      })
    )
    if (token?.isCancellationRequested) return
    const changes = new vscode.WorkspaceEdit()
    for (const r of result) {
      const target = files.get(r.file)
      if (target.getText(range(r)) !== r.expected) throw Error('A file changed. Retry the rename.')
      changes.replace(target.uri, range(r), r.insert)
    }
    return changes
  }
  const lang = vscode.languages
  context.subscriptions.push(
    lang.registerDefinitionProvider(scripts, {
      async provideDefinition(doc, pos, token) {
        const target = await ask('definition', doc, pos, token)
        return target ? location(target) : undefined
      }
    }),
    lang.registerHoverProvider(scripts, {
      async provideHover(doc, pos, token) {
        const info = await ask('hover', doc, pos, token)
        if (!info) return
        const message = new vscode.MarkdownString()
        message.appendCodeblock(info.signature, 'frame')
        if (info.detail) message.appendText('\n' + info.detail)
        if (info.docs) message.appendText('\n\n' + info.docs)
        // Let documentation wrap normally in a narrow hover.
        message.value = message.value.replaceAll('&nbsp;', ' ')
        return new vscode.Hover(message, range(info.range))
      }
    }),
    lang.registerReferenceProvider(sources, {
      async provideReferences(doc, pos, options, token) {
        return (
          await ask('references', doc, pos, token, { includeDeclaration: options.includeDeclaration })
        )?.map(location)
      }
    }),
    lang.registerRenameProvider(sources, {
      async prepareRename(doc, pos, token) {
        const info = await ask('prepare', doc, pos, token)
        if (info) return { range: range(info.range), placeholder: info.name }
      },
      provideRenameEdits: edits
    }),
    lang.registerCompletionItemProvider(
      scripts.slice(0, 2),
      {
        async provideCompletionItems(doc, pos, token) {
          if (!/<[A-Z]?\w*$/.test(doc.lineAt(pos).text.slice(0, pos.character))) return
          const result = await ask('completion', doc, pos, token)
          return result?.map((match) => {
            const item = new vscode.CompletionItem(match.name, vscode.CompletionItemKind.Class)
            item.detail = match.signature + ' · ' + match.path
            item.documentation = match.docs
            item.additionalTextEdits = [vscode.TextEdit.insert(point(match.at), match.insert)]
            return item
          })
        }
      },
      '<'
    ),
    vscode.commands.registerCommand('frame.goToSource', async () => {
      const editor = vscode.window.activeTextEditor
      if (!editor) return
      const target = await ask('definition', editor.document, editor.selection.active)
      if (!target)
        return vscode.window.showInformationMessage('Place the cursor on a Frame component or prop.')
      const start = point(target.start)
      await vscode.window.showTextDocument(vscode.Uri.file(target.file), {
        selection: new vscode.Range(start, start)
      })
    }),
    // An explicit command also works when another extension takes F2.
    vscode.commands.registerCommand('frame.renameProp', async () => {
      const editor = vscode.window.activeTextEditor
      if (!editor) return
      const doc = editor.document,
        pos = editor.selection.active,
        version = doc.version
      const info = await ask('prepare', doc, pos)
      if (!info)
        return vscode.window.showInformationMessage(
          'Place the cursor on a Frame data prop or a direct JSX attribute.'
        )
      const name = await vscode.window.showInputBox({
        prompt: 'Rename Frame input across the project',
        value: info.name
      })
      if (!name || name === info.name || doc.version !== version) return
      try {
        const changes = await edits(doc, pos, name)
        if (!changes || !(await vscode.workspace.applyEdit(changes)))
          throw Error('Files changed. Retry the rename.')
      } catch (error) {
        vscode.window.showErrorMessage(error.message)
      }
    })
  )
}

// Run the installed project CLI, never a global package or npm installer.
// Only a trusted local workspace with a Frame dependency participates.
function attachSync(context) {
  const log = vscode.window.createOutputChannel('Frame declarations')
  const scheduled = new Map()
  let closed = false
  function eligible(folder) {
    if (!vscode.workspace.isTrusted || folder.uri.scheme !== 'file') return
    const root = folder.uri.fsPath
    const cli = join(root, 'node_modules', 'frame-language', 'bin', 'frame.mjs')
    if (!existsSync(cli)) return
    try {
      const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
      if (
        ['dependencies', 'devDependencies', 'optionalDependencies'].some(
          (key) => manifest[key]?.['frame-language']
        )
      )
        return { root, cli }
    } catch {
      /* Incomplete package metadata is not an opt-in. */
    }
  }
  function run(folder, manual = false) {
    if (closed || !vscode.workspace.workspaceFolders?.some((f) => f.uri.fsPath === folder.uri.fsPath))
      return
    const project = eligible(folder)
    if (
      !project ||
      (!manual && !vscode.workspace.getConfiguration('frame', folder.uri).get('autoSync', true))
    )
      return
    const { root, cli } = project
    const state = scheduled.get(root) ?? {}
    scheduled.set(root, state)
    if (state.active) {
      state.pending = true
      return state.active
    }
    state.active = new Promise((resolve) => {
      state.task = execFile(
        process.execPath,
        [cli, 'sync'],
        {
          cwd: root,
          env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
          timeout: 60000,
          maxBuffer: 2 * 1024 * 1024
        },
        (error, out, err) => {
          if (!closed && error) log.appendLine(folder.name + ' · ' + (err || error.message))
          if (!closed && !error && out) log.appendLine(out.trim())
          state.active = undefined
          state.task = undefined
          if (state.pending && !closed) {
            state.pending = false
            resolve(run(folder))
          } else resolve()
        }
      )
    })
    return state.active
  }
  function changed(uri) {
    const folder = vscode.workspace.getWorkspaceFolder(uri)
    if (!folder || uri.scheme !== 'file' || closed) return
    const root = folder.uri.fsPath,
      path = relative(root, uri.fsPath)
    if (
      path
        .split(sep)
        .some(
          (part) =>
            part.startsWith('.') ||
            ['node_modules', 'dist', 'out', 'build', 'coverage', 'vendor'].includes(part)
        )
    )
      return
    if (
      path.endsWith('.d.frame.ts') ||
      !(
        /\.(?:frame|[cm]?[jt]sx?)$/.test(path) ||
        /(?:^|[\\/])(?:package|[jt]sconfig(?:\.[\w-]+)?)\.json$/.test(path)
      )
    )
      return
    const state = scheduled.get(root) ?? {}
    scheduled.set(root, state)
    clearTimeout(state.timer)
    state.timer = setTimeout(() => run(folder), 350)
  }
  const watcher = vscode.workspace.createFileSystemWatcher(
    '**/*.{frame,ts,tsx,js,jsx,mts,mjs,cts,cjs,json}'
  )
  const all = (manual) =>
    Promise.all((vscode.workspace.workspaceFolders ?? []).map((folder) => run(folder, manual)))
  context.subscriptions.push(
    log,
    watcher,
    watcher.onDidCreate(changed),
    watcher.onDidDelete(changed),
    vscode.workspace.onDidSaveTextDocument((doc) => changed(doc.uri)),
    vscode.workspace.onDidChangeWorkspaceFolders(() => all(false)),
    vscode.commands.registerCommand('frame.sync', () => all(true)),
    {
      dispose() {
        closed = true
        for (const state of scheduled.values()) {
          clearTimeout(state.timer)
          state.task?.kill()
        }
      }
    }
  )
  return all(false)
}

exports.install = function install(context) {
  attachProviders(context)
  return attachSync(context)
}
