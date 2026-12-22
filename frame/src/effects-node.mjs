// A deliberately small source language. Lower the checked expression to data,
// never copy user JS into the bundle or load a second copy at runtime.
import { createRequire } from 'node:module'
import { fail } from './parser.mjs'
const require = createRequire(import.meta.url)

export function checkLocalFunction(f, file, read) {
  const { specifier, exportName } = f.js
  function reject(reason) {
    fail(
      f,
      'Cannot verify ' + exportName + ' as pure. ' + reason,
      'E1903',
      'Use a Frame helper or move this call to an action. Only use assume pure after reviewing the implementation and module initialization.'
    )
  }
  if (!specifier.startsWith('./') || !specifier.endsWith('.mjs')) reject('Expected a local .mjs file.')
  if (![f.result, ...f.params.map((p) => p.type)].every((t) => ['Int', 'String', 'Bool'].includes(t)))
    reject('Only primitive signatures are supported.')
  const path = file.slice(0, file.lastIndexOf('/') + 1) + specifier.slice(2)
  let source
  try {
    source = read(path)
  } catch (e) {
    reject(e.message)
  }
  if (source == null || source.length > 65536) reject('Expected a readable module up to 64 KiB.')
  const ts = require('../vendor/typescript/lib/typescript.js')
  const sf = ts.createSourceFile(path, source, ts.ScriptTarget.ES2022, true, ts.ScriptKind.JS)
  const K = ts.SyntaxKind
  if (sf.parseDiagnostics.length) reject('The implementation has syntax errors.')
  const decl = sf.statements[0]
  if (
    sf.statements.length !== 1 ||
    !decl ||
    !ts.isFunctionDeclaration(decl) ||
    decl.name?.text !== exportName ||
    decl.modifiers?.length !== 1 ||
    decl.modifiers[0].kind !== K.ExportKeyword ||
    decl.asteriskToken ||
    decl.type ||
    decl.typeParameters ||
    !decl.body
  )
    reject('The module must contain just this named synchronous function declaration.')
  const params = decl.parameters.map((p) => {
    if (
      !ts.isIdentifier(p.name) ||
      p.dotDotDotToken ||
      p.initializer ||
      p.questionToken ||
      p.modifiers ||
      p.type ||
      ['this', 'arguments', 'eval'].includes(p.name.text)
    )
      reject('Expected simple required parameters.')
    return p.name.text
  })
  if (params.length !== f.params.length || new Set(params).size !== params.length)
    reject('The parameter list does not match the import.')
  const stmt = decl.body.statements[0]
  if (decl.body.statements.length !== 1 || !ts.isReturnStatement(stmt) || !stmt.expression)
    reject('Expected one return statement.')
  let remaining = 128
  function lower(n, depth = 0) {
    if (depth > 32 || --remaining < 0) reject('This expression exceeds the checked subset limits.')
    const sub = (x) => lower(x, depth + 1)
    if (ts.isParenthesizedExpression(n)) return sub(n.expression)
    if (ts.isIdentifier(n) && params.includes(n.text)) return ['arg', params.indexOf(n.text)]
    if (ts.isStringLiteral(n)) return ['literal', n.text]
    if (ts.isNumericLiteral(n) && Number.isSafeInteger(Number(n.text)))
      return ['literal', Number(n.text)]
    if ([K.TrueKeyword, K.FalseKeyword].includes(n.kind)) return ['literal', n.kind === K.TrueKeyword]
    if (ts.isConditionalExpression(n)) return ['if', sub(n.condition), sub(n.whenTrue), sub(n.whenFalse)]
    if (ts.isBinaryExpression(n)) {
      const op = ts.tokenToString(n.operatorToken.kind)
      if (['+', '-', '*', '===', '!==', '<', '>', '<=', '>='].includes(op))
        return [op, sub(n.left), sub(n.right)]
    }
    reject(
      'Unsupported expression at line ' +
        (sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1) +
        '. Calls, property access, globals and writes are outside the checked subset.'
    )
  }
  return lower(stmt.expression)
}
