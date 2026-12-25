import { widgets } from './check.mjs'

// Preserve offsets in unfinished lines. Quoted labels are data, including
// braces and slashes. Leave one marker so a completed label counts as a token.
function mask(source, caret) {
  const chars = source.split('')
  let mode
  for (let i = 0; i < source.length; i++) {
    const c = source[i]
    if (i === caret && mode) return null
    if (c === '\n') mode = null
    else if (mode) {
      chars[i] = ' '
      if (mode === 'string') {
        if (c === '"') mode = null
        else if (c === '\\' && source[i + 1] && source[i + 1] !== '\n') {
          if (i + 1 === caret) return null
          chars[++i] = ' '
        }
      }
    } else if (c === '"') {
      mode = 'string'
      chars[i] = '@'
    } else if (c === '/' && source[i + 1] === '/') {
      mode = 'comment'
      chars[i] = ' '
    }
  }
  return caret === source.length && mode ? null : chars.join('')
}

function labelsIn(component, components) {
  const labels = new Map(),
    seen = new Set()
  function visit(v) {
    if (!v || typeof v !== 'object' || seen.has(v)) return
    seen.add(v)
    if (v.k === 'widget') {
      const value = v.args?.find((a) => a.name === 'text' || a.name === 'label')?.value
      if (value?.k === 'format' && value.parts.every((p) => typeof p === 'string')) {
        if (!labels.has(v.name)) labels.set(v.name, new Set())
        labels.get(v.name).add(value.parts.join(''))
      }
      visit(components.find((c) => c.name === v.name)?.views)
    }
    for (const item of Object.values(v)) visit(item)
  }
  visit(component?.views)
  return labels
}

const scalar = new Map([
  ['Int', '0'],
  ['Float', '0.0'],
  ['Length', '1px'],
  ['String', '""'],
  ['Color', '#000000'],
  ['Bool', 'true'],
  ['Date', '"2026-01-01"'],
  ['Instant', '"2026-01-01T00:00:00Z"'],
  ['TimeOfDay', '"09:00:00"'],
  ['DateTime', '"2026-01-01T09:00:00"'],
  ['Duration', '30s']
])
function sample(type) {
  if (type?.startsWith('?<')) return 'none'
  return scalar.get(type) ?? (type?.startsWith('List<') ? '[]' : '')
}
function callText(name, params) {
  const args = params.filter((p) => !p.init && p.type !== 'View?')
  return (
    name +
    '(' +
    args.map((p) => p.name + ': ' + (sample(p.type) || p.type.split('<')[0] + '()')).join(', ') +
    ')'
  )
}
function signature(d) {
  return (
    d.name +
    '(' +
    d.params.map((p) => p.name + ': ' + p.type).join(', ') +
    ')' +
    (d.result ? ' -> ' + d.result : '') +
    (d.failureType ? ' throws ' + d.failureType : '')
  )
}

// Find an open argument list without demanding a valid test file. Ignore
// commas inside finished constructors and list literals.
function callSite(body) {
  let depth = 0,
    end = body.length
  const args = []
  for (let i = end - 1; i >= 0; i--) {
    const c = body[i]
    if (c === ')' || c === ']') depth++
    else if (c === '(' || c === '[') {
      if (depth) {
        depth--
        continue
      }
      if (c === '[') return null
      const name = body
        .slice(0, i)
        .trimEnd()
        .match(/\b([\w.]+)$/)?.[1]
      if (!name) return null
      args.unshift(body.slice(i + 1, end).trim())
      return { name, args }
    } else if (c === ',' && !depth) {
      args.unshift(body.slice(i + 1, end).trim())
      end = i
    }
  }
  return null
}

export function completeTests(source, offset, { ir, explicit = false } = {}) {
  const caret = Math.max(0, Math.min(offset, source.length))
  const result = { from: caret, to: caret, prefix: '', items: [], signature: null, parameter: null }
  const code = source.length <= 100000 ? mask(source, caret) : null
  if (code === null) return result
  const left = code.slice(0, caret),
    prefix = left.match(/\b[A-Za-z_]\w*$/)?.[0] ?? ''
  const from = caret - prefix.length
  const to =
    caret + (prefix || explicit || left.endsWith('.') ? code.slice(caret).match(/^\w*/)[0].length : 0)
  Object.assign(result, { from, to, prefix })
  const before = code.slice(0, from),
    suffix = code.slice(to).trimStart()
  const start = before.lastIndexOf('{')
  const inside = start > before.lastIndexOf('}')
  const body = inside ? before.slice(start + 1) : before
  const indent = body.slice(body.lastIndexOf('\n') + 1).match(/^\s*/)[0]
  const results = new Map()
  function add(name, kind, detail = '', text = name, focus, priority = 1) {
    if (!name || results.has(name) || !name.toLowerCase().startsWith(prefix.toLowerCase())) return
    const rest = suffix.match(/^(?:\.\w+)+/)?.[0]
    if (rest && name.endsWith(rest) && name !== rest) {
      name = name.slice(0, -rest.length)
      text = name
      if (results.has(name)) return
    }
    const tail = text.slice(name.length).trimStart()
    if (
      text.startsWith(name) &&
      ((kind === 'keyword' && /^(?:mount|take|let|advance)$/.test(name) && /^\w/.test(suffix)) ||
        (text.endsWith(' ') && /^\s/.test(code.slice(to)) && tail === '') ||
        (suffix && '(:.'.includes(suffix[0]) && tail.startsWith(suffix[0])) ||
        (suffix.startsWith('==') && tail.startsWith('==')) ||
        (/^with\b/.test(suffix) && tail.startsWith('with ')) ||
        (tail.startsWith('"') && suffix.startsWith('@')))
    )
      text = name
    if (!explicit && name === prefix && text === name) return
    let point = text.length,
      length = 0
    if (focus && text.includes(focus) && (text !== name || focus === '""')) {
      point = text.indexOf(focus, text === name ? 0 : name.length)
      if (point < 0) point = text.indexOf(focus)
      if (focus === '""') point++
      else length = focus.length
    }
    const rank = priority + (name === prefix ? 5 : 0)
    results.set(name, { name, kind, detail, text, select: [point, point + length], priority, rank })
  }
  function finish() {
    if (explicit || prefix || left.endsWith('.'))
      result.items = [...results.values()].sort(
        (a, b) => b.rank - a.rank || a.name.localeCompare(b.name)
      )
    return result
  }

  const files = ir?.project?.files ?? []
  const names = new Map()
  for (const file of files) for (const [name, id] of Object.entries(file.symbols)) names.set(id, name)
  const displayType = (t) => t?.replace(/[A-Za-z_]\w*/g, (key) => names.get(key) ?? key)
  const publicName = (d) => ({
    ...d,
    name: names.get(d.name) ?? d.name,
    params: d.params.map((p) => ({ ...p, type: displayType(p.type) })),
    result: displayType(d.result),
    failureType: displayType(d.failureType)
  })
  const components = ir?.components ?? []
  const mounts = components
    .filter(
      (c) =>
        !c.react &&
        c.placement !== 'server' &&
        c.params.every(
          (p) =>
            p.init || p.type === 'View?' || !/^(?:Action|Binding|Paths|View|Style)(?:$|<)/.test(p.type)
        )
    )
    .map(publicName)
  const providers = (ir?.sources ?? []).filter((d) => d.placement !== 'server').map(publicName)
  const defaultMount = mounts.find((c) => c.name === ir?.entry) ?? mounts[0]
  const mountText = defaultMount ? callText(defaultMount.name, defaultMount.params) : 'App()'
  const fileName = ir?.project?.entry ?? (ir?.entry ?? 'App') + '.frame'
  if (!inside) {
    if (!/\bimport\s*@/.test(body))
      add('import', 'keyword', 'Program under test', 'import "./' + fileName + '"', fileName)
    else
      add(
        'test',
        'keyword',
        'A new isolated test',
        'test "description" {\n' +
          indent +
          '    mount ' +
          mountText +
          '\n' +
          indent +
          '    expect Title()\n' +
          indent +
          '}',
        'description'
      )
    return finish()
  }
  const mounted = body.match(/\bmount\s+(\w+)\s*\(/)?.[1]
  const component = mounts.find((c) => c.name === mounted)
  const labels = labelsIn(component, components)
  const firstLabel = (k) => JSON.stringify(labels.get(k)?.values().next().value ?? '')
  function addLabels(widget) {
    for (const name of labels.get(widget) ?? []) add(name, 'label', widget, JSON.stringify(name))
  }
  function cases(type) {
    const sum = ir?.unions.find((u) => displayType(u.name) === type?.split('<')[0])
    return (sum?.variants ?? []).map((v) => {
      const args = v.types.map(
        (t) => sample(t === sum.param ? type.slice(type.indexOf('<') + 1, -1) : t) || t + '()'
      )
      return {
        name: v.name,
        text: v.name + (args.length ? '(' + args.join(', ') + ')' : ''),
        focus: args[0]
      }
    })
  }
  function literal(type) {
    const variants = cases(type)
    if (variants.length) {
      for (const v of variants) add(v.name, 'case', type, v.text, v.focus)
      return
    }
    if (type === 'Bool') for (const b of ['true', 'false']) add(b, 'value', type)
    else if (type === 'String') add('""', 'value', type, '""', '""')
    else if (sample(type)) add(sample(type), 'value', type)
  }
  function offerCall(d, name, kind) {
    const first = d.params.find((p) => !p.init && p.type !== 'View?')
    add(name, kind, signature(d), callText(name, d.params), sample(first?.type) || first?.type)
  }
  const site = callSite(body)
  if (site) {
    const def = mounts.find((c) => c.name === site.name) ?? providers.find((p) => p.name === site.name)
    if (def) {
      result.signature = signature(def)
      const remaining = new Set(def.params.map((p) => p.name))
      const current = site.args.pop()
      let named = false
      for (const [i, arg] of site.args.entries()) {
        const label = arg.match(/^(\w+)\s*:/)?.[1]
        if (label) named = true
        remaining.delete(label ?? def.params[i]?.name)
      }
      const key = current.match(/^(\w+)\s*:/)?.[1]
      const param = key
        ? def.params.find((p) => p.name === key)
        : named
          ? def.params.find((p) => remaining.has(p.name))
          : def.params[site.args.length]
      result.parameter = param?.name ?? null
      if (current === '')
        for (const p of def.params)
          if (remaining.has(p.name)) add(p.name, 'argument', p.type, p.name + ': ', null, 2)
      if ((!current && !named) || (key && current.endsWith(':'))) literal(param?.type)
    } else if (Object.hasOwn(widgets, site.name)) {
      // A Time is found by the words a reader sees, though it takes no text.
      const arg =
        widgets[site.name].find((p) => p.name === 'label' || p.name === 'text') ??
        (site.name === 'Time' ? { name: 'text' } : undefined)
      if (arg) {
        result.signature = site.name + '(' + arg.name + ': String)'
        result.parameter = arg.name
        addLabels(site.name)
      }
    }
    return finish()
  }

  const handles = new Map()
  for (const match of body.matchAll(
    /\blet\s+(\w+)\s*=\s*take\s+([\w.]+)\s*\(|\b(?:resolve|reject)\s+(\w+)\s+with\b(?=\s*\S)/g
  )) {
    if (match[1])
      handles.set(
        match[1],
        providers.find((p) => p.name === match[2])
      )
    else handles.delete(match[3])
  }
  const provider = body.match(/\b(take|calls)\s+([\w.]*\.)?$/)
  const action = body.match(/\b(resolve|reject)\s+(\w+)\s+(with\s+)?$/)
  const assertion = body.match(/\bexpect\s+(?:(absent|enabled|disabled)\s+)?([\w.]*\.)?$/)
  if (/\bmount\s+$/.test(body)) for (const c of mounts) offerCall(c, c.name, 'component')
  else if (!mounted) {
    if (!body.trim())
      add('mount', 'keyword', 'Mount a client component', 'mount ' + mountText, mountText)
  } else if (provider) {
    const receiver = provider[2] ?? ''
    for (const p of providers) {
      if (!p.name.startsWith(receiver)) continue
      const name = p.name.slice(receiver.length),
        kind = p.mutation ? 'mutation' : 'source'
      if (provider[1] === 'calls') add(name, kind, signature(p), name + ' == 1', '1')
      else offerCall(p, name, kind)
    }
  } else if (/\blet\s+\w+\s*=\s*$/.test(body))
    add('take', 'keyword', 'Capture a pending request', 'take ')
  else if (/\b(resolve|reject)\s+$/.test(body)) {
    for (const [name, d] of handles) {
      const fail = /\breject\s+$/.test(body)
      const message = fail && !d?.failureType
      const value = message
        ? '"Denied"'
        : fail
          ? (cases(d.failureType)[0]?.text ?? '')
          : sample(d?.result)
      add(name, 'local', d?.name, name + ' with ' + value, message ? 'Denied' : value)
    }
  } else if (action) {
    const type =
      action[1] === 'reject'
        ? (handles.get(action[2])?.failureType ?? 'String')
        : handles.get(action[2])?.result
    if (action[3]) literal(type)
    else {
      const value = sample(type) || cases(type)[0]?.text || ''
      add('with', 'keyword', type, 'with ' + value, value)
    }
  } else if (/\bpress\s+$/.test(body)) addLabels('Button')
  else if (/\benter\s+@\s+into\s+$/.test(body)) addLabels('TextField')
  else if (/\benter\s+@\s*$/.test(body))
    add('into', 'keyword', 'TextField label', 'into ' + firstLabel('TextField'))
  else if (/\bchoose\s+@\s+from\s+$/.test(body)) addLabels('Select')
  else if (/\bchoose\s+@\s*$/.test(body))
    add('from', 'keyword', 'Select label', 'from ' + firstLabel('Select'))
  else if (assertion) {
    const [, mode, target = ''] = assertion
    if (!target) {
      for (const name of Object.keys(widgets)) {
        if (mode && mode !== 'absent' && !['Button', 'Select'].includes(name)) continue
        const value = labels.has(name) ? firstLabel(name) : ''
        add(
          name,
          'view',
          'Match a visible ' + name,
          name + '(' + value + ')',
          value,
          labels.has(name) ? 2 : 1
        )
      }
      if (!mode) {
        for (const name of ['absent', 'enabled', 'disabled', 'calls'])
          add(name, 'keyword', 'Test assertion', name + ' ')
        add('state', 'keyword', 'Mounted state', 'state.')
      }
    }
    if (!mode && target.startsWith('state.')) {
      for (const f of component?.fields ?? []) {
        const path = 'state.' + f.name.replace('$', '.')
        if (f.k !== 'state' || !path.startsWith(target)) continue
        const name = path.slice(target.length)
        add(name, 'state', displayType(f.type), name + ' == ' + sample(f.type), sample(f.type))
      }
    } else if (!mode) {
      for (const name of handles.keys()) {
        if (!target) add(name, 'request', 'Request signal', name + '.')
        if (target === name + '.') add('aborted', 'field', 'Bool', 'aborted == true', 'true')
      }
      for (const a of component?.actions ?? []) {
        const path = a.name.replace('$', '.') + '.'
        if (path === target) {
          add('pending', 'field', 'Bool', 'pending == true', 'true')
          add('error', 'field', 'String?', 'error == none', 'none')
        } else if (path.startsWith(target)) {
          const name = path.slice(target.length, -1)
          add(name, 'action', 'Pending or error status', name + '.')
        }
      }
    }
  } else if (/\.error\s*==\s*$/.test(body)) {
    add('none', 'value', 'No error')
    literal('String')
  } else if (/\.(?:pending|aborted)\s*==\s*$/.test(body)) literal('Bool')
  else {
    add('expect', 'keyword', 'Check the current view or state', 'expect ')
    add('enter', 'keyword', 'Edit a TextField', 'enter "" into ' + firstLabel('TextField'), '""')
    add('choose', 'keyword', 'Choose from a Select', 'choose "" from ' + firstLabel('Select'), '""')
    add('press', 'keyword', 'Press a Button', 'press ' + firstLabel('Button'), firstLabel('Button'))
    add('advance', 'keyword', 'Move virtual time', 'advance 300ms', '300')
    add('let', 'keyword', 'Capture a pending request', 'let request = take ', 'request')
    if (handles.size)
      for (const k of ['resolve', 'reject']) add(k, 'keyword', 'Settle a request', k + ' ')
  }
  return finish()
}
