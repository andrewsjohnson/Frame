// A run of initially absent, plain labels can own the gap between two
// fixed React siblings. React always sees null for these slots. It still
// owns every other child, including any label present in the server HTML.
export function localLabels(tree) {
  const slots = []
  let fixed = 0
  for (const cell of tree) {
    if (!cell.yes) {
      fixed++
      continue
    }
    if (cell.v.capture ? cell.initial !== null : cell.initial) return
    slots.push({ cell, offset: fixed, label: cell.yes[0] })
  }
  let parent
  function sync(slot, i) {
    if (!parent) return
    const { cell, label } = slot
    if (!(cell.v.capture ? cell.value !== null : cell.value)) {
      label.attach(null)
      slot.node?.remove()
      return
    }
    if (!slot.node) {
      const el = parent.ownerDocument.createElement('span')
      el.className = 'frame-' + label.v.name.toLowerCase()
      el.setAttribute('data-frame-node', label.v.at)
      if (label.v.name === 'ErrorText') el.setAttribute('role', 'alert')
      slot.node = el
    }
    label.attach(slot.node)
    if (slot.node.parentNode === parent) return
    let next = slot.anchor
    for (let j = i + 1; j < slots.length && slots[j].offset === slot.offset; j++) {
      if (slots[j].node?.parentNode === parent) {
        next = slots[j].node
        break
      }
    }
    parent.insertBefore(slot.node, next)
  }
  slots.forEach((slot, index) => {
    const cell = slot.cell
    const publish = cell.publish
    cell.optional = true
    cell.publish = () => {
      sync(slot, index)
      publish()
    }
  })
  return (node) => {
    // Release only our own nodes on ref cleanup, including StrictMode and
    // Suspense detaches. The optional stylesheet precedes the fixed children.
    if (parent) {
      for (const slot of slots) {
        slot.label.attach(null)
        slot.node?.remove()
        slot.anchor = slot.node = null
      }
    }
    parent = node
    if (!node) return
    const start = node.childElementCount - fixed
    for (const slot of slots) slot.anchor = node.children[start + slot.offset] ?? null
    slots.forEach(sync)
  }
}
