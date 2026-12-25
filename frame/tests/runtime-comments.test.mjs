import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import ts from '../vendor/typescript/lib/typescript.js'
import { compile } from '../src/check.mjs'
import { emitHTML, emitReact, runtimeFiles, withoutCommentLines } from '../src/web.mjs'

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8')
// Every token of a file as the parser sees it, with the text of each string,
// template and regular expression. Comments are not tokens.
function tokens(name, text) {
  const file = ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS)
  assert.deepEqual(file.parseDiagnostics, [], name)
  const found = []
  const visit = (node) => {
    const children = node.getChildren(file)
    if (children.length) children.forEach(visit)
    else if (node.kind !== ts.SyntaxKind.EndOfFileToken) found.push(node.kind + ' ' + node.getText(file))
  }
  visit(file)
  return found
}

test('leaving out comment lines changes no code in any runtime file', () => {
  let before = 0,
    after = 0
  for (const name of runtimeFiles) {
    const text = read('../src/' + name + '.mjs')
    const bare = withoutCommentLines(text)
    assert.deepEqual(tokens(name, bare), tokens(name, text), name)
    assert.doesNotMatch(bare, /^\s*\/\//m)
    before += text.length
    after += bare.length
  }
  // The files are commented for readers. If that stops being true, look again.
  assert.ok(after < before * 0.95, 'Expected comment lines to be at least a twentieth of the runtime')
})

test('a line that only looks like a comment inside a template would be caught', () => {
  const text = 'const css = `a {\n  // not a comment\n}`\n// a comment\nconst x = 1\n'
  assert.deepEqual(
    tokens('ok', withoutCommentLines('// note\nconst x = 1\n')),
    tokens('ok', 'const x = 1\n')
  )
  assert.notDeepEqual(tokens('bad', withoutCommentLines(text)), tokens('bad', text))
})

test('generated modules carry the runtime without its comment lines', () => {
  const ir = compile(read('../examples/Counter.frame'))
  const full = compile(read('../examples/Search.frame'))
  for (const [name, text] of [
    ['local module', emitReact(ir)],
    ['full module', emitReact(full)],
    ['page', emitHTML(ir)]
  ]) {
    // The page keeps the license notice of the React it embeds, which is a block comment.
    assert.doesNotMatch(text, /^\s*\/\/ /m, name)
    assert.match(text, /function /, name)
  }
  // The same module with the comments put back is much larger once compressed.
  const size = (text) => gzipSync(text, { level: 9 }).length
  assert.ok(
    size(emitReact(full)) < 44 * 1024,
    'A full module is ' + size(emitReact(full)) + ' bytes of gzip'
  )
})
