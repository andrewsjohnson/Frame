// The web targets interpret typed data. Map executable expression call sites
// rather than the line containing serialized IR, which never evaluates them.
const digits = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
function vlq(delta) {
  let value = Math.abs(delta) * 2 + (delta < 0 ? 1 : 0)
  let out = ''
  do {
    const digit = value % 32
    value = Math.floor(value / 32)
    out += digits[digit + (value ? 32 : 0)]
  } while (value)
  return out
}

function offsets(program) {
  const result = new Set(),
    seen = new Set()
  function collect(node) {
    if (!node || typeof node !== 'object' || seen.has(node)) return
    seen.add(node)
    if (node.k && Number.isInteger(node.at) && node.at >= 0) result.add(node.at)
    for (const [name, child] of Object.entries(node)) if (name !== 'js') collect(child)
  }
  // Never walk the full linked input when generating a client graph.
  collect(program.components)
  collect(program.functions)
  return [...result].sort((a, b) => a - b)
}

// Inputs and source positions use UTF-16 code units, just like the parser.
// Both cursors advance monotonically for a single pass over each graph.
function* locations(program, project, { sourceMap, entry }) {
  const files = project?.files ?? [{ file: entry ?? 'App.frame', start: 0 }]
  if (typeof sourceMap === 'string' && files.length !== 1)
    throw Error('Supply all linked Frame files to generate a source map')
  let i = 0,
    text,
    row,
    line,
    lineStart,
    newline
  for (const at of offsets(program)) {
    while (i < files.length && files[i].end < at) i++
    const unit = files[i]
    if (!unit || at < unit.start) throw Error('Source offset outside Frame project')
    const { file, start, end } = unit
    if (row !== unit) {
      row = unit
      text =
        typeof sourceMap === 'string'
          ? sourceMap
          : sourceMap instanceof Map
            ? sourceMap.get(file)
            : sourceMap[file]
      if (typeof text !== 'string' || (end !== undefined && text.length !== end - start))
        throw Error('Missing or stale Frame source for ' + file)
      line = 1
      lineStart = 0
      newline = text.indexOf('\n')
    }
    const offset = at - start
    if (offset > text.length) throw Error('Source offset outside ' + file)
    while (newline !== -1 && newline < offset) {
      lineStart = newline + 1
      line++
      newline = text.indexOf('\n', lineStart)
    }
    yield { at, file, line, column: offset - lineStart + 1, offset }
  }
}

// The live preview receives data over SSE, never generated JavaScript.
export function previewLocations(original, program, options) {
  const output = {}
  for (const { at, ...position } of locations(program, original.project, options)) output[at] = position
  return output
}

// Attach before configure() runs. An island copies its program when the
// default export initializes, so its site table must already be present.
export function mappedModule(code, original, targets, options) {
  if (options?.sourceMap == null || options.sourceMap === false) return code
  const point = code.indexOf('\nexport function configure(')
  if (point < 0) throw Error('Missing Frame module configuration')
  const prefix = code.slice(0, point) + '\n'
  const sources = new Map(),
    rows = []
  let mappings = ';'.repeat(prefix.split(/\r\n|[\n\r\u2028\u2029]/).length - 1)
  let previousSource = 0,
    previousLine = 0,
    previousColumn = 0
  for (const [target, program] of Object.entries(targets)) {
    rows.push(target + '.frameSites={')
    mappings += ';'
    for (const { at, file, line, column, offset } of locations(program, original.project, options)) {
      if (!sources.has(file)) sources.set(file, sources.size)
      const source = sources.get(file)
      const location = JSON.stringify({ file, line, column, offset })
        .replaceAll('<', '\\u003c')
        .replaceAll('\u2028', '\\u2028')
        .replaceAll('\u2029', '\\u2029')
      const before = '  ' + at + ':{location:' + location + ',invoke(fn,e,env,read){return '
      rows.push(before + 'fn(e,env,read)}},')
      mappings +=
        vlq(before.length) +
        vlq(source - previousSource) +
        vlq(line - 1 - previousLine) +
        vlq(column - 1 - previousColumn) +
        ';'
      previousSource = source
      previousLine = line - 1
      previousColumn = column - 1
    }
    rows.push('}')
    mappings += ';'
  }
  // Keep paths virtual and exclude source text. A single .frame file can
  // contain both public UI and private server implementation details.
  const map = {
    version: 3,
    sources: [...sources.keys()].map(
      (file) => 'frame:///' + file.split('/').map(encodeURIComponent).join('/')
    ),
    names: [],
    mappings: mappings + 'A'
  }
  const base64 = Buffer.from(JSON.stringify(map)).toString('base64')
  return (
    prefix +
    rows.join('\n') +
    code.slice(point) +
    '//# sourceMappingURL=data:application/json;base64,' +
    base64 +
    '\n'
  )
}
