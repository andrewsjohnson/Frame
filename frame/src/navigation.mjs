// URL fragments work offline, on static hosts and within React applications.
// The codec is pure. Only the browser adapter below owns history listeners.
export function destinationCodec(ir) {
  const schema = ir.components.find((c) => c.name === ir.entry)?.destination
  if (!schema) throw Error('Missing entry destination')
  const { screen, query, recover } = schema
  const variants = (type) => ir.unions.find((u) => u.name === type).variants
  const screens = variants(screen.type)
  const key = screen.path[0]
  const fields = new Map(query.map((ref) => [ref.path[0], ref.type]))
  const invalid = () => ({ [key]: { tag: recover.name, values: [] } })
  function scalar(type, value) {
    if (type === 'String' && value.length <= 65536) return value
    if (type === 'Int' && /^(0|-?[1-9]\d*)$/.test(value) && Number(value) === (Number(value) | 0))
      return Number(value)
    if (type === 'Bool' && (value === 'true' || value === 'false')) return value === 'true'
    if (!['Int', 'Bool', 'String'].includes(type) && variants(type).some((v) => v.name === value))
      return { tag: value, values: [] }
    throw TypeError('Invalid destination value')
  }
  function read(hash) {
    if (!hash || hash === '#') return {}
    if (!hash.startsWith('#/')) return invalid()
    try {
      const [path, queryString = '', extra] = hash.slice(2).split('?')
      if (extra !== undefined) return invalid()
      const [slug, ...parts] = path.split('/')
      const variant = screens.find((v) => v.name.toLowerCase() === slug)
      if (!variant || parts.length !== variant.types.length) return invalid()
      const values = parts.map((s, i) => scalar(variant.types[i], decodeURIComponent(s)))
      const patch = { [key]: { tag: variant.name, values } }
      for (const pair of queryString ? queryString.split('&') : []) {
        const [name, encoded, tail] = pair.split('=')
        if (encoded == null || tail != null || !fields.has(name) || Object.hasOwn(patch, name))
          return invalid()
        patch[name] = scalar(fields.get(name), decodeURIComponent(encoded.replace(/\+/g, ' ')))
      }
      return patch
    } catch {
      return invalid()
    }
  }
  function write(state, defaults = {}) {
    const current = state[key]
    const encode = (v) => encodeURIComponent(String(v?.tag ?? v).toWellFormed())
    const path = [current.tag.toLowerCase(), ...current.values.map(encode)].join('/')
    const pairs = []
    for (const name of fields.keys()) {
      const value = state[name]
      if ((value?.tag ?? value) !== (defaults[name]?.tag ?? defaults[name]))
        pairs.push(name + '=' + encode(value))
    }
    return '#/' + path + (pairs.length ? '?' + pairs.join('&') : '')
  }
  return { key, read, write }
}

export function connectDestination(ir, instance, root) {
  const win = root.ownerDocument.defaultView
  const { history, location } = win
  const { key, read, write } = destinationCodec(ir)
  const home = '#/' + instance.destinationDefaults[key].tag.toLowerCase()
  const encoded = () => write(instance.getSnapshot().state, instance.destinationDefaults)
  const panes = () => [...root.querySelectorAll('[data-frame-part]')]
  const previous = history.scrollRestoration
  history.scrollRestoration = 'manual'
  let restoring = false,
    hash,
    current,
    frame
  function capture() {
    return {
      x: win.scrollX,
      y: win.scrollY,
      parts: panes()
        .filter((el) => el.scrollLeft || el.scrollTop)
        .map((el) => [el.dataset.framePart, el.scrollLeft, el.scrollTop])
    }
  }
  function restore(state) {
    win.cancelAnimationFrame(frame)
    frame = win.requestAnimationFrame(() => {
      // Query selectors are fixed. History state is external data and may
      // also have been written by another application on this origin.
      if (Array.isArray(state?.parts)) {
        const nodes = panes()
        for (const item of state.parts) {
          if (!Array.isArray(item)) continue
          const [name, x, y] = item
          const el = nodes.find((node) => node.dataset.framePart === name)
          if (el && Number.isFinite(x) && Number.isFinite(y)) el.scrollTo(x, y)
        }
      }
      win.scrollTo(Number.isFinite(state?.x) ? state.x : 0, Number.isFinite(state?.y) ? state.y : 0)
    })
  }
  function visit() {
    if (location.hash === hash) return
    restoring = true
    try {
      instance.restoreDestination(read(location.hash))
      hash = location.hash
      current = encoded()
      const saved = history.state?.frameDestination
      restore(saved?.path === current ? saved : null)
    } finally {
      restoring = false
    }
  }
  visit()
  const unsubscribe = instance.subscribe(() => {
    if (restoring) return
    const next = encoded()
    if (next === current) return
    const push = next.split('?')[0] !== current.split('?')[0]
    // Retain the entry screen across sibling details and reloads. Browser
    // Back can independently return to each intermediate history entry.
    const saved = push ? { path: current, ...capture() } : null
    const origin = push && current.split('?')[0] === home ? saved : history.state?.frameReturn
    const back = origin?.path === next ? origin : null
    try {
      if (push) history.replaceState({ ...history.state, frameDestination: saved }, '')
      history[push ? 'pushState' : 'replaceState'](
        { ...history.state, frameDestination: back, frameReturn: origin },
        '',
        next
      )
    } catch {
      // Some file URL contexts disallow pushState. Keep navigation local.
      if (push) location.hash = next
      else location.replace(next)
    }
    current = next
    hash = location.hash
    if (push) restore(back)
  })
  win.addEventListener('hashchange', visit)
  win.addEventListener('popstate', visit)
  return () => {
    win.removeEventListener('hashchange', visit)
    win.removeEventListener('popstate', visit)
    win.cancelAnimationFrame(frame)
    history.scrollRestoration = previous
    unsubscribe()
  }
}
