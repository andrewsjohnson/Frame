// URL fragments work offline, on static hosts and within React applications.
// The codec is pure. Only the browser adapter below owns history listeners.
export function destinationCodec(ir, paths = false) {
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
      const patch = {}
      if (!paths || path) {
        const variant = screens.find((v) => v.name.toLowerCase() === slug)
        if (!variant || parts.length !== variant.types.length) return invalid()
        const values = parts.map((s, i) => {
          const raw = decodeURIComponent(s)
          // A URL parser resolves dot segments even when percent-encoded.
          // Escape those, empty values, and the escape prefix itself.
          const unescape = paths && /^~(?:\.{0,2}$|~)/.test(raw)
          return scalar(variant.types[i], unescape ? raw.slice(1) : raw)
        })
        patch[key] = { tag: variant.name, values }
      }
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
    const path = [
      current.tag.toLowerCase(),
      ...current.values.map((v) => {
        const segment = encode(v)
        return paths && /^(?:\.{0,2}$|~)/.test(segment) ? '~' + segment : segment
      })
    ].join('/')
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

// A base matches complete path segments. Returning null marks a URL owned
// by the surrounding application. In particular /docs never owns /docset.
function destinationPaths(options) {
  if (options.mode !== 'path') throw TypeError('Expected navigation mode "path"')
  const base = options.base ?? '/'
  if (
    typeof base !== 'string' ||
    !base.startsWith('/') ||
    !/^(?:\/[A-Za-z0-9._~-]+)*\/?$/.test(base) ||
    base.split('/').some((part) => part === '.' || part === '..')
  )
    throw TypeError('Invalid Frame navigation base path')
  const prefix = base.replace(/\/$/, '')
  const router = options.router
  if (router && ['read', 'navigate', 'subscribe'].some((name) => typeof router[name] !== 'function'))
    throw TypeError('A Frame router must provide read, navigate and subscribe')
  function parse(input) {
    if (input == null) return null
    const raw = String(input)
    // Only use local paths from request URLs. Origins are never propagated
    // to a history write, including when the host supplies an absolute URL.
    let url
    try {
      if (!/^(?:\/(?![/\\])|https?:\/\/)/i.test(raw)) return null
      url = new URL(raw, 'https://frame.invalid/')
    } catch {
      return null
    }
    if (url.pathname !== prefix && !url.pathname.startsWith(prefix + '/')) return null
    return '#' + (url.pathname.slice(prefix.length) || '/') + url.search
  }
  function read(win) {
    if (router) return parse(router.read())
    return win ? parse(win.location.pathname + win.location.search) : null
  }
  return { read, parse, link: (fragment) => prefix + fragment.slice(1) }
}

// Read the same route for SSR and the initial client render. Never touch
// history, subscribe, or start effects before React commits.
export function initialDestination(ir, options) {
  const paths = destinationPaths(options)
  const route =
    options.url == null
      ? paths.read(typeof window === 'undefined' ? null : window)
      : paths.parse(options.url)
  return route === null ? {} : destinationCodec(ir, true).read(route)
}

export function connectDestination(ir, instance, root, options, onError) {
  const win = root.ownerDocument.defaultView
  const { history, location } = win
  const router = options?.router
  const paths = options && destinationPaths(options)
  const { key, read, write } = destinationCodec(ir, !!paths)
  const home = '#/' + instance.destinationDefaults[key].tag.toLowerCase()
  const encoded = () => write(instance.getSnapshot().state, instance.destinationDefaults)
  const address = () => (paths ? paths.read(win) : location.hash)
  const panes = () => [...root.querySelectorAll('[data-frame-part]')]
  const previous = history.scrollRestoration
  let restoring = false,
    disposed = false,
    sequence = 0,
    route,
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
    if (disposed) return
    const next = address()
    if (next === route) return
    sequence++
    route = next
    if (!router) {
      history.scrollRestoration = next === null ? previous : 'manual'
      if (next === null) win.cancelAnimationFrame(frame)
    }
    if (next === null) return
    restoring = true
    try {
      instance.restoreDestination(read(next))
      current = encoded()
      if (!router) {
        const saved = history.state?.frameDestination
        if (!paths || !location.hash) restore(saved?.path === current ? saved : null)
      }
    } finally {
      restoring = false
    }
  }
  // An external router owns both history and scroll. Its listener is the
  // authority for redirects. Ignore stale vetoes after another navigation.
  function delegate(next, push) {
    const token = ++sequence
    route = current = next
    function rollback(error) {
      if (disposed || sequence !== token) return
      route = undefined
      visit()
      if (error) (onError ?? console.error)(error)
    }
    try {
      const result = router.navigate(paths.link(next), { replace: !push })
      if (result === false) rollback()
      else if (result?.then)
        Promise.resolve(result).then((ok) => {
          if (ok === false) rollback()
        }, rollback)
    } catch (error) {
      rollback(error)
    }
  }
  visit()
  const unsubscribe = instance.subscribe(() => {
    if (restoring || route === null) return
    const next = encoded()
    if (next === current) return
    const push = next.split('?')[0] !== current.split('?')[0]
    if (router) return delegate(next, push)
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
        paths ? paths.link(next) + (push ? '' : location.hash) : next
      )
    } catch (error) {
      // Some file URL contexts disallow pushState. Keep navigation local.
      if (paths) {
        route = undefined
        visit()
        ;(onError ?? console.error)(error)
        return
      }
      if (push) location.hash = next
      else location.replace(next)
    }
    current = next
    route = address()
    if (push) restore(back)
  })
  let detach
  if (router) detach = router.subscribe(visit)
  else {
    if (!paths) win.addEventListener('hashchange', visit)
    win.addEventListener('popstate', visit)
  }
  return () => {
    disposed = true
    unsubscribe()
    if (router) {
      detach()
      return
    }
    if (!paths) win.removeEventListener('hashchange', visit)
    win.removeEventListener('popstate', visit)
    win.cancelAnimationFrame(frame)
    history.scrollRestoration = previous
  }
}
