// Formatting uses the same parser as compilation. Keep every source token
// (including its spelling) and recover comments from the scanner's gaps.
import { FrameError, Parser, scan } from './parser.mjs'
import { parseModuleHeader } from './project.mjs'
import { parseTests } from './test-syntax.mjs'

class LayoutParser extends Parser {
  breaks = new Map()
  genericStarts = new Set()
  unary = new Set()
  grouped = new Set()
  inline = new Map()
  chain = null
  mark(at, lines = 1) {
    this.breaks.set(at, lines)
  }
  many(close, read, comma = false) {
    // Braced lists with optional commas include statements, match cases,
    // edit assignments, theme entries, record fields and nested views.
    if (close !== '}' || comma) return super.many(close, read, comma)
    return super.many(close, () => {
      this.mark(this.t.at)
      return read()
    })
  }
  component(...args) {
    const node = super.component(...args)
    for (const field of [...node.fields, ...node.owns]) this.mark(field.at)
    for (const action of node.actions) this.mark(action.at, 2)
    return node
  }
  views() {
    const last = this.ts[this.i - 1]
    if (last.v === 'view') this.mark(last.at, 2)
    return super.views()
  }
  generic(...args) {
    if (this.t.v === '<') this.genericStarts.add(this.t.at)
    return super.generic(...args)
  }
  typeName() {
    if (this.t.v === '(') this.grouped.add(this.t.at)
    else if (this.ts[this.i + 1]?.v === '<') this.genericStarts.add(this.ts[this.i + 1].at)
    return super.typeName()
  }
  // Value branches stay on one line when the whole chain fits.
  choosing(at) {
    const outer = this.chain
    this.chain = outer?.next === at ? outer : {}
    const node = super.choosing(at)
    this.chain = outer
    return node
  }
  branch() {
    const chain = this.chain
    this.inline.set(this.t.at, chain)
    this.chain = null
    const value = super.branch()
    this.chain = chain
    // The keyword after else continues this chain at the same indentation.
    if (this.t.v === 'else' && this.ts[this.i + 1]?.v === 'if') chain.next = this.ts[this.i + 1].at
    return value
  }
  atom() {
    if (this.t.v === '-' || this.t.v === '!') this.unary.add(this.t.at)
    return super.atom()
  }
  expr(...args) {
    if (this.t.v === '(') this.grouped.add(this.t.at)
    return super.expr(...args)
  }
}

function structure(source, test) {
  if (test) {
    const tree = parseTests(source)
    const breaks = new Map()
    for (const suite of tree.cases) {
      breaks.set(suite.at, 2)
      for (const step of suite.steps) breaks.set(step.at, 1)
    }
    return { tree, breaks }
  }
  // A standalone file might import a parent directory. Path validation
  // happens at link time, when the actual project root is known.
  const { body, imports, external, exports } = parseModuleHeader(source, 'input.frame', {
    syntaxOnly: true
  })
  const parser = new LayoutParser(body)
  const ast = parser.program(true)
  const exported = []
  for (const defs of Object.values(ast)) {
    if (!Array.isArray(defs)) continue
    for (const d of defs) {
      parser.mark(d.at, 2)
      if (exports.has(d.at)) exported.push(d.name)
    }
  }
  return {
    tree: { ast, imports, external, exported },
    breaks: parser.breaks,
    genericStarts: parser.genericStarts,
    unary: parser.unary,
    grouped: parser.grouped,
    inline: parser.inline,
    exports,
    body
  }
}

// Ignore only source coordinates in the parse trees. This also detects
// whitespace-sensitive changes, such as turning two tokens into a length.
const positions = new Set(['at', 'insert', 'end', 'valueAt', 'methodAt'])
const shape = (tree) => JSON.stringify(tree, (key, v) => (positions.has(key) ? undefined : v))
const noLeadingSpace = new Set([')', ']', ',', ':', '.', '..', '?'])
const noTrailingSpace = new Set(['(', '[', '.', '..'])

function spacing(a, b) {
  if (!a) return ''
  if (a.comment || b.comment) return ' '
  if (b.generic || (a.generic && a.v === '<')) return ''
  if (noLeadingSpace.has(b.v) || noTrailingSpace.has(a.v) || a.unary) return ''
  if (b.v === '}' && (a.v === '{' || b.effect)) return ''
  if ((a.effect && a.v === '{') || (b.v === '{' && a.v === '!')) return ''
  if (b.v === '(' && !b.grouped && (a.k === 'id' || a.generic || a.v === ')' || a.v === ']')) return ''
  if (a.k === 'int' && ['px', 'ms', 's', 'min', 'h'].includes(b.v) && a.at + a.v.length === b.at)
    return ''
  return ' '
}

function tokensWithComments(source, layout, test) {
  const out = []
  let end = 0,
    generic = 0
  function add(token) {
    const prev = out.at(-1)
    const gap = source.slice(end, token.at)
    if (token.comment) {
      token.trailing = !!prev && !gap.includes('\n')
      token.lines = token.trailing ? 0 : /\n\s*\n/.test(gap) ? 2 : 1
    } else {
      token.lines = layout.breaks.get(token.at) ?? 0
      if (layout.exports?.has(token.at)) token.lines = 0
      if (prev?.comment) {
        // A blank line after /// detaches a usage note from a component.
        // Preserve that distinction, including around standalone comments.
        if (!prev.trailing && token.lines > 1) {
          let i = out.length - 1
          while (i && out[i - 1].comment && !out[i - 1].trailing) i--
          out[i].lines = token.lines
        }
        token.lines = /\n\s*\n/.test(gap) ? 2 : prev.trailing ? Math.max(1, token.lines) : 1
      }
      if (token.v === '{' && prev?.v === '!') token.effect = true
      if (token.v === '!' || token.v === '-') token.unary = test || layout.unary?.has(token.at)
      if (token.v === '{') token.inline = layout.inline?.get(token.at)
      if (token.v === '(') token.grouped = layout.grouped?.has(token.at)
      // The comma in `for item, index in` joins two names. It does not end a line.
      if (token.v === ',') token.joins = out.at(-2)?.v === 'for'
    }
    end = token.at + token.v.length
    out.push(token)
  }
  const tokens = scan(source)
  for (let i = 0; i < tokens.length; i++) {
    let t = tokens[i]
    if (layout.body?.[t.at] === ' ') {
      if (t.v === 'import' && tokens[i + 1].v === '{') {
        t.moduleImport = true
        layout.breaks.set(t.at, 1)
      }
      if (t.v === 'export' && layout.exports.has(tokens[i + 1].at)) layout.breaks.set(t.at, 2)
    }
    const start = end
    for (const m of source.slice(start, t.at).matchAll(/\/\/[^\n]*/g)) {
      add({ at: start + m.index, v: m[0].replace(/\r$/, ''), comment: true })
    }
    if (t.k === 'end') break
    if (layout.genericStarts?.has(t.at)) {
      generic++
      t.generic = true
    } else if (generic && t.v.startsWith('>')) {
      // The parser splits >= when a generic ends next to an initializer.
      generic--
      if (t.v === '>=') {
        add({ ...t, v: '>', generic: true })
        t = { ...t, v: '=', at: t.at + 1 }
      } else t.generic = true
    }
    add(t)
  }
  return out
}

function groups(tokens) {
  const stack = [{ children: [] }]
  for (const [i, t] of tokens.entries()) {
    const prev = tokens[i - 1]
    if (['}', ')', ']'].includes(t.v)) {
      const group = stack.pop()
      t.effect = group.effect
      t.space = spacing(prev, t)
      group.close = t
      const body = group.children
      group.block =
        group.v === '{' && !group.effect && !group.imports && !group.inline && body.length > 0
      group.flat =
        group.block || body.some((child) => child.comment)
          ? Infinity
          : 2 + t.space.length + body.reduce((sum, c) => sum + c.space.length + c.flat, 0)
      continue
    }
    t.space = spacing(prev, t)
    stack.at(-1).children.push(t)
    if (['{', '(', '['].includes(t.v)) {
      t.children = []
      t.imports = prev?.moduleImport
      stack.push(t)
    } else t.flat = t.v.length
  }
  return stack[0].children
}

function print(nodes, indent, lineWidth, newline) {
  const lines = []
  let line = ''
  function flush(count = 1) {
    if (line) lines.push(line)
    line = ''
    if (count === 2 && lines.length && lines.at(-1) !== '') lines.push('')
  }
  function put(t, depth) {
    line += (line ? t.space : indent.repeat(depth)) + t.v
  }
  function render(children, depth, wrap) {
    let prev,
      chainEnd = -1,
      wrapChain = false
    for (let i = 0; i < children.length; i++) {
      const t = children[i]
      // Method chains share a continuation indent. Keep dotted source names together.
      if (i >= chainEnd && t.v === '.' && prev?.v === '(') {
        let j = i,
          width = line.length
        while (children[j]?.v === '.' && children[j + 1]?.k === 'id' && children[j + 2]?.v === '(') {
          width += 1 + children[j + 1].flat + children[j + 2].flat
          j += 3
        }
        chainEnd = j
        wrapChain = width > lineWidth
      }
      const continuing = i < chainEnd && wrapChain
      const level = depth + Number(continuing)
      if (t.lines && prev) flush(t.lines)
      else if (
        prev?.comment ||
        (wrap && prev?.v === ',' && !prev.joins && !t.trailing) ||
        (continuing && t.v === '.')
      )
        flush()
      put(t, level)
      if (t.children) {
        // Break every branch of a conditional value, or none of them.
        if (t.inline && t.inline.broken === undefined) {
          let last = i
          for (let j = i + 1; j < children.length; j++) if (children[j].inline === t.inline) last = j
          let width = line.length - 1
          for (let j = i; j <= last; j++)
            width += (j > i ? children[j].space.length : 0) + children[j].flat
          t.inline.broken = width > lineWidth
        }
        const broken =
          t.inline?.broken ||
          t.block ||
          t.flat === Infinity ||
          (line.length - 1 + t.flat > lineWidth && t.children.some((c) => c.v === ','))
        if (broken && !t.children[0]?.trailing) flush()
        render(t.children, level + Number(broken), broken)
        if (broken) flush()
        put(t.close, level)
      }
      prev = t
    }
  }
  render(nodes, 0, false)
  flush()
  return lines.length ? lines.join(newline) + newline : ''
}

export function formatFrame(source, { test = false, indent = 4, lineWidth = 100 } = {}) {
  if (indent !== '\t' && !(Number.isInteger(indent) && indent >= 1 && indent <= 16))
    throw RangeError('Use 1–16 spaces or a tab for indentation')
  if (!Number.isInteger(lineWidth) || lineWidth < 20) throw RangeError('Use a line width of at least 20')
  try {
    const layout = structure(source, test)
    const tokens = tokensWithComments(source, layout, test)
    const newline = source.includes('\r\n') ? '\r\n' : '\n'
    const output =
      (source.startsWith('\ufeff') ? '\ufeff' : '') +
      print(groups(tokens), indent === '\t' ? indent : ' '.repeat(indent), lineWidth, newline)
    if (source !== output && shape(layout.tree) !== shape(structure(output, test).tree))
      throw new FrameError('E2601', 'Formatting would change program syntax')
    return output
  } catch (error) {
    if (error instanceof RangeError)
      throw Object.assign(
        new FrameError('E0102', 'Expression nesting limit exceeded while formatting'),
        { cause: error }
      )
    throw error
  }
}
