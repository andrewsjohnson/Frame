import { basename, dirname, resolve } from 'node:path'
import { realpathSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { openProject } from '../src/project-node.mjs'
import {
  createProjectCompiler,
  projectFileIR,
  projectLocation,
  externalImports
} from '../src/project.mjs'
import { complete, issueAt } from '../src/editor.mjs'
import { declarationResolver } from '../src/typescript-node.mjs'
import { editorCache } from './editor-cache.mjs'
import { indexLocals, canRename } from './local-symbols.mjs'
import { impactHover } from '../src/render-insights.mjs'
import { formatFrame } from '../src/format.mjs'
import { parseTests } from '../src/test-syntax.mjs'
import { FrameError } from '../src/parser.mjs'

// Frame offsets and LSP's default character positions both count UTF-16 units.
function coordinates(source) {
  const starts = [0]
  for (let i = 0; i < source.length; i++) if (source[i] === '\n') starts.push(i + 1)
  function position(offset) {
    offset = Math.min(source.length, Math.max(0, offset))
    let lo = 0,
      hi = starts.length
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1
      if (starts[mid] <= offset) lo = mid
      else hi = mid
    }
    return { line: lo, character: offset - starts[lo] }
  }
  function offset({ line, character }) {
    if (line < 0 || line >= starts.length) return source.length
    const end = starts[line + 1] === undefined ? source.length : starts[line + 1] - 1
    return Math.min(starts[line] + Math.max(0, character), end)
  }
  return { offset, range: (a, b) => ({ start: position(a), end: position(b) }) }
}

const describe = (name, fn) =>
  name + '(' + fn.params.map((p) => p.name + ': ' + p.type).join(', ') + ') → ' + fn.result
const kinds = {
  function: 3,
  keyword: 14,
  component: 7,
  field: 5,
  state: 6,
  action: 2,
  record: 22,
  argument: 5,
  local: 6
}
const uriFor = (path) => pathToFileURL(path).href
const groups = ['functions', 'components', 'records', 'unions', 'models', 'sources']
function wordAt(text, caret) {
  let a = caret,
    b = caret
  while (a && /\w/.test(text[a - 1])) a--
  while (b < text.length && /\w/.test(text[b])) b++
  return { a, b, name: text.slice(a, b) }
}
function analyze(doc, buffers) {
  const { path, text } = doc
  doc.coord = coordinates(text)
  doc.locals = null
  doc.fixes = []
  doc.entry = basename(path)
  doc.project = null
  doc.ir = null
  doc.view = null
  doc.imports = new Map()
  try {
    if (doc.test) {
      parseTests(text)
      return []
    }
    const project = (doc.project = openProject(path, doc.compiler, {
      buffers,
      resolver: doc.resolver
    }))
    const ir = (doc.ir = project.compile({ wasm: false, library: true, editor: doc.cache }))
    doc.view = projectFileIR(ir, doc.entry)
    return []
  } catch (error) {
    return [error, ...(error.additional ?? [])].map((e) => {
      const other = e.file && e.file !== doc.entry
      let message = e.message
      let issue
      if (other) {
        const source = doc.project?.sources.get(e.file)
        const line = source ? coordinates(source).range(e.at, e.at).start.line + 1 : null
        message = e.file + (line ? ':' + line : '') + ' · ' + message
      } else if (e instanceof FrameError && !doc.test) {
        try {
          issue = issueAt(e, text, doc.view)
        } catch {
          // A failed completion probe must not suppress a compiler error.
        }
      }
      const at = other ? Math.max(0, text.indexOf('import')) : (issue?.at ?? e.at ?? 0)
      const end = issue?.end ?? at + (text.slice(at).match(/^\w+|^./)?.[0].length ?? 0)
      const diagnostic = {
        source: 'Frame',
        severity: 1,
        code: e.code ?? 'Frame',
        message: message + (e.hint ? '\n' + e.hint : ''),
        range: doc.coord.range(at, end)
      }
      if (issue?.fix) doc.fixes.push({ at, end, diagnostic, ...issue.fix })
      return diagnostic
    })
  } finally {
    if (doc.project && !doc.ir && !doc.project.types.bindings.has(doc.entry)) {
      try {
        doc.project.types.resolve(doc.entry, externalImports(text, doc.entry))
      } catch {
        /* Preserve the compiler's primary diagnostic. */
      }
    }
    doc.imports = doc.project?.types.bindings.get(doc.entry) ?? new Map()
    // A partially typed call can fail checking after its imports resolved.
    if (!doc.view && doc.imports.size)
      doc.view = {
        functions: [...doc.imports].map(([name, info]) => ({
          name,
          params: info.params,
          result: info.result,
          at: -1
        }))
      }
  }
}
function importItems(doc, caret) {
  const { text, coord } = doc
  const start = text.slice(0, caret).match(/\bimport\s*\{((?:[^{}]|!\s*\{[^{}]*\})*)$/)
  const end = text.slice(caret).match(/^(?:[^{}]|!\s*\{[^{}]*\})*\}\s*from\s*"([^"\n]+)"/)
  if (!start || !end || !doc.project) return null
  const table = doc.project.types.lookup(doc.entry, end[1])
  if (!table) return null
  const { a, b } = wordAt(text, caret)
  const seen = start[1]
    .replace(/!\s*\{[^{}]*\}/g, '')
    .split(',')
    .slice(0, -1)
    .map((item) => item.trim().split(/\s+/)[0])
  const items = []
  for (const [name, info] of table)
    if (!info.reason && !seen.includes(name) && name.startsWith(text.slice(a, caret)))
      items.push({
        label: name,
        kind: 3,
        detail: describe(name, info) + (info.async ? ' · Promise · action only' : ' · effects unknown'),
        textEdit: { range: coord.range(a, b), newText: name }
      })
  return items
}
function symbol(doc, name) {
  const js = doc.imports.get(name)
  if (js)
    return {
      signature:
        describe(name, js) +
        '\n' +
        js.specifier +
        (js.async ? ' · Promise' : '') +
        '\n' +
        (js.evidence === 'checked'
          ? doc.ir
            ? 'Checked local expression'
            : 'Purity check requested'
          : js.evidence === 'assumed'
            ? 'Assumed pure, including module startup'
            : js.evidence === 'declared'
              ? 'Declared effects ' + js.effects.join(', ') + ' · action only'
              : 'Unknown effects · action requires Foreign') +
        (js.optional ? ' · uses default optional arguments' : ''),
      location: { uri: uriFor(js.definition.path), range: js.definition.range }
    }
  const ir = doc.ir
  if (!ir) return null
  const id = ir.project?.files.find((f) => f.file === doc.entry)?.symbols[name] ?? name
  for (const group of groups) {
    const def = ir[group].find((d) => d.name === id)
    if (!def) continue
    const { file = doc.entry, at } = projectLocation(ir, def.at)
    const src = doc.project.sources.get(file)
    const local = doc.view[group].find((d) => d.name === name)
    if (!local || !src) continue
    const signature =
      local.params && local.result
        ? describe(name, local) +
          (local.failureType ? ' throws ' + local.failureType : '') +
          (local.hostEffects ? ' !{' + local.hostEffects.join(', ') + '}' : '') +
          (local.callbackEffects?.length ? ' · effects of ' + local.callbackEffects.join(', ') : '')
        : name +
          (local.params ? '(' + local.params.map((p) => p.name + ': ' + p.type).join(', ') + ')' : '')
    return {
      signature,
      location: { uri: uriFor(resolve(dirname(doc.path), file)), range: coordinates(src).range(at, at) }
    }
  }
  return null
}
function localSymbol(doc, position) {
  if (!doc.ir || !position) return
  doc.locals ??= indexLocals(doc.text, doc.view)
  return doc.locals.get(wordAt(doc.text, doc.coord.offset(position)).a)
}

function localInfo(doc, binding) {
  const { name, at, kind, component, type } = binding
  const file = doc.ir.project?.files.find((f) => f.file === doc.entry)
  const impact = component && impactHover(doc.ir, file?.symbols[component] ?? component, name)
  return {
    signature: kind + ' ' + name + (type ? ': ' + type : '') + (impact ? '\n' + impact : ''),
    location: { uri: doc.uri, range: doc.coord.range(at, at + name.length) }
  }
}

// Validate the entire proposed rename in a private overlay. Require the
// new binding to capture exactly the old references, including occurrences
// in interpolations and the value side of same-name argument shorthand.
function rename(doc, binding, newName, buffers) {
  if (!/^[A-Za-z_]\w*$/.test(newName)) throw Error('Use a valid Frame identifier.')
  const refs = [...binding.refs].sort((a, b) => a.at - b.at)
  const edits = [],
    expected = []
  let cursor = 0,
    text = ''
  for (const { at, end, short } of refs) {
    const pos = short ?? at
    const prefix = short ? ' ' : ''
    text += doc.text.slice(cursor, pos) + prefix
    expected.push(text.length)
    text += newName
    cursor = short ?? end
    edits.push({ range: doc.coord.range(pos, cursor), newText: prefix + newName })
  }
  text += doc.text.slice(cursor)
  const overlay = new Map(buffers).set(doc.path, text)
  const ir = openProject(doc.path, undefined, { buffers: overlay }).compile({
    library: true,
    wasm: false
  })
  const next = indexLocals(text, projectFileIR(ir, doc.entry))
  const target = next.get(expected[0])?.binding
  if (
    !target ||
    target.name !== newName ||
    target.kind !== binding.kind ||
    target.refs.length !== expected.length ||
    expected.some((at) => next.get(at)?.binding !== target)
  )
    throw Error('This name would capture another reference or change its meaning.')
  return edits
}

function request(doc, method, position, snippets) {
  const { text, coord } = doc
  const caret = coord.offset(position)
  if (method === 'textDocument/hover' || method === 'textDocument/definition') {
    const { a, b, name } = wordAt(text, caret)
    const ref = localSymbol(doc, position)
    const info = ref ? localInfo(doc, ref.binding) : symbol(doc, name)
    if (!info) return null
    if (method === 'textDocument/definition') return info.location
    return { contents: { kind: 'plaintext', value: info.signature }, range: coord.range(a, b) }
  }
  if (method === 'textDocument/completion') {
    const items = importItems(doc, caret)
    if (items) return items
  }
  const result = complete(text, caret, { ir: doc.view, explicit: true })
  if (method === 'textDocument/signatureHelp') {
    if (!result.signature) return null
    const signatures = result.signature.split('  |  ').map((label) => ({
      label,
      parameters: [...label.matchAll(/\b(\w+)\s*:/g)].map((m) => ({ label: m[1] }))
    }))
    const activeParameter = Math.max(
      0,
      signatures[0].parameters.findIndex((p) => p.label === result.parameter)
    )
    return { signatures, activeSignature: 0, activeParameter }
  }
  return result.items.map((item, index) => {
    let newText = item.text
    const [a, b] = item.select
    const useSnippet = snippets && a < newText.length
    if (useSnippet) {
      const escape = (s) => s.replace(/[\\$}]/g, '\\$&')
      newText =
        escape(newText.slice(0, a)) +
        (a === b ? '$0' : '${1:' + escape(newText.slice(a, b)) + '}') +
        escape(newText.slice(b))
    }
    return {
      label: item.name,
      kind: kinds[item.kind] ?? 1,
      detail: item.detail,
      sortText: String(index).padStart(5, '0'),
      insertTextFormat: useSnippet ? 2 : 1,
      textEdit: { range: coord.range(result.from, result.to), newText }
    }
  })
}

export function languageServer(send, exit, version) {
  const docs = new Map(),
    buffers = new Map()
  let initialized = false,
    closing = false,
    snippets = false,
    documentChanges = false
  const edit = (doc, edits) =>
    documentChanges
      ? { documentChanges: [{ textDocument: { uri: doc.uri, version: doc.version }, edits }] }
      : { changes: { [doc.uri]: edits } }
  function publish(doc, diagnostics) {
    send({
      method: 'textDocument/publishDiagnostics',
      params: { uri: doc.uri, version: doc.version, diagnostics }
    })
  }
  function refresh(...changes) {
    for (const doc of docs.values())
      if (
        !changes.length ||
        changes.some(
          (path) =>
            doc.path === path ||
            doc.project?.paths.has(path) ||
            doc.resolver.dependencies.has(path) ||
            doc.resolver.watched.has(path)
        )
      )
        publish(doc, analyze(doc, buffers))
  }
  function handle({ method, id, params = {} }) {
    const reply = (result) => send({ id, result })
    const reject = (code, message) => {
      if (id !== undefined) send({ id, error: { code, message } })
    }
    if (method === 'exit') return exit(closing ? 0 : 1)
    if (closing) return reject(-32600, 'Server is shutting down')
    if (method === 'initialize') {
      initialized = true
      documentChanges = !!params.capabilities?.workspace?.workspaceEdit?.documentChanges
      snippets = !!params.capabilities?.textDocument?.completion?.completionItem?.snippetSupport
      return reply({
        serverInfo: { name: 'Frame', version },
        capabilities: {
          textDocumentSync: { openClose: true, change: 1, save: true },
          completionProvider: { triggerCharacters: ['.', '(', ','] },
          hoverProvider: true,
          definitionProvider: true,
          referencesProvider: true,
          renameProvider: { prepareProvider: true },
          codeActionProvider: { codeActionKinds: ['quickfix'] },
          documentFormattingProvider: true,
          signatureHelpProvider: { triggerCharacters: ['(', ','] }
        }
      })
    }
    if (!initialized) return reject(-32002, 'Server is not initialized')
    if (method === 'shutdown') {
      closing = true
      return reply(null)
    }
    if (method === 'workspace/didChangeWatchedFiles') {
      const paths = (params.changes ?? [])
        .filter((c) => c.uri.startsWith('file:'))
        .map((c) => resolve(fileURLToPath(c.uri)))
      return refresh(...paths)
    }
    const input = params.textDocument,
      uri = input?.uri
    const doc = docs.get(uri)
    if (method === 'textDocument/didOpen') {
      if (!uri?.startsWith('file:') || !uri.endsWith('.frame')) return
      const raw = fileURLToPath(uri)
      const path = resolve(realpathSync(dirname(raw)), basename(raw))
      docs.set(uri, {
        uri,
        path,
        test: path.endsWith('.test.frame'),
        text: input.text,
        version: input.version,
        compiler: createProjectCompiler(),
        cache: editorCache(),
        resolver: declarationResolver(dirname(path), { incremental: true })
      })
      buffers.set(path, input.text)
      return refresh(path)
    }
    if (method === 'textDocument/didChange' && doc) {
      const change = params.contentChanges?.at(-1)
      if (!change || change.range || input.version <= doc.version) return
      doc.text = change.text
      doc.version = input.version
      buffers.set(doc.path, doc.text)
      return refresh(doc.path)
    }
    if (method === 'textDocument/didSave' && doc) return refresh(doc.path)
    if (method === 'textDocument/didClose' && doc) {
      docs.delete(uri)
      buffers.delete(doc.path)
      publish(doc, [])
      return refresh(doc.path)
    }
    if (method === 'textDocument/codeAction') {
      if (!doc || (params.context?.only && !params.context.only.includes('quickfix'))) return reply([])
      const begin = doc.coord.offset(params.range.start),
        finish = doc.coord.offset(params.range.end)
      return reply(
        doc.fixes
          .filter(({ at, end }) => end >= begin && at <= finish)
          .map(({ label, diagnostic, text }) => ({
            title: label,
            kind: 'quickfix',
            diagnostics: [diagnostic],
            edit: edit(doc, [{ range: diagnostic.range, newText: text }])
          }))
      )
    }
    if (
      ['textDocument/references', 'textDocument/prepareRename', 'textDocument/rename'].includes(method)
    ) {
      const ref = doc && localSymbol(doc, params.position)
      if (!ref) return reply(null)
      const { binding } = ref
      if (method === 'textDocument/references') {
        return reply(
          binding.refs
            .filter((r) => params.context?.includeDeclaration || r.at !== binding.at)
            .map(({ at, end }) => ({ uri: doc.uri, range: doc.coord.range(at, end) }))
        )
      }
      if (!canRename(binding)) return reply(null)
      if (method === 'textDocument/prepareRename')
        return reply({ range: doc.coord.range(ref.at, ref.end), placeholder: binding.name })
      try {
        return reply(edit(doc, rename(doc, binding, params.newName, buffers)))
      } catch (e) {
        return reject(-32803, e.message)
      }
    }
    if (method === 'textDocument/formatting') {
      if (!doc) return reply(null)
      const { insertSpaces = true, tabSize = 4 } = params.options ?? {}
      try {
        const newText = formatFrame(doc.text, { test: doc.test, indent: insertSpaces ? tabSize : '\t' })
        return reply(
          newText === doc.text ? [] : [{ newText, range: doc.coord.range(0, doc.text.length) }]
        )
      } catch (error) {
        if (error instanceof FrameError) return reject(-32803, error.format(doc.text, doc.entry))
        if (error instanceof RangeError) return reject(-32602, error.message)
        throw error
      }
    }
    if (
      [
        'textDocument/completion',
        'textDocument/hover',
        'textDocument/definition',
        'textDocument/signatureHelp'
      ].includes(method)
    )
      return reply(doc && !doc.test ? request(doc, method, params.position, snippets) : null)
    return reject(-32601, 'Unsupported method')
  }
  return (message) => {
    try {
      handle(message)
    } catch (e) {
      if (message.id !== undefined) send({ id: message.id, error: { code: -32603, message: e.message } })
      else send({ method: 'window/logMessage', params: { type: 1, message: e.message } })
    }
  }
}

// Frame JSON-RPC messages by byte length. Input chunks may split a UTF-8
// character, a header, or contain several complete messages.
export function serveLSP(version) {
  function send(message) {
    const body = Buffer.from(JSON.stringify({ jsonrpc: '2.0', ...message }))
    process.stdout.write('Content-Length: ' + body.length + '\r\n\r\n')
    process.stdout.write(body)
  }
  let done = false
  function exit(code) {
    done = true
    process.exitCode = code
    process.stdin.pause()
  }
  const dispatch = languageServer(send, exit, version)
  let pending = Buffer.alloc(0)
  process.stdin.on('data', (chunk) => {
    pending = Buffer.concat([pending, chunk])
    while (!done) {
      const end = pending.indexOf('\r\n\r\n')
      if (end < 0) {
        if (pending.length > 8192) exit(1)
        return
      }
      const length = Number(
        pending
          .subarray(0, end)
          .toString('ascii')
          .match(/^Content-Length:\s*(\d+)\s*$/im)?.[1]
      )
      if (!Number.isSafeInteger(length) || length > 8 * 1024 * 1024) return exit(1)
      const next = end + 4 + length
      if (pending.length < next) return
      const body = pending.subarray(end + 4, next)
      pending = pending.subarray(next)
      try {
        dispatch(JSON.parse(body.toString('utf8')))
      } catch {
        send({ id: null, error: { code: -32700, message: 'Invalid JSON' } })
      }
    }
  })
}
