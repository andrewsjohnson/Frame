import { styleProperties, standardTokens, validStyleName } from './style-check.mjs'
import {
  builtins,
  hostOperations,
  widgets,
  callableSignature,
  compile,
  compileParsed,
  resourceType,
  serverWidgets
} from './check.mjs'
import { allErrors, parse, quotedInterpolation, showType, stringEnd } from './parser.mjs'
import { serverFunctionNames } from './project.mjs'

// Preserve UTF-16 offsets even in an incomplete line. Retain expressions in
// interpolations so "Count {cou}" sees the same locals as an ordinary read.
function mask(source, caret, markText = false) {
  const out = source.split('')
  // Text inside an interpolation can hold strings and interpolations itself.
  const outer = []
  // One set of answers for the whole source, so a long line is read once.
  const read = new Map()
  let mode = 'code',
    at = -1,
    depth = 0,
    ignored = false,
    interpolation = -1
  for (let i = 0; i < out.length; i++) {
    if (i === caret) {
      ignored = mode === 'comment' || mode === 'string'
      interpolation = mode === 'interpolation' ? at : (outer.at(-1)?.at ?? -1)
    }
    const c = out[i]
    // Strings never span lines, even while one is incomplete.
    if (c === '\n') {
      mode = 'code'
      outer.length = 0
    } else if (mode === 'comment') out[i] = ' '
    else if (mode === 'string') {
      out[i] = ' '
      if (c === '\\' && i + 1 < out.length && out[i + 1] !== '\n') {
        out[++i] = ' '
        if (i === caret) ignored = true
      } else if (c === '"') {
        if (markText) out[i] = '0'
        const parent = outer.pop()
        mode = parent ? 'interpolation' : 'code'
        if (parent) ({ at, depth } = parent)
      } else if (c === '{') {
        at = i
        depth = 0
        mode = 'interpolation'
      }
    } else if (mode === 'interpolation' && c === '{') depth++
    else if (mode === 'interpolation' && c === '}' && depth) depth--
    else if (mode === 'interpolation' && c === '}') {
      out[i] = ' '
      mode = 'string'
    } else if (c === '"') {
      out[i] = ' '
      // A quote straight after the brace closes a string such as "open {".
      // Look back over spaces only, so a quote far from its brace costs
      // no more than one beside it.
      let before = i - 1
      while (before > at && /\s/.test(source[before])) before--
      if (mode === 'interpolation' && before === at && !quotedInterpolation(source, at, read)) {
        const parent = outer.pop()
        mode = parent ? 'interpolation' : 'code'
        if (parent) ({ at, depth } = parent)
      } else {
        if (mode === 'interpolation') outer.push({ at, depth })
        mode = 'string'
      }
    } else if (c === '/' && out[i + 1] === '/') {
      out[i] = ' '
      mode = 'comment'
    }
  }
  if (caret === out.length) {
    ignored = mode === 'comment' || mode === 'string'
    interpolation = mode === 'interpolation' ? at : (outer.at(-1)?.at ?? -1)
  }
  return { code: out.join(''), ignored, interpolation }
}
// The branches of an if value hold expressions, not views or statements. Show
// their braces as list brackets so completion offers values inside them.
function markValueBranches(code) {
  if (!/\bif\b/.test(code)) return code
  const out = code.split('')
  const stack = []
  let previous = '',
    pending = null,
    closed = null
  for (const m of code.matchAll(/=>|\w+|[^\s\w]/g)) {
    const t = m[0],
      top = stack.at(-1)
    if (t === 'if') {
      const value =
        (previous === 'else' && closed) ||
        (previous === '=>' ? top?.ch === '(' : /^[=(,:?+\-*/<>&|![]$/.test(previous)) ||
        (top?.value && previous === '{')
      pending = { depth: stack.length, value: !!value }
    } else if (t === 'else') pending = { depth: stack.length, value: !!closed }
    else if (t === '{' || t === '(' || t === '[') {
      const value = t === '{' && pending?.depth === stack.length && pending.value
      if (t === '{' && pending?.depth === stack.length) pending = null
      if (value) out[m.index] = '['
      stack.push({ ch: t, value })
    } else if (t === '}' || t === ')' || t === ']') {
      const open = stack.pop()
      if (open?.value) out[m.index] = ']'
      closed = open?.value
      previous = t
      continue
    }
    if (t !== 'else') closed = null
    previous = t
  }
  return out.join('')
}
function parameters(txt) {
  return [...txt.matchAll(/(\w+)\s*:\s*([A-Za-z_]\w*(?:\s*<[\w<>\s]+>)?\??)(?:\s*(=))?/g)].map((m) => ({
    name: m[1],
    type: m[2].replace(/\s+/g, ''),
    ...(m[3] ? { init: true } : {})
  }))
}
// addDuration and durationBetween take any value that reads a clock, so they
// are offered on each of the three kinds and on nothing else.
const moments = ['Instant', 'DateTime', 'TimeOfDay']
const library = Object.entries(builtins).map(([name, b]) => {
  const any = (type) => (b.moments ? type.replace('Instant', 'T') : type)
  return {
    name,
    param: b.moments ? 'T' : b.param,
    ...(b.moments && { only: moments }),
    // A number is written from an Int or a Float, and nothing else.
    ...(b.numbers && { only: ['Int', 'Float'] }),
    result: any(b.result),
    params: b.args.map((s) => {
      const [name, t] = s.split(':')
      return { name, type: any(t.replace('?', '')), optional: t.endsWith('?') }
    })
  }
})
const simple = [
  'Int',
  'Float',
  'Bool',
  'Color',
  'Date',
  'Instant',
  'TimeOfDay',
  'DateTime',
  'Duration',
  'Length',
  'String',
  'Paths',
  'Action',
  'List',
  'Binding'
]
const isSlot = (p) => p.type === 'View' || p.type === 'View?'
const payloadOf = (type) => type?.match(/^Action<(.+)>$/)?.[1]
function formatParams(params = []) {
  return (
    '(' +
    params
      .map(
        (p) =>
          (p.marker ? p.marker + ' ' : '') +
          p.name +
          ': ' +
          p.type +
          ((p.optional || p.init) && !p.type.endsWith('?') ? '?' : '')
      )
      .join(', ') +
    ')'
  )
}
function signature(d) {
  const slots = d.params?.filter(isSlot) ?? []
  const suffix = slots.length ? ' { ' + formatParams(slots).slice(1, -1) + ' }' : ''
  return (
    d.name +
    formatParams(d.params?.filter((p) => !isSlot(p))) +
    suffix +
    (d.result ? ' → ' + d.result : '') +
    (d.failureType ? ' throws ' + d.failureType : '') +
    (d.hostEffects ? ' !{' + d.hostEffects.join(', ') + '}' : '') +
    (d.callbackEffects?.length ? ' · effects of ' + d.callbackEffects.join(', ') : '')
  )
}
function brackets(code) {
  const stack = []
  for (const m of code.matchAll(/[\[\]{}()]/g)) {
    if ('({['.includes(m[0])) stack.push({ ch: m[0], at: m.index })
    else stack.pop()
  }
  return stack
}
function indexSource(source, code, ir) {
  let tree
  try {
    tree = parse(source, { module: true })
  } catch {}
  const all = { components: [], models: [], functions: [], records: [], unions: [], sources: [] }
  // The first declaration of each name, found by name. Looking along the
  // list for each one would cost the square of a file's declarations.
  const first = (list) => {
    const names = new Map()
    for (const d of list) if (!names.has(d.name)) names.set(d.name, d)
    return names
  }
  for (const [k, list] of Object.entries(all)) {
    const old = ir?.[k] ?? []
    const earlier = first(old)
    const declarations = tree ? [...tree[k], ...old.filter((d) => d.at === -1)] : old
    for (const d of declarations) {
      const last = earlier.get(d.name)
      list.push({
        ...d,
        fields: d.fields?.map((f) => ({
          ...f,
          type: f.annotation || f.type || last?.fields?.find((g) => g.name === f.name)?.type
        }))
      })
    }
  }
  const fileScope = /\bserver\s+action\b/.test(code) ? directBlock(code) : code
  const declarations = [
    ...code.matchAll(
      /\b(component|model|record|fn|type|source|server\s+action)\s+([\w.]+)(?:<[\w, ]+>)?/g
    )
  ].filter((m) => !m[1].startsWith('server') || fileScope[m.index] === 's')
  const recoverFunctions =
    !tree && (/\bserver\s+fn\b/.test(code) || all.functions.some((d) => isServer(d) || d.serverOnly))
  const named = new Map(Object.values(all).map((list) => [list, first(list)]))
  for (const [i, m] of declarations.entries()) {
    // An action inside a component is a handler. Only a qualified declaration
    // at file scope introduces a callable server contract.
    const mutation = m[1].startsWith('server')
    if (mutation) m[1] = 'source'
    const [header, kind, name] = m
    const list =
      all[
        {
          component: 'components',
          model: 'models',
          fn: 'functions',
          record: 'records',
          type: 'unions',
          source: 'sources'
        }[kind]
      ]
    const body = code.slice(m.index + header.length, declarations[i + 1]?.index)
    let d = named.get(list).get(name)
    if (!d) {
      d = { name, actions: [], fields: [], owns: [], params: [], variants: [] }
      list.push(d)
      named.get(list).set(name, d)
    }
    d.at = m.index
    if (!tree) {
      // The user may have edited the placement modifier immediately before
      // typing the incomplete expression. Prefer the current header.
      const modifier = code.slice(0, m.index).match(/\b(server|client|react)\s+$/)?.[1]
      if (kind === 'component') d.react = modifier === 'react'
      if (kind === 'source') {
        d.mutation = mutation
        d.failureType = body.match(/\bthrows\s+([\w<>]+)/)?.[1]
      }
      d.placement = modifier === 'server' || modifier === 'client' ? modifier : undefined
      if (kind === 'model') {
        // An unfinished event argument prevents parsing the entire file.
        // Recover model handlers as well as the caller's own actions.
        const actions = [...body.matchAll(/\baction\s+(\w+)\s*\(([^)]*)\)/g)]
        if (actions.length) d.actions = actions.map((a) => ({ name: a[1], params: parameters(a[2]) }))
      }
      if (kind === 'fn') d.param = header.match(/<([\w, ]+)>/)?.[1].replaceAll(' ', '')
      const fields = kind === 'record' ? body.match(/^\s*\{([^}]*)/) : body.match(/^\s*\(([^)]*)/)
      if (fields) d.params = parameters(fields[1])
      if (kind === 'fn' || kind === 'source') d.result = body.match(/->\s*([\w<>]+)/)?.[1] ?? d.result
      // A half-written call in a component shouldn't erase placement
      // information from the completed functions elsewhere in the file.
      if (kind === 'fn' && (recoverFunctions || body.includes('!') || body.includes('->'))) {
        const end = declarations[i + 1]?.index
        const next = end && body.match(/\b(?:export\s+)?(?:client|server|react|export)\s+$/)
        try {
          const parsed = parse(source.slice(m.index, next ? end - next[0].length : end), {
            module: true
          }).functions[0]
          d.hostEffects = parsed.hostEffects
          d.value = parsed.value
          d.params = parsed.params
          d.result = parsed.result
        } catch {}
      }
      if (kind === 'type' && !d.variants?.length)
        d.variants = [...body.matchAll(/[=|]\s*(\w+)(?:\(([^)]*)\))?/g)].map((v) => ({
          name: v[1],
          types: v[2]?.split(',').map((s) => s.trim()) ?? []
        }))
    }
    m.def = d
  }
  return { ...all, declarations }
}
function primitive(value, scope, defs) {
  const x = value.trim()
  if (x.startsWith('[')) return 'List<' + primitive(x.slice(1), scope, defs) + '>'
  if (x.startsWith('"')) return 'String'
  if (x.startsWith('#')) return 'Color'
  if (/^-?\d+px\b/.test(x)) return 'Length'
  if (/^-?\d+\.\d/.test(x)) return 'Float'
  if (/^-?\d/.test(x)) return 'Int'
  if (/^(true|false)\b/.test(x)) return 'Bool'
  const head = x.match(/^\w+/)?.[0]
  return scope.get(head)?.type || defs.find((d) => d.name === head)?.result || head || '?'
}
const isServer = (d) => d?.placement === 'server'
const wireInput = (p) => !isSlot(p) && !/^(?:Paths$|Binding<|Action(?:<|$)|Style<|\()/.test(p.type)
// Keep only this block's declarations. Preserve offsets and brace tokens,
// including when a nested action or edit has no closing brace yet.
function directBlock(body, includeJoined = false) {
  // Completed parallel groups introduce their bindings in the surrounding
  // action. Preserve every position, even when an argument contains a match.
  if (includeJoined) {
    const chars = body.split('')
    let depth = 0,
      open = -1
    for (const m of body.matchAll(/[{}]/g)) {
      if (m[0] === '{') {
        if (!depth && /\bparallel\s*$/.test(body.slice(0, m.index))) open = m.index
        depth++
      } else if (--depth === 0 && open >= 0) {
        chars[open] = chars[m.index] = ' '
        open = -1
      }
    }
    body = chars.join('')
  }
  let depth = 0
  return body.replace(/[{}]|[^{}]+/g, (s) => {
    if (s === '{') depth++
    else if (s === '}') depth = Math.max(0, depth - 1)
    else if (depth) return ' '.repeat(s.length)
    return s
  })
}
function symbolTable(source, code, from, ir) {
  const index = indexSource(source, code, ir)
  const entry = index.declarations.filter((d) => d.index < from).at(-1)
  const owner = entry?.def,
    kind = entry?.[1]
  const start = entry?.index ?? 0
  const before = code.slice(start, from)
  const stack = brackets(before)
  const server = isServer(owner)
  const client = !server && (kind === 'component' || kind === 'model')
  const mutations = client ? index.sources.filter((d) => d.mutation) : []
  index.sources = index.sources.filter((d) => !d.mutation)
  const unavailable = client ? serverFunctionNames(index.functions) : new Set()
  if (client) {
    index.functions = index.functions.filter((d) => !unavailable.has(d.name))
    index.sources = index.sources.filter((d) => !isServer(d))
    index.components = index.components.filter((d) => !isServer(d))
  } else if (server) {
    index.models = []
    index.components = index.components.filter(
      (d) => !d.react && d.params.every((p) => wireInput(p) || p.init || p.type === 'View?')
    )
  }
  const scope = new Map()
  function declare(name, type, kind, params, latest) {
    if (
      server &&
      (['state', 'action', 'model', 'binding'].includes(kind) || type === 'Action' || payloadOf(type))
    )
      return
    if (!name.includes('$')) scope.set(name, { name, type, kind, params, ...(latest && { latest }) })
  }
  const funcs = [...index.functions, ...library]
  const args = (ps = []) =>
    ps.forEach((p) => {
      if (isSlot(p)) return
      const inner = p.type.match(/^Binding<(.+)>$/)?.[1]
      const payload = payloadOf(p.type)
      declare(
        p.name,
        inner || p.type,
        inner ? 'binding' : 'input',
        payload ? [{ name: 'value', type: payload }] : undefined
      )
    })
  args(owner?.params)
  let inView = false,
    inAction = false,
    inEdit = false,
    inEffect = false,
    actionBody = '',
    single = false,
    latest = false,
    inParallel = false,
    optimistic = false
  if (owner && ['model', 'component'].includes(kind)) {
    for (const d of owner.fields ?? [])
      if (d.at < from || /\b(?:view|action)\b/.test(before))
        declare(d.name, d.type || primitive(source.slice(d.value.at), scope, funcs), d.k)
    for (const d of owner.actions || []) declare(d.name, 'Action', 'action', d.params, d.latest)
    for (const d of owner.owns || []) declare(d.name, d.from, 'model')
    for (const m of before.matchAll(/\bresource\s+(\w+)\s*=\s*([\w.]+)\s*\(/g)) {
      const type = index.sources.find((x) => x.name === m[2])?.result
      if (type) declare(m[1], 'Resource<' + type + '>', 'resource')
    }
    // Complete declarations even when a syntax error prevented the file from parsing.
    const body = code.slice(start, index.declarations.find((d) => d.index > start)?.index)
    for (const d of body.matchAll(/\baction\s+(\w+)\s*\(([^)]*)\)/g))
      declare(d[1], 'Action', 'action', parameters(d[2]), /\blatest\s+$/.test(body.slice(0, d.index)))
    for (const d of before.matchAll(/\bown\s+(\w+)\s*=\s*(\w+)/g)) declare(d[1], d[2], 'model')
    for (const d of before.matchAll(/\bstate\s+(\w+)\s*(?::\s*([\w<>]+\??))?\s*=[ \t]*/g)) {
      const raw = source.slice(start + d.index + d[0].trimEnd().length).trimStart()
      const guess = primitive(raw, scope, funcs)
      declare(d[1], d[2] || scope.get(d[1])?.type || guess, 'state')
    }
  }
  const actionInputs = new Set()
  let match
  // What opens a block is written after the last brace before it, or after
  // an action's effects such as !{State}. Reading only that keeps the cost of
  // a block to its own heading, however much text comes before. One pass
  // finds every brace, so no block searches back for the ones before it.
  const braces = [...before.matchAll(/[{}]/g)].map((m) => m.index)
  let passed = 0
  for (const frame of stack.filter((x) => x.ch === '{')) {
    while (passed < braces.length && braces[passed] < frame.at) passed++
    let last = passed - 1
    if (last >= 0 && before[braces[last]] === '}' && !before.slice(braces[last] + 1, frame.at).trim()) {
      while (last >= 0 && before[braces[last]] === '}') last--
      last--
    }
    const header = before.slice(last >= 0 ? braces[last] + 1 : 0, frame.at)
    if (/\bview\s*$/.test(header)) inView = true
    if (/\bedit\s*$/.test(header)) inEdit = true
    if (inAction && /\boptimistic\s*$/.test(header)) inEdit = optimistic = true
    if (/!\s*$/.test(header)) inEffect = true
    const action = header.match(/\baction\s+\w+\s*\(([^)]*)\)\s*(?:!\s*\{[^}]*\})?\s*$/)
    if (action) {
      inAction = true
      latest = /\blatest\s+$/.test(header.slice(0, action.index))
      single = /\bsingle\s+$/.test(header.slice(0, action.index))
      const params = parameters(action[1])
      for (const p of params) actionInputs.add(p.name)
      args(params)
    }
    const capture = header.match(/\bif\s+let\s+(\w+)\s*=\s*([^{}]+)$/)
    if (capture) {
      const [root, ...fields] = capture[2].trim().split('.')
      const plain = (t) => t?.replace(/^\?<(.+)>$/, '$1').replace(/\?$/, '')
      const type = fields.reduce(
        (t, field) =>
          t === 'Action' && field === 'error'
            ? 'String'
            : plain(index.records.find((r) => r.name === t)?.params.find((p) => p.name === field)?.type),
        plain(scope.get(root)?.type)
      )
      declare(capture[1], type || (fields[0] === 'refreshError' ? 'String' : '?'), 'local')
    }
    const loop = header.match(/\bfor\s+(\w+)(?:\s*,\s*(\w+))?\s+in\s+(\w+)[^{}]*$/)
    if (loop) {
      declare(loop[1], scope.get(loop[3])?.type?.match(/^List<(.+)>$/)?.[1] ?? '?', 'item')
      if (loop[2]) declare(loop[2], 'Int', 'item')
    }
    const subject = header.match(/\bmatch\s+(\w+)\s*$/)
    const recovery =
      client &&
      (inAction
        ? header.match(/(?:\blet\s+(\w+)\s*=\s*)?\btry\s+await\s+([\w.]+)\s*\([^{}]*\)\s*recover\s*$/)
        : header.match(/\bresource\s+(\w+)\s*=\s*([\w.]+)\s*\([^{}]*\)\s*recover\s*$/))
    const mutation = !!(recovery && inAction && !latest)
    if (subject || recovery) {
      const type =
        (recovery
          ? (mutation ? mutations : index.sources).find((s) => s.name === recovery[2])?.failureType
          : scope.get(subject[1])?.type) || ''
      if (recovery?.[1]) scope.delete(recovery[1])
      const sum = type.startsWith('Resource<')
        ? resourceType
        : index.unions.find((u) => u.name === type.split('<')[0])
      match = { sum, recovery: !!recovery, mutation, at: frame.at, body: before.slice(frame.at + 1) }
      const arm = [...match.body.matchAll(/\b(\w+)(?:\s*\(([\w,\s]*)\))?\s*=>/g)].at(-1)
      const variant = sum?.variants.find((v) => v.name === arm?.[1])
      if (arm?.[2])
        arm[2].split(',').forEach((s, i) => {
          const t = variant?.types[i] || '?'
          declare(s.trim(), t === sum?.param ? type.slice(type.indexOf('<') + 1, -1) : t, 'local')
        })
    }
    if (latest && /\bparallel\s*$/.test(header)) inParallel = true
    if (!inView && !inParallel) {
      const block = directBlock(before.slice(frame.at + 1), action && latest)
      if (action) actionBody = block
      for (const d of block.matchAll(/\blet\s+(\w+)\s*(?::\s*([\w<>]+\??))?\s*=[ \t]*/g)) {
        const offset = d.index + d[0].trimEnd().length
        const raw = source.slice(start + frame.at + 1 + offset)
        if (action && !block.slice(offset).trim()) continue
        if (action && /^\s*perform\s+/.test(block.slice(offset))) {
          const call = block.slice(offset).match(/^\s*perform\s+([\w.]+)\s*\(/)
          if (call && afterCall(block, offset + call[0].length - 1) >= 0)
            declare(
              d[1],
              hostOperations[call[1]]?.result ?? funcs.find((f) => f.name === call[1])?.result ?? '?',
              'local'
            )
          continue
        }
        if (action && /^\s*try\b/.test(block.slice(offset))) {
          const call = block.slice(offset).match(/^\s*try\s+await\s+([\w.]+)\s*\(/)
          if (call && afterCall(block, offset + call[0].length - 1) >= 0) {
            const result = (latest ? index.sources : mutations).find((d) => d.name === call[1])?.result
            if (result) declare(d[1], result, 'local')
          }
          continue
        }
        if (!scope.has(d[1]))
          declare(d[1], d[2] || primitive(raw, scope, funcs), inAction ? 'local' : 'let')
      }
    }
  }
  // During an unfinished callback the parser may have no tree yet.
  // Recover the element type from the first argument of the enclosing call.
  for (const frame of stack.filter((x) => x.ch === '(')) {
    // The word straight before the parenthesis, read back from it.
    let stop = frame.at
    while (stop > 0 && /\s/.test(before[stop - 1])) stop--
    let start = stop
    while (start > 0 && /\w/.test(before[start - 1])) start--
    const name = before.slice(start, stop)
    if (!['filter', 'map', 'sortBy', 'reduce'].includes(name)) continue
    const chunk = before.slice(frame.at + 1)
    const first = chunk.match(/^\s*(\w+)\s*,/)
    if (!first) continue
    const type = scope.get(first[1])?.type?.match(/^List<(.+)>$/)?.[1]
    const rest = chunk.slice(first[0].length)
    if (name === 'reduce') {
      const lambda = rest.match(/^\s*([^,]+),\s*\(\s*(\w+)\s*,\s*(\w+)\s*\)\s*=>/)
      if (lambda) {
        declare(lambda[2], primitive(lambda[1], scope, funcs), 'local')
        declare(lambda[3], type || '?', 'local')
      }
    } else {
      const lambda = rest.match(/^\s*\(?\s*(\w+)\s*(?::\s*([\w<>]+))?\s*\)?\s*=>/)
      const placed =
        name === 'map' &&
        rest.match(/^\s*\(\s*(\w+)\s*(?::\s*([\w<>]+)\s*)?,\s*(\w+)\s*(?::\s*Int\s*)?\)\s*=>/)
      if (lambda) declare(lambda[1], lambda[2] || type || '?', 'local')
      else if (placed) {
        declare(placed[1], placed[2] || type || '?', 'local')
        declare(placed[3], 'Int', 'local')
      }
    }
  }
  const loopKey = before.match(/\bfor\s+(\w+)(?:\s*,\s*\w+)?\s+in\s+(\w+)\s+key\s+[^{}]*$/)
  if (loopKey)
    declare(loopKey[1], scope.get(loopKey[2])?.type?.match(/^List<(.+)>$/)?.[1] ?? '?', 'item')
  return {
    source,
    code,
    projectProbe: ir?.probe,
    index,
    funcs,
    owner,
    kind,
    server,
    unavailable,
    scope,
    start,
    before,
    stack,
    inView,
    inAction,
    inEdit,
    inEffect,
    mutations,
    actionInputs,
    actionBody,
    single,
    latest,
    inParallel,
    optimistic,
    match
  }
}
const templates = {
  server: 'server component |Page|() {\n    view {\n        Title("Hello")\n    }\n}',
  client:
    'client component |Counter|() {\n    state count = 0\n    action increment() { edit { count += 1 } }\n    view {\n        Button("{count}", onPress: increment)\n    }\n}',
  react: 'react component |Picker|(value: String, onChange: Action<String>)',
  style: 'style |primary|: Button {\n    background: colors.primary\n    color: colors.onPrimary\n}',
  theme: 'theme |AppTheme| {\n    colors { primary = #6750a4 }\n}',
  Grid: 'Grid(columns: |2|) {\n    \n}',
  source: 'source api.|search|(query: String) -> List<String>',
  resource: 'resource |results| = api.search(query).debounce(300ms).latest()',
  Spinner: 'Spinner("|Loading…|")',
  component: 'component |App|() {\n    view {\n        Text("Hello")\n    }\n}',
  record: 'record |Item| { id: Int, name: String }',
  type: 'type |Choice|<T> = Empty | Chosen(T)',
  fn: 'fn |double|(n: Int) -> Int = n * 2',
  model: 'model |Counter|() {\n    state count = 0\n}',
  view: 'view {\n    ||\n}',
  state: 'state |count| = 0',
  let: 'let |value| = 0',
  action: 'action |increment|() {\n    edit { count += 1 }\n}',
  parallel: 'parallel {\n    let |first| = try await \n    let second = try await \n}',
  latest: 'latest action |lookup|() {\n    let result = try await \n}',
  single: 'single action |save|() {\n    try await store.write(draft)\n}',
  edit: 'edit { || }',
  optimistic: 'optimistic { || }',
  try: 'try await store.write(||)',
  own: 'own |item| = ',
  if: 'if |visible| {\n    \n}',
  for: 'for item in |items| key item.id {\n    \n}',
  match: 'match |value| {\n    \n}',
  Row: 'Row {\n    ||\n}',
  Column: 'Column {\n    ||\n}',
  Title: 'Title("|Heading|")',
  Text: 'Text("|Hello|")',
  ErrorText: 'ErrorText("|Error|")',
  Binding: 'Binding<|String|>',
  List: 'List<|Int|>'
}
function snippet(raw, indent) {
  const text = raw.replaceAll('\n', '\n' + indent)
  // Double delimiters place the insertion point without selecting any text.
  const a = text.indexOf('¦'),
    b = text.indexOf('¦', a + 1)
  return a < 0
    ? { text, select: [text.length, text.length] }
    : { text: text.slice(0, a) + text.slice(a + 1, b) + text.slice(b + 1), select: [a, b - 1] }
}
function template(name) {
  if (!Object.hasOwn(templates, name)) return name
  const raw = templates[name]
  const a = raw.indexOf('|'),
    b = raw.indexOf('|', a + 1)
  return raw.slice(0, a) + '¦' + raw.slice(a + 1, b) + '¦' + raw.slice(b + 1)
}
function members(info, symbol) {
  const { index } = info
  const model = index.models.find((m) => m.name === symbol?.type)
  if (model)
    return [
      ...model.fields.map((d) => ({ name: d.name, type: d.type || d.annotation || '?', kind: d.k })),
      ...model.actions.map((d) => ({
        name: d.name,
        type: 'Action',
        params: d.params,
        kind: 'action',
        latest: d.latest
      }))
    ]
  if (symbol?.kind === 'resource')
    return info.server
      ? []
      : [
          { name: 'retry', type: 'Action', kind: 'action', params: [] },
          { name: 'refreshing', type: 'Bool', kind: 'status' },
          { name: 'refreshError', type: 'String?', kind: 'status' }
        ]
  if (symbol?.kind === 'action')
    return [
      ...(symbol.latest ? [{ name: 'cancel', type: 'Action', kind: 'action', params: [] }] : []),
      { name: 'pending', type: 'Bool', kind: 'status' },
      { name: 'error', type: 'String?', kind: 'status' }
    ]
  const record = index.records.find((r) => r.name === symbol?.type)
  return (record?.params ?? []).map((p) => ({ name: p.name, type: p.type, kind: 'field' }))
}
function resolve(info, path) {
  const [key, ...tail] = path.split('.')
  return tail.reduce((value, k) => members(info, value).find((x) => x.name === k), info.scope.get(key))
}
const callOf = (d) => d.name + '(' + (d.params?.some((p) => !p.optional && !p.init) ? '¦¦' : '') + ')'
// Prefer direct blocks for lowercase slot labels, keeping explicit syntax for other names.
const slotLabel = (name) => (/^[a-z]/.test(name) ? name : 'slot ' + name)
function componentCall(def) {
  const params = def.params.filter((p) => !isSlot(p))
  const required = def.params.filter((p) => p.type === 'View' && !p.optional)
  const call = callOf({ ...def, params })
  if (!required.length) return call
  let caret = call.includes('¦') ? '' : '¦¦'
  const lines = []
  for (const p of required) {
    lines.push(
      p.name === 'children' && required.length === 1 ? caret : slotLabel(p.name) + ' { ' + caret + ' }'
    )
    caret = ''
  }
  return call + ' {\n    ' + lines.join('\n    ') + '\n}'
}
// Only the enclosing component can receive a named block. Looking just at
// the closest open brace keeps a nested Row or slot body in its own context.
function slotContext(info, to) {
  const { index, owner, stack, before, start } = info
  const block = stack.at(-1)
  if (info.server || !info.inView || block?.ch !== '{') return
  const header = before
    .slice(0, block.at)
    .replace(/\bkey(?:\s+[\w.]+)?\s*$/, '')
    .trimEnd()
  let i = header.length
  if (header[i - 1] === ')') {
    let depth = 0
    do {
      const ch = header[--i]
      if (ch === ')') depth++
      if (ch === '(') depth--
    } while (i && depth)
  }
  const name = header.slice(0, i).match(/\b(\w+)\s*$/)?.[1]
  const callee = /\bslot\s+\w+\s*$/.test(header)
    ? undefined
    : index.components.find((c) => c.name === name)
  const used = new Set()
  if (callee?.params.some(isSlot)) {
    const base = start + block.at + 1
    let depth = 0
    // Ignore the clause being edited. The next Row { ... } must not
    // accidentally become the name of an unfinished "slot " clause.
    const active = before.match(/\bslot\s+$/)?.index ?? before.length
    // Retain a token for quoted text so a bare string fills children.
    // Comments and string contents cannot introduce named blocks.
    const masked = mask(info.source.slice(base), -1, true).code
    const contents = masked.slice(0, start + active - base) + ' ' + masked.slice(to - base)
    const firstData = callee.params.find((p) => !isSlot(p))
    const args = mask(info.source.slice(start + i, start + block.at), -1, true).code.trim()
    if ((!firstData || firstData.positional === false) && /^\(\s*(?!\s|\)|\w+\s*:)/.test(args))
      used.add('children')
    for (const token of contents.matchAll(/[{}]|\bslot\s+(\w+)(?=\s*\{)|([a-z]\w*)(?=\s*\{)|\w+/g)) {
      if (token[0] === '{') depth++
      else if (token[0] === '}') {
        if (!depth) break
        depth--
      } else if (!depth) {
        const direct = token[2] && callee.params.some((p) => p.name === token[2] && isSlot(p))
        used.add(token[1] ?? (direct ? token[2] : 'children'))
      }
    }
  }
  return {
    callee,
    supplied: callee?.params.filter((p) => isSlot(p) && !used.has(p.name)) ?? [],
    own: owner.params.filter(isSlot)
  }
}

const policies = [
  ['debounce', 'Wait for quiet input', '¦300¦ms'],
  ['cacheFor', 'Retain the result for reuse', '¦5¦min'],
  ['staleAfter', 'Refresh cached results after this duration', '¦30¦s'],
  ['refreshOnFocus', 'Refresh when the window regains focus', ''],
  ['latest', 'Only accept the newest request', '']
]
// Work on masked code, so parentheses inside comments and strings do not count.
function afterCall(code, open) {
  let depth = 0
  for (let i = open; i < code.length; i++) {
    if (code[i] === '(') depth++
    if (code[i] === ')' && --depth === 0) return i + 1
  }
  return -1
}
function resourcePolicies(head, mutations) {
  const read = [...head.matchAll(/\bresource\s+\w+\s*=\s*([\w.]+)\s*\(/g)].at(-1)
  if (!read || mutations.some((d) => d.name === read[1])) return
  const used = new Set()
  let open = read.index + read[0].length - 1
  while (true) {
    const end = afterCall(head, open)
    if (end === -1) return
    const tail = head.slice(end)
    if (!tail.trim()) return used
    const next = tail.match(/^\s*\.\s*(\w+)\s*\(/)
    if (!next) return
    used.add(next[1])
    open = end + next[0].length - 1
  }
}

// Replace only the unfinished member in a temporary program. Let the checker
// infer the receiver with the same lambda scope and generic arguments as a run.
function probe(info, dot, end) {
  const { source, code, before, start, kind } = info
  const probeAt = start + dot + 1
  const head = source.slice(0, probeAt) + '__frameProbe()'
  const args = code.slice(end).match(/^\s*\(/)
  if (args) end = afterCall(code, end + args[0].length - 1)
  function check(candidate) {
    try {
      if (info.projectProbe) return info.projectProbe(candidate, probeAt)
      compileParsed(parse(candidate, { module: true }), { wasm: false, probeAt })
    } catch (e) {
      if (e.code === 'E_PROBE') return e
    }
  }
  if (end >= 0) {
    const result = check(head + source.slice(end))
    if (result) return result
  }
  // A new file may end inside a callback, before the view has been written.
  const prefix = before.slice(0, dot)
  const closing = { '(': ')', '[': ']', '{': '}', interpolation: '}"' }
  const stack = brackets(prefix)
  if (info.interpolation >= start && info.interpolation < start + dot) {
    const index = stack.findLastIndex(({ at }) => at + start < info.interpolation)
    stack.splice(index + 1, 0, { ch: 'interpolation' })
  }
  const needsView = kind === 'component' && !/\bview\s*\{/.test(prefix)
  const suffix = stack.map(({ ch }, i) => (i === 0 && needsView ? ' view {}' : '') + closing[ch])
  return check(head + suffix.reverse().join(''))
}

// Specialize the signature by its implicit first argument. Unbound parameters
// (e.g. the output of map) remain visible until the callback supplies them.
function methodSignature(def, type) {
  const variables = def.param?.split(',') ?? []
  const bound = new Map()
  function matches(formal, actual) {
    if (variables.includes(formal)) {
      if (!bound.has(formal)) bound.set(formal, actual)
      return bound.get(formal) === actual
    }
    const fn = callableSignature(formal)
    if (fn) {
      const value = callableSignature(actual)
      return (
        value?.args.length === fn.args.length &&
        fn.args.every((t, i) => matches(t, value.args[i])) &&
        matches(fn.result, value.result)
      )
    }
    const outer = formal.match(/^(\w+)<(.+)>$/)
    if (outer && actual.startsWith(outer[1] + '<'))
      return matches(outer[2], actual.slice(outer[1].length + 1, -1))
    return formal === actual
  }
  if (def.only && !def.only.includes(type)) return
  if (!def.params?.length || def.params[0].positional === false || !matches(def.params[0].type, type))
    return
  const specialize = (t) => t?.replace(/[A-Za-z_]\w*/g, (k) => bound.get(k) ?? k)
  return {
    name: def.name,
    params: def.params.slice(1).map((p) => ({ ...p, type: specialize(p.type) })),
    result: specialize(def.result)
  }
}

function receiverPath(head) {
  return head.trimEnd().match(/(?<![\w.])([A-Za-z_]\w*(?:\.\w+)*)$/)?.[1] ?? ''
}
function chain(info, dot, end) {
  const symbol = resolve(info, receiverPath(info.before.slice(0, dot)))
  if (['resource', 'model', 'action'].includes(symbol?.kind))
    return { fields: members(info, symbol), methods: [] }
  const context = probe(info, dot, end)
  const type = context?.receiverType ?? symbol?.type
  const fields = members(info, { ...symbol, type })
  const methods = []
  if (type && type !== '?' && type !== 'Action' && !payloadOf(type)) {
    const defs = [
      ...(context?.functions ?? info.index.functions).filter((d) => !info.unavailable.has(d.name)),
      ...library
    ]
    const blocked = new Set(fields.map((f) => f.name))
    for (const b of context?.locals ?? info.scope.values()) {
      if (b.kind === 'action') blocked.add(b.name)
      const fn = callableSignature(b.type)
      if (!fn) continue
      if (defs.some((d) => d.name === b.name)) blocked.add(b.name)
      defs.push({
        name: b.name,
        params: fn.args.map((type, i) => ({ type, name: 'arg' + i })),
        result: fn.result
      })
    }
    if (info.kind === 'fn') blocked.add(info.owner.name)
    for (const d of defs) {
      if (blocked.has(d.name) || d.hidden || d.hostEffects) continue
      const method = methodSignature(d, type)
      if (method) methods.push(method)
    }
  }
  return { fields, methods }
}

function getCall(info) {
  const { before, stack, index, funcs } = info
  const block = stack.at(-1)
  if (block?.ch !== '(') return null
  const head = before.slice(0, block.at).trimEnd()
  const name = head.match(/[\w.]+$/)?.[0]
  if (!name) return null
  if (info.server && Object.hasOwn(widgets, name) && !serverWidgets.includes(name)) return null
  const awaiting = info.inAction && !info.inEdit && /\btry\s+await\s+[\w.]+$/.test(head)
  let def = awaiting
    ? (info.latest ? index.sources : info.mutations).find((d) => d.name === name)
    : Object.hasOwn(widgets, name) && !index.components.some((c) => c.name === name)
      ? { name, params: widgets[name] }
      : [...index.components, ...index.records, ...index.models, ...index.sources, ...funcs].find(
          (d) => d.name === name
        ) || resolve(info, name)
  const method = head.match(/(?<!\.)\.\s*(\w+)$/)
  if (method && !awaiting && !index.sources.includes(def) && def?.kind !== 'action') {
    if (resourcePolicies(head.slice(0, method.index), info.mutations)) {
      const policy = policies.find(([name]) => name === method[1])
      def = policy && {
        name: policy[0],
        policy,
        params: policy[2] ? [{ name: 'duration', type: 'Duration' }] : []
      }
    } else {
      def = chain(info, method.index, info.start + block.at).methods.find((d) => d.name === method[1])
    }
  }
  if (!def?.params) return null
  const boundary = info.server && index.components.includes(def) && !isServer(def)
  let hint = signature(boundary ? { ...def, params: def.params.filter(wireInput) } : def)
  const transform = def.name === 'map' && def.params.find((p) => p.name === 'transform')
  const transformType = transform && callableSignature(transform.type)
  if (transformType?.args?.length === 1) {
    const indexed = { ...def, params: def.params.map((p) =>
      p === transform ? { ...p, type: '(' + transformType.args[0] + ', Int) -> ' + transformType.result } : p
    ) }
    hint += '  |  ' + signature(indexed)
  }
  if (index.components.includes(def)) def = { ...def, params: def.params.filter((p) => !isSlot(p)) }
  const used = new Set()
  let text = '',
    depth = 0,
    n = 0,
    hadNamed = false
  for (const ch of before.slice(block.at + 1)) {
    if (ch === ',' && !depth) {
      if (/^\s*\w+\s*:/.test(text)) hadNamed = true
      used.add(text.match(/^\s*(\w+)\s*:/)?.[1] || def.params[n]?.name)
      n++
      text = ''
    } else {
      text += ch
      if ('({['.includes(ch)) depth++
      if (')}]'.includes(ch)) depth--
    }
  }
  const named = text.match(/^\s*(\w+)\s*:/)?.[1]
  let slot = named ? def.params.find((p) => p.name === named) : def.params[n]
  if (boundary && slot && !wireInput(slot)) slot = undefined
  return { def, used, text, named, slot, hadNamed, boundary, signature: hint }
}

// Completion results are ordinary source edits plus a selection in the new
// text. An earlier checked tree supplies types while syntax is incomplete.
export function complete(source, offset, { ir, explicit = false, all = false } = {}) {
  const caret = Math.max(0, Math.min(offset, source.length))
  const { code: masked, ignored, interpolation } = mask(source, caret)
  const code = markValueBranches(masked)
  const prefix = code.slice(0, caret).match(/[A-Za-z_]\w*$/)?.[0] ?? ''
  const from = caret - prefix.length,
    to =
      caret +
      (prefix || explicit || code[caret - 1] === '.' ? code.slice(caret).match(/^\w*/)[0].length : 0)
  const result = { from, to, prefix, items: [], signature: null, parameter: null }
  if (ignored) return result
  const info = symbolTable(source, code, from, ir)
  info.interpolation = interpolation
  const { index, funcs, owner, kind, server, before, scope, stack, inView, inEdit, inAction, match } =
    info
  const line = before.split('\n').at(-1)
  const indent = line.match(/^\s*/)[0]
  const call = getCall(info)
  result.signature = call
    ? showType(ir?.displayType?.(call.signature) ?? call.signature ?? '') || null
    : null
  result.parameter = call?.slot?.name ?? null
  const dot = before.match(/(?<!\.)\.\s*$/)?.index
  const head = dot === undefined ? null : before.slice(0, dot)
  const receiver = head === null ? null : receiverPath(head) || '.'
  const insertingArg = call && !call.text.trim()
  const target = call?.slot?.type
  const callback = callableSignature(target)
  if (callback) {
    const lambda = call.text.match(/^\s*(?:\w+\s*:\s*)?(?:\(([^)]*)\)|(\w+))\s*=>/)
    if (lambda)
      (lambda[1] ?? lambda[2]).split(',').forEach((param, i) => {
        const [name, annotation] = param.trim().split(/\s*:\s*/)
        const position = i === 1 && call.def.name === 'map' && 'Int'
        if (name && (position || !scope.has(name)))
          scope.set(name, {
            name,
            type: annotation || callback.args[i] || position || '?',
            kind: 'local'
          })
      })
  }
  const payload = payloadOf(target)
  const actionSlot = target === 'Action' || !!payload
  const binding = /\bbind\s+(?:[\w.]+\.)?$/.test(before)
  const values = [...scope.values()]
  const candidates = new Map()
  function add(name, kind, detail = '', text = name, priority = 1) {
    const q = prefix.toLowerCase(),
      k = name.toLowerCase()
    if (!all && q && !k.startsWith(q) && !k.includes(q)) return
    if (!explicit && !all && name === prefix && text === name) return
    if (candidates.has(name) && candidates.get(name).priority >= priority) return
    if (kind === 'component' && /^\s*(?:\{|key\b)/.test(code.slice(to))) text = name
    if (name === 'react' && /^\s*component\b/.test(code.slice(to))) text = name
    if (
      kind === 'keyword' &&
      ['server', 'client'].includes(name) &&
      /^\s*(?:component|fn|source|action)\b/.test(code.slice(to))
    )
      text = name
    if (
      kind === 'keyword' &&
      ['component', 'fn', 'source', 'action'].includes(name) &&
      /^\s+[\w.]+(?:\s*<[^>]*>)?\s*\(/.test(code.slice(to))
    )
      text = name
    const suffix = source.slice(to).match(/^\s*([:({<])/)
    if (
      suffix &&
      text !== name &&
      text.startsWith(name) &&
      text.slice(name.length).trimStart().startsWith(suffix[1])
    )
      text = name
    const rank = (k === q ? 10 : k.startsWith(q) ? 5 : 0) + priority
    detail = showType(ir?.displayType?.(detail) ?? detail)
    candidates.set(name, { name, kind, detail, rank, priority, ...snippet(text, indent) })
  }
  const kw = (names) => names.split(' ').forEach((n) => add(n, 'keyword', '', template(n)))
  const acceptsPayload = (d) =>
    d.kind === 'action' && d.params?.length === 1 && d.params[0].type === payload
  function addSymbol(d) {
    if (!d) return
    const typedInput = payloadOf(d.type)
    if (payload) {
      if (d.kind === 'model') {
        if (!members(info, d).some(acceptsPayload)) return
      } else if (!acceptsPayload(d) && typedInput !== payload) return
    } else if (
      actionSlot &&
      d.type !== 'Action' &&
      !typedInput &&
      !['model', 'resource'].includes(d.kind)
    )
      return
    if (!actionSlot && typedInput) return
    if (target === 'Action' && d.latest)
      add(d.name + '.cancel', 'action', 'Cancel ' + d.name, d.name + '.cancel', 3)
    if (actionSlot && d.kind === 'resource') {
      if (server) return
      return add(d.name + '.retry', 'action', 'Retry ' + d.name, d.name + '.retry', 3)
    }
    if (binding && !['state', 'binding', 'item', 'model', 'field'].includes(d.kind)) return
    if (
      binding &&
      target?.startsWith('Binding<') &&
      simple.includes(d.type) &&
      target !== 'Binding<' + d.type + '>'
    )
      return
    if (inEdit && ['let', 'action', 'resource'].includes(d.kind)) return
    let text = d.name
    if (target === 'Action' && d.params?.length && (d.kind === 'action' || typedInput)) text = callOf(d)
    if (d.kind === 'model' || (binding && d.kind === 'item')) text += '.'
    const weight =
      target === d.type ||
      (payload && d.kind === 'action') ||
      (binding && target === 'Binding<' + d.type + '>')
        ? 4
        : 2
    add(d.name, d.kind, d.params ? signature(d) : d.type, text, weight)
  }
  if (/\b(?:component|model|fn|state|let|action|type|record|own)\s+$/.test(before) && !explicit && !all)
    return result
  const near = code.slice(0, from)
  // The innermost open bracket that a style heading stands before. One pass
  // notes, for each open bracket, where the brackets before it are, so each
  // heading is read on its own and not with all the text before it.
  const open = brackets(near)
  const marks = []
  let any = -1,
    paren = -1,
    beforeParen = -1,
    closed = -1
  for (const m of near.matchAll(/[\[\]{}()]/g)) {
    while (marks.length < open.length && open[marks.length].at === m.index)
      marks.push({ any, paren, beforeParen, closed })
    if (m[0] === '(') {
      beforeParen = any
      paren = m.index
    }
    if (m[0] === ')') closed = m.index
    any = m.index
  }
  let inStyle
  for (let i = marks.length - 1; i >= 0 && !inStyle; i--) {
    const mark = marks[i]
    const heading = near.slice(mark.any + 1, open[i].at)
    inStyle =
      heading.match(/\bstyle\s+\w+\s*:\s*(\w+)\s*$/)?.[1] ||
      heading.match(/Style<(\w+)>\s*=\s*style\s*$/)?.[1] ||
      // Name(... style: style, with no parenthesis after the one that opens it.
      (mark.paren > mark.closed && /style:\s*style\s*$/.test(heading)
        ? near.slice(mark.beforeParen + 1, mark.paren).match(/(\w+)$/)?.[1]
        : undefined)
  }
  const cssTarget = inStyle ?? call?.def?.name
  const addProperties = (name) => {
    for (const [key, type] of Object.entries(styleProperties))
      if (validStyleName(name, key) && !call?.used.has(key)) add(key, 'argument', type, key + ': ', 3)
  }
  if (inStyle && !receiver && !call && !/:\s*$/.test(near)) {
    if (/\bwhen\s+$/.test(near)) {
      for (const cond of [
        'hover',
        'pressed',
        'focusVisible',
        'focusWithin',
        'disabled',
        'reducedMotion',
        'container.width'
      ])
        add(
          cond,
          'keyword',
          'Style condition',
          cond + (cond === 'container.width' ? ' < 480px' : '') + ' { ¦¦ }',
          5
        )
    } else {
      addProperties(inStyle)
      add('when', 'keyword', 'Conditional style', 'when ¦hover¦ {  }', 3)
      add('web', 'keyword', 'Browser styling', 'web { ¦¦ }', 3)
    }
  }
  if (insertingArg && Object.hasOwn(widgets, cssTarget)) {
    addProperties(cssTarget)
    for (const key of ['style', 'part', 'theme', 'themeMode'])
      if (!call.used.has(key))
        add(key, 'argument', key === 'style' ? 'Style<' + cssTarget + '>' : 'Name', key + ': ', 3)
  }
  if (
    Object.hasOwn(standardTokens, receiver) &&
    (inStyle || call || /\btheme\s+\w+\s*\{/.test(near)) &&
    !scope.has(receiver)
  ) {
    const tokens = new Set(Object.keys(standardTokens[receiver]))
    for (const name of Object.keys(ir?.design?.themes?.[ir.design.primary].values ?? {}))
      if (name.startsWith(receiver + '.')) tokens.add(name.split('.')[1])
    for (const m of near.matchAll(/\b(colors|space|radius)\s*\{([^{}]*)\}/g))
      if (m[1] === receiver) for (const t of m[2].matchAll(/\b(\w+)\s*=/g)) tokens.add(t[1])
    for (const t of tokens) add(t, 'field', receiver === 'colors' ? 'Color' : 'Length', t, 7)
  }
  if (!receiver && call?.named === 'style') {
    for (const d of index.functions)
      if (d.result === 'Style<' + call.def.name + '>')
        add(d.name, 'function', d.result, d.namedStyle ? d.name : callOf(d), 8)
    for (const m of near.matchAll(/\bstyle\s+(\w+)\s*:\s*(\w+)/g))
      if (m[2] === call.def.name) add(m[1], 'function', 'Style<' + m[2] + '>', m[1], 9)
  }
  const property = near.match(/\b(\w+)\s*:\s*$/)?.[1]
  if (
    !receiver &&
    property &&
    Object.hasOwn(widgets, cssTarget) &&
    validStyleName(cssTarget, property)
  ) {
    const type = styleProperties[property]
    const groups = type === 'Color' ? ['colors'] : type === 'Length' ? ['space', 'radius'] : []
    for (const group of groups) add(group, 'field', 'Theme tokens', group + '.', 6)
    if (type === 'Stroke')
      add('stroke', 'function', 'Border width and color', 'stroke(¦1px¦, colors.border)', 6)
    if (property === 'outline') add('ring.focus', 'field', 'Keyboard focus indicator', 'ring.focus', 6)
  }
  if (!receiver && call?.named === 'themeMode')
    for (const mode of ['auto', 'light', 'dark']) add(mode, 'keyword', 'Color mode', mode, 6)
  if (!receiver && call?.named === 'theme') {
    const themes = new Set(Object.keys(ir?.design?.themes ?? {}))
    for (const m of near.matchAll(/\btheme\s+(\w+)\s*\{/g)) themes.add(m[1])
    for (const name of themes) add(name, 'theme', 'Design tokens', name, 6)
  }
  const reading = before.match(/\bresource\s+\w+\s*=\s*([\w.]*)$/)
  const { mutations, actionBody } = info
  const writing = inAction && !inEdit && before.match(/\btry\s+await\s+([\w.]*)$/)
  const prior = writing ? actionBody.slice(0, -writing[0].length) : actionBody
  const hasOptimistic = /\boptimistic\s*\{/.test(prior)
  const hasEdit = /\bedit\s*\{/.test(prior)
  const hasWrite = /\btry\s+await\s+(?!store\.write\b)[\w.]+\s*\(/.test(prior)
  const canRead = info.latest && inAction && !inEdit && !hasEdit && !match?.recovery
  const canWrite =
    !info.latest && inAction && !inEdit && !hasEdit && !/\btry\s+await\b/.test(prior) && mutations.length
  const canPerform =
    !info.inParallel &&
    !match?.recovery &&
    (!info.latest || !hasEdit) &&
    inAction &&
    !inEdit &&
    !hasOptimistic &&
    ![...prior.matchAll(/\btry\s+await\s+([\w.]+)\s*\(/g)].some((m) =>
      mutations.some((d) => d.name === m[1])
    )
  if (canPerform && /\blet\s+\w+\s*=\s*$/.test(before))
    add('perform', 'effect', 'Read a host value once in this action', 'perform ¦¦', 3)
  const performing = canPerform && before.match(/\blet\s+\w+\s*=\s*perform\s+([\w.]*)$/)
  const invalidating =
    owner?.mutation && !stack.length && before.match(/\binvalidates\s+((?:[\w.]+\s*,\s*)*)([\w.]*)$/)
  // Names in a contract may be qualified or aliased. Complete the part
  // after the dot, preserving an existing call and its arguments.
  function offerContracts(contracts, path, role, used) {
    for (const d of contracts) {
      if (!d.name.startsWith(path) || used?.has(d.name)) continue
      const name = d.name.slice(path.length)
      const text = used ? name : callOf({ ...d, name })
      const tail = code.slice(to).match(/^\.\w[\w.]*/)?.[0]
      if (tail && name.endsWith(tail)) add(name.slice(0, -tail.length), role, signature(d), undefined, 4)
      else add(name, role, signature(d), text, 4)
    }
  }
  const usedPolicies = head === null ? null : resourcePolicies(head, mutations)
  function offerSlots(namesOnly) {
    const slots = slotContext(info, to)
    if (!slots) return
    const lead = namesOnly ? '' : 'slot '
    const blockFollows = /^\s*\{/.test(source.slice(to))
    if (!blockFollows)
      for (const p of slots.own)
        add(lead + p.name, 'slot', owner.name + ' · ' + p.type, lead + p.name, 3)
    for (const p of slots.supplied) {
      // Keep 'slot …' discoverable when explicitly typed, but present
      // only one spelling per receiving slot in ordinary view completion.
      const name = namesOnly
        ? p.name
        : prefix && 'slot'.startsWith(prefix) && !p.name.startsWith(prefix)
          ? 'slot ' + p.name
          : slotLabel(p.name)
      const forward = !blockFollows && slots.own.some((input) => input.name === p.name)
      if (forward && p.name === 'children') continue
      const content = forward ? ' { ¦slot ' + p.name + '¦ }' : ' {\n    ¦¦\n}'
      add(name, 'slot', slots.callee.name + ' · ' + p.type, name + content, 4)
    }
    if (namesOnly) {
      const ownerOfSlot = slots.supplied.length ? slots.callee : owner
      result.signature = ir?.displayType?.(signature(ownerOfSlot)) ?? signature(ownerOfSlot)
    }
  }
  const completedRead =
    !server &&
    !inEdit &&
    !match?.recovery &&
    (inAction
      ? before.match(/\btry\s+await\s+([\w.]+)\s*\([^{}]*\)\s*$/)
      : before.match(/\bresource\s+\w+\s*=\s*([\w.]+)\s*\([^{}]*\)\s*$/))
  const failureType =
    completedRead &&
    (inAction && !info.latest ? mutations : index.sources).find((d) => d.name === completedRead[1])
      ?.failureType
  if (failureType && !/^\s*recover\b/.test(code.slice(to))) {
    const sum = index.unions.find((u) => u.name === failureType.split('<')[0])
    const cases =
      sum?.variants.map(
        (v) =>
          v.name +
          (v.types.length ? '(' + v.types.map((_, i) => 'detail' + (i + 1)).join(', ') + ')' : '') +
          ' => fail "Request failed"'
      ) ?? []
    const body = cases.join('\n    ').replace('Request failed', '¦Request failed¦')
    add('recover', 'keyword', 'Handle ' + failureType, 'recover {\n    ' + body + '\n}', 6)
  }
  if (match?.recovery && /=>\s*$/.test(before)) {
    if (!match.mutation)
      add(
        'retry',
        'keyword',
        'Retry this failure, then fall back',
        'retry ¦2¦ after 500ms else fail "Request failed"',
        5
      )
    add('fail', 'keyword', 'Report a public failure message', 'fail "¦Request failed¦"', 5)
  }
  if (match?.mutation && /=>\s*$/.test(before)) {
    // A server refusal must never suggest a substitute confirmation or retry.
    result.items = [candidates.get('fail')].filter(Boolean)
    return result
  }
  if (inView && !call && /\bslot\s+$/.test(before)) offerSlots(true)
  else if (call?.def.policy) {
    const [, detail, value] = call.def.policy
    if (value && insertingArg) add(value.replaceAll('¦', ''), 'argument', detail, value, 3)
  } else if (invalidating) {
    const tail = code.slice(to).match(/^(?:\s*,\s*[\w.]+)*/)[0]
    const used = new Set((invalidating[1] + tail).split(',').map((s) => s.trim()))
    offerContracts(
      index.sources.filter((d) => !isServer(d)),
      invalidating[2],
      'source',
      used
    )
  } else if (performing) {
    if (!performing[1])
      for (const d of funcs) {
        if (d.hidden || d.js || !(d.hostEffects || d.params?.some((p) => p.type.startsWith('('))))
          continue
        if (library.includes(d) && !prefix) continue
        add(d.name, 'function', signature(d), callOf(d), 3)
      }
    for (const [op, def] of Object.entries(hostOperations)) {
      if (!op.startsWith(performing[1])) continue
      const name = op.slice(performing[1].length)
      add(
        name,
        'effect',
        op + ' → ' + def.result + ' · ' + def.effect,
        name + (def.params.length ? '(¦1¦, 6)' : '()'),
        4
      )
    }
  } else if (writing) {
    if (canRead) offerContracts(index.sources, writing[1], 'source')
    if (canWrite) offerContracts(mutations, writing[1], 'mutation')
    if (info.single && !server && !hasOptimistic && !hasWrite && !/\blet\s+\w+\s*=\s*$/.test(prior)) {
      if (writing[1] === 'store.') add('write', 'effect', 'write(value)', 'write(¦¦)')
      else if (!writing[1])
        add('store.write', 'effect', 'Write to storage in a single action', 'store.write(¦¦)')
    }
  } else if (canRead && /\btry\s+$/.test(before)) {
    add('await', 'keyword', 'Read from a source', 'await ¦¦')
  } else if (canRead && /\blet\s+\w+\s*=\s*$/.test(before)) {
    add('try', 'keyword', 'Capture a source result', 'try await ¦¦', 4)
  } else if (canWrite && /\btry\s+$/.test(before)) {
    add('await', 'keyword', 'Await a server action', 'await ¦¦')
  } else if (canWrite && hasOptimistic && /\blet\s+\w+\s*=\s*$/.test(before)) {
    add('try', 'keyword', 'Capture the server result', 'try await ¦¦', 4)
  } else if (reading) {
    offerContracts(
      index.sources.filter((s) => !server || !s.failureType),
      reading[1],
      'source'
    )
  } else if (usedPolicies) {
    if (!server)
      for (const [name, detail, value] of policies)
        if (!usedPolicies.has(name)) add(name, 'modifier', detail, name + '(' + value + ')', 3)
  } else if (receiver) {
    const { fields, methods } = chain(info, dot, to)
    fields.forEach(addSymbol)
    if (!binding && !actionSlot)
      for (const d of methods) add(d.name, 'function', signature(d), callOf(d), 1)
  } else if (kind === 'source' && !server && /\bthrows\s+$/.test(before)) {
    for (const u of index.unions)
      if (!u.hidden) add(u.name, 'type', 'Expected failures', u.name + (u.param ? '<¦String¦>' : ''))
  } else if (info.inEffect) {
    for (const n of [
      'State',
      'Server',
      'Read',
      'Storage',
      'Time',
      'Random',
      'Log',
      'Network',
      'DOM',
      'Foreign',
      'Async',
      'Fail'
    ])
      add(n, 'effect')
  } else if (
    /(?:\b(?:let|state)\s+\w+\s*:\s*|->\s*|\b(?:List|Binding|Action)\s*<\s*)$/.test(before) ||
    (/[\w]+\s*:\s*$/.test(before) &&
      (!call ||
        (!inView &&
          !inAction &&
          /\b(?:component|action|model|fn|source)\s+[\w.]+\s*\([^)]*$/.test(before))))
  ) {
    const isProp =
      kind === 'component' && stack.length === 1 && stack[0].ch === '(' && /:\s*$/.test(before)
    const nested = /\b(?:List|Binding|Action)\s*<\s*$/.test(before)
    if (isProp && !server) {
      add('View', 'type', 'Required view block')
      if (!/^\s*\?/.test(source.slice(to))) add('View?', 'type', 'Optional view block')
      if (!/^\s*</.test(source.slice(to)))
        add('Action<T>', 'type', 'One typed event payload', 'Action<¦String¦>')
    }
    for (const t of [
      ...simple.filter(
        (type) =>
          !(
            (nested || (server && isProp) || kind === 'source') &&
            ['Binding', 'Action', 'Paths'].includes(type)
          ) && !(isProp && owner.react && type === 'Binding')
      ),
      ...index.records.filter((r) => !r.hidden).map((d) => d.name),
      ...index.unions.filter((u) => !u.hidden).map((d) => d.name)
    ])
      add(t, 'type', '', template(t))
  } else if (/\bown\s+\w+\s*=\s*$/.test(before)) {
    for (const d of index.models) add(d.name, 'model', signature(d), callOf(d))
  } else if (!stack.length && !/=\s*[^{}\n]*$/.test(before)) {
    const placement = before.match(/\b(server|client)\s+$/)?.[1]
    if (placement) {
      add(
        'component',
        'keyword',
        placement + ' component declaration',
        template(placement).slice(placement.length + 1)
      )
      if (placement === 'server') {
        kw('fn source')
        add(
          'action',
          'keyword',
          'Server action contract',
          'action catalog.¦rename¦(id: Int, title: String) -> String'
        )
      }
    } else if (/\breact\s+$/.test(before))
      add(
        'component',
        'keyword',
        'React component declaration',
        template('react').slice('react '.length)
      )
    else {
      if (kind === 'source' && !server && /->\s*[\w<>]+\s+$/.test(before))
        add(
          'throws',
          'keyword',
          'Declare expected failures',
          'throws ¦' + (index.unions[0]?.name ?? 'Problem') + '¦',
          3
        )
      if (owner?.mutation && /->\s*[\w<>]+(?:\s+throws\s+[\w<>]+)?\s+$/.test(before))
        add(
          'invalidates',
          'keyword',
          'Refresh public sources after a successful write',
          /^\s*[\w.]/.test(code.slice(to)) && code.slice(from, to) === 'invalidates'
            ? 'invalidates'
            : 'invalidates ¦¦',
          3
        )
      kw('component server client react fn model record type source style theme')
    }
  } else {
    if (insertingArg)
      for (const p of call.def.params)
        if (!p.positional && !call.used.has(p.name) && (!call.boundary || wireInput(p)))
          add(
            p.name,
            'argument',
            p.type + (p.optional ? ' · optional' : ''),
            p.name + ': ',
            /^\s*:/.test(code.slice(to)) ? 5 : 3
          )
    const afterValue =
      inAction &&
      !match &&
      /[\w"\]]\s+$/.test(source.slice(0, from)) &&
      /\b\w+\s*=(?!=|>)[^{}]*$/.test(before) &&
      !/\b(?:try|let|await|edit|optimistic)\s+$/.test(before)
    const statement =
      !call &&
      stack.at(-1)?.ch === '{' &&
      !/\b(?:if|match|in|key|bind)\s+$/.test(before) &&
      (!line.trim() ||
        afterValue ||
        /"\s*$/.test(source.slice(from - line.length, from)) ||
        /[{}]$|=>\s*$|\)\s*$|\bslot\s+\w+\s*$/.test(line.trimEnd()))
    if (insertingArg && call.hadNamed) {
      // Further positional values would be illegal. Only unused names remain.
    } else if (statement && inView) {
      const act = values.find((x) => x.type === 'Action' && !x.params?.length)?.name
      const fields = (t) =>
        values.find((x) => ['state', 'binding'].includes(x.kind) && x.type === t)?.name
      const examples = {
        Button: act
          ? 'Button("¦Press¦", onPress: ' + act + ')'
          : 'Button("Press", onPress: ¦handlePress¦)',
        TextField: 'TextField("¦Label¦", bind ' + (fields('String') || 'text') + ')',
        Slider: 'Slider("¦Level¦", bind ' + (fields('Int') || 'level') + ', 0..100)',
        Toggle: 'Toggle("¦Enabled¦", bind ' + (fields('Bool') || 'enabled') + ')',
        Pager: 'Pager("¦Results¦", bind ' + (fields('Int') || 'page') + ', pages: 1)',
        Select: 'Select("¦Choice¦", bind ' + (fields('String') || 'choice') + ', ["One", "Two"])',
        Link: 'Link("¦Read more¦", to: "/")',
        Image: 'Image("¦/photo.jpg¦", alt: "")',
        Time: 'Time(¦date(2026, 1, 1)¦)',
        Palette: 'Palette("¦Ink¦", bind ' + (fields('Color') || 'ink') + ')',
        Plot: 'Plot(¦paths¦, ink: ' + (fields('Color') || '#67e8cb') + ')'
      }
      for (const [name, params] of Object.entries(widgets))
        if (!server || serverWidgets.includes(name))
          add(name, 'view', signature({ name, params }), examples[name] ?? template(name), 2)
      for (const c of index.components) {
        if (c.name === owner?.name) continue
        const alias = c.hostName && c.hostName !== c.name ? ' ' + c.hostName : ''
        const label = c.react
          ? 'React' + alias + ' · '
          : isServer(c)
            ? 'Server · '
            : c.placement === 'client' || server
              ? 'Client · '
              : ''
        add(
          c.name,
          'component',
          label + signature(server ? { ...c, params: c.params.filter(wireInput) } : c),
          componentCall(c),
          3
        )
      }
      offerSlots(false)
      kw('if for match')
    } else if (statement && !inEdit && !inAction && ['component', 'model'].includes(kind) && !match) {
      if (server) kw('let view')
      else kw(kind === 'model' ? 'state let action single' : 'state let action single view own')
      if (!server && index.sources.length && ['component', 'model'].includes(kind)) kw('latest')
      if (kind === 'component' && !server && !mutations.length) kw('resource')
      else if (kind === 'component') {
        const provider =
          index.sources.find(isServer) ?? index.sources.find((s) => !server || !s.failureType)
        const args = (provider?.params ?? []).map((p) => p.name)
        add(
          'resource',
          'keyword',
          server ? 'Server read' : 'Read a source',
          'resource ¦results¦ = ' + (provider ? provider.name + '(' + args.join(', ') + ')' : '')
        )
      }
    } else if (statement && inAction && !inEdit && !(match?.recovery && /=>\s*$/.test(before))) {
      if (info.latest) {
        if (canRead) {
          if (info.inParallel) add('let', 'keyword', 'Read in parallel', 'let ¦value¦ = try await ')
          else kw(hasWrite ? 'let edit parallel' : 'let parallel')
          add('try', 'keyword', 'Read from a source', 'try await ¦¦')
        }
      } else if (hasWrite) {
        if (!hasEdit) kw('edit')
      } else if (canWrite) {
        if (!hasOptimistic) {
          kw('let edit')
          if (values.some((d) => d.kind === 'state')) kw('optimistic')
        } else add('let', 'keyword', 'Capture the server result', 'let ¦accepted¦ = try await ')
        add('try', 'keyword', 'Call a server action', 'try await ¦¦')
      } else if (!server) kw('edit let try if return')
    } else {
      if (canWrite && /\blet\s+\w+\s*=\s*$/.test(before))
        add('try', 'keyword', 'Capture the server result', 'try await ¦¦', 4)
      if (target?.startsWith('?<') || /:\s*[\w<>]+\?\s*=\s*$/.test(before))
        add('none', 'value', 'No value', 'none', 3)
      if (target?.startsWith('Binding<') && !binding) add('bind', 'keyword', target, 'bind ', 4)
      const declaration = [
        ...line.matchAll(/\b(state|let|own|resource)\s+\w+\s*(?::\s*[\w<>]+\??)?\s*=/g)
      ].at(-1)
      const assigned =
        inEdit && statement && (info.optimistic || hasWrite)
          ? new Set(
              [...before.slice(stack.at(-1).at + 1).matchAll(/\b(\w+)\s*=(?!=|>)/g)].map((m) => m[1])
            )
          : null
      for (const d of values) {
        if (
          match?.recovery &&
          !['local', 'item'].includes(d.kind) &&
          !(d.kind === 'input' && info.actionInputs.has(d.name))
        )
          continue
        if (
          declaration?.[1] === 'state' &&
          !/[{}]/.test(line.slice(declaration.index)) &&
          !['input', 'local'].includes(d.kind)
        )
          continue
        if (assigned) {
          const field = d.name
          if (d.kind !== 'state' || assigned.has(field)) continue
          add(field, 'state', d.type, /^\s*=/.test(code.slice(to)) ? field : field + ' = ', 4)
          continue
        }
        if (inEdit && statement && !['state', 'model', 'binding'].includes(d.kind)) continue
        addSymbol(d)
      }
      if (!actionSlot && !binding && !(inEdit && statement)) {
        const expectsCallback = callback && !call.text.includes('=>')
        if (expectsCallback) {
          const names = callback.args.map((_, i) => (i ? 'item' + (i + 1) : 'item'))
          const head =
            call.def.name === 'reduce'
              ? '(sum, item)'
              : names.length === 1
                ? 'item'
                : '(' + names.join(', ') + ')'
          add('lambda', 'function', target, head + ' => ¦¦', 4)
        }
        for (const d of [...funcs, ...index.records]) {
          if (d.name === owner?.name || d.hidden) continue
          if (
            d.hostEffects &&
            !owner?.hostEffects &&
            !(inAction && !inEdit && /\blet\s+\w+\s*=\s*perform\s+[\w.]+\s*\([^{}]*$/.test(before))
          )
            continue
          const reference = expectsCallback && index.functions.includes(d)
          const preferred =
            reference &&
            d.params.length === callback.args.length &&
            (!d.params.length || methodSignature(d, callback.args[0]))
          add(
            d.name,
            d.result ? 'function' : 'record',
            signature(d),
            reference ? d.name : callOf(d),
            preferred ? 3 : 1
          )
        }
        for (const u of index.unions)
          if (!u.hidden)
            for (const v of u.variants)
              if (!match?.recovery || match.sum !== u)
                add(v.name, 'case', u.name, v.name + (v.types.length ? '(¦¦)' : ''), 2)
        kw('true false match')
      }
    }
    if (match?.sum && !match.sum.hidden && !call && !/=>\s*$/.test(before)) {
      if (match.recovery && (!match.body.trim() || !line.trim())) candidates.clear()
      for (const v of match.sum.variants) {
        if (new RegExp('\\b' + v.name + '(?:\\s*\\([^)]*\\))?\\s*=>').test(match.body)) continue
        add(
          v.name,
          'case',
          match.sum.name,
          v.name +
            (v.types.length
              ? '(' + v.types.map((_, i) => (i ? 'value' + i : 'value')).join(', ') + ')'
              : '') +
            (match.mutation ? ' => fail "¦Request failed¦"' : ' => ¦¦'),
          5
        )
      }
    }
  }
  if (explicit || prefix || receiver || all)
    result.items = [...candidates.values()].sort(
      (a, b) => b.rank - a.rank || a.name.localeCompare(b.name)
    )
  if (!all && prefix) {
    const matches = result.items.filter((i) => i.name.toLowerCase().startsWith(prefix.toLowerCase()))
    if (matches.length) result.items = matches
  }
  return result
}

function distance(a, b) {
  // Adjacent transpositions are common when editing an identifier.
  const rows = [Array.from({ length: b.length + 1 }, (_, i) => i)]
  for (let i = 1; i <= a.length; i++) {
    const row = [i]
    for (let j = 1; j <= b.length; j++) {
      const transposed = i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]
      row.push(
        Math.min(
          row[j - 1] + 1,
          rows[i - 1][j] + 1,
          rows[i - 1][j - 1] + Number(a[i - 1] !== b[j - 1]),
          transposed ? rows[i - 2][j - 2] + 1 : Infinity
        )
      )
    }
    rows.push(row)
  }
  return rows.at(-1).at(-1)
}
function spelling(source, at, word, ir, code) {
  if (!/^[A-Za-z_]\w{1,49}$/.test(word)) return
  const { items } = complete(source, at + word.length, { ir, all: true })
  const ranks = []
  const max = word.length > 5 ? 2 : 1
  for (const item of items.slice(0, 300)) {
    if (item.name === word || Math.abs(item.name.length - word.length) > max) continue
    if (code === 'E0210' && !['component', 'view'].includes(item.kind)) continue
    if (code === 'E0302' && item.kind !== 'argument') continue
    if (code === 'E1001' && item.kind !== 'slot') continue
    if (code === 'E0313' && item.kind !== 'function') continue
    if (code === 'E0701' && item.kind !== 'modifier') continue
    if (code === 'E1202' && item.kind !== 'source') continue
    if (code === 'E1204' && item.kind !== 'mutation') continue
    const diff = distance(item.name.toLowerCase(), word.toLowerCase())
    if (diff <= max) ranks.push({ name: item.name, diff })
  }
  ranks.sort((a, b) => a.diff - b.diff)
  if (ranks.length && ranks[0].diff !== ranks[1]?.diff) return ranks[0].name
}
export function issueAt(error, source, ir) {
  const { code = 'Runtime', message, hint = '' } = error
  let at = Math.max(0, Math.min(error.at || 0, source.length))
  // Contract errors point at the start of a qualified name. Repair only
  // the final identifier so a fix cannot silently switch namespaces.
  let contract = code === 'E1204' || (code === 'E1202' && !message.startsWith('Repeated'))
  if (contract) {
    const path = source.slice(at).match(/^\w+(?:\s*\.\s*\w+)*/)?.[0]
    if (path) {
      const name = path.replace(/\s/g, '')
      // A declared contract in the wrong position isn't a typo.
      contract = !indexSource(source, mask(source, at).code, ir).sources.some((d) => d.name === name)
      at += path.length - path.match(/\w+$/)[0].length
    }
  }
  const member = code === 'E0204' && message.match(/has no field '(\w+)'/)
  if (member) {
    const suffix = source.slice(at).match(/^\w+(?:\s*\.\s*\w+)*/)?.[0] ?? ''
    const pieces = [...suffix.matchAll(/\.\s*(\w+)/g)]
    const bad = pieces.find((m) => m[1] === member[1])
    if (bad) at += bad.index + bad[0].length - member[1].length
  }
  const token =
    (source[at] === '"' && source.slice(at, Math.max(at, stringEnd(source, at)))) ||
    (source
      .slice(at)
      .match(
        /^(?:"(?:[^"\\\n]|\\.)*"|#[\da-fA-F]{6}|\d+px\b|\d+\.\d+|\w+|=>|->|==|!=|<=|>=|\+=|-=|\*=|&&|\|\||\.\.|[\ud800-\udbff][\udc00-\udfff]|.)/
      )?.[0] ??
      '')
  const issue = { code, message, hint, at, end: at + token.length }
  if (
    contract ||
    ['E0202', 'E0203', 'E0204', 'E0210', 'E1001'].includes(code) ||
    (code === 'E0313' && message.startsWith('Unknown chain')) ||
    (code === 'E0701' && message.startsWith('Unknown or repeated resource modifier')) ||
    (code === 'E0302' && message.startsWith('Unknown or repeated argument'))
  ) {
    const text = spelling(source, at, token, ir, code)
    if (text) issue.fix = { text, label: 'Replace with ' + text }
  }
  if (at === source.length) {
    const missing = message.match(/^(?:Missing|Expected) '([)\]}])'/)
    if (missing) issue.fix = { text: missing[1], label: 'Insert ' + missing[1] }
    else if (message.endsWith('or a closing brace')) issue.fix = { text: '}', label: 'Insert }' }
  }
  return issue
}
// Report every independent problem, then look behind unambiguous typos in a
// throwaway copy. Return only positions in the unmodified input. No repair is
// applied to the user's buffer until accepted in the editor.
export function diagnostics(source, { ir, error } = {}) {
  const found = []
  // Repairs so far, in order. Each shifts everything after it.
  let working = source,
    repairs = []
  const original = (at) => {
    let shift = 0
    for (const r of repairs) {
      if (at < r.at) break
      if (at < r.at + r.length) return null
      shift += r.length - r.removed
    }
    return at - shift
  }
  for (let round = 0; round < 5; round++) {
    if (!error) {
      try {
        compile(working, { wasm: false })
        break
      } catch (e) {
        error = e
      }
    }
    const fixes = []
    for (const e of allErrors(error)) {
      const issue = issueAt(e, working, ir)
      const at = original(issue.at)
      if (at === null) continue
      const known = found.find((x) => x.at === at)
      // Repairing one name can reveal what a later misspelling meant.
      if (known && (known.fix || !issue.fix || known.message !== issue.message)) continue
      if (issue.fix && issue.at !== issue.end) fixes.push({ ...issue })
      if (known) {
        known.fix = issue.fix
        continue
      }
      issue.end += at - issue.at
      issue.at = at
      const lines = source.slice(0, at).split('\n')
      issue.line = lines.length
      issue.column = lines.at(-1).length + 1
      found.push(issue)
    }
    if (!fixes.length) break
    for (const { at, end, fix } of fixes.sort((a, b) => b.at - a.at)) {
      working = working.slice(0, at) + fix.text + working.slice(end)
      const shift = fix.text.length - (end - at)
      repairs = repairs.map((r) => (r.at > at ? { ...r, at: r.at + shift } : r))
      repairs.push({ at, length: fix.text.length, removed: end - at })
    }
    repairs.sort((a, b) => a.at - b.at)
    error = null
  }
  return found.sort((a, b) => a.at - b.at)
}
