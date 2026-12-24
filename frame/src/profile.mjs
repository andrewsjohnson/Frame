// Optional host-side instrumentation. Never read text, form values or
// attribute contents other than Frame's source offsets. IDs are local to
// this observer. No DOM nodes or application values escape in the result.
export function observeFrame(root, receive) {
  const win = root?.ownerDocument?.defaultView
  if (!win?.MutationObserver || typeof receive !== 'function')
    throw TypeError('observeFrame needs a mounted container and a callback')
  let closed = false,
    ticket = null,
    serial = 0,
    dropped = 0
  let updates = []
  const sites = new Map()
  const ids = new WeakMap()
  const observer = new win.MutationObserver(record)
  observer.observe(root, { subtree: true, childList: true, characterData: true, attributes: true })
  function schedule() {
    if (ticket === null) ticket = win.requestAnimationFrame(flush)
  }
  function touch(node, kind) {
    if (!node) return
    const at = node.getAttribute('data-frame-node')
    if (at == null || !/^\d+$/.test(at)) return
    if (!ids.has(node)) ids.set(node, ++serial)
    const id = ids.get(node)
    let site = sites.get(id)
    if (!site) {
      if (sites.size === 4096) {
        dropped++
        return
      }
      site = { id, at: Number(at), tag: node.localName, changes: new Set() }
      sites.set(id, site)
    }
    site.changes.add(kind)
  }
  function record(records) {
    if (closed) return
    for (const r of records) {
      const owner = (r.target.nodeType === 1 ? r.target : r.target.parentElement)?.closest(
        '[data-frame-node]'
      )
      if (r.type === 'attributes') touch(owner, 'attribute')
      else if (r.type === 'characterData') touch(owner, 'text')
      else {
        for (const list of [r.removedNodes, r.addedNodes]) {
          const kind = list === r.addedNodes ? 'insert' : 'remove'
          for (const n of list) {
            if (n.nodeType === 3) touch(owner, 'text')
            if (n.nodeType !== 1) continue
            touch(n, kind)
            for (const el of n.querySelectorAll('[data-frame-node]')) touch(el, kind)
          }
        }
      }
    }
    if (sites.size) schedule()
  }
  function flush() {
    if (closed) return
    record(observer.takeRecords())
    if (ticket !== null) win.cancelAnimationFrame(ticket)
    ticket = null
    if (!updates.length && !sites.size) return
    const nodes = Array.from(sites.values(), (s) => ({ ...s, changes: [...s.changes] }))
    const report = { updates, nodes, dropped }
    updates = []
    sites.clear()
    dropped = 0
    receive(report)
  }
  return {
    onProfile(event) {
      if (closed) return
      if (updates.length < 128) updates.push(event)
      else dropped++
      schedule()
    },
    flush,
    disconnect() {
      closed = true
      observer.disconnect()
      if (ticket !== null) win.cancelAnimationFrame(ticket)
      sites.clear()
      updates = []
    }
  }
}
