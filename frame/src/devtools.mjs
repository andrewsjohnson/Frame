// One isolated, in-memory panel for all mounted Frame entries on the page.
// All application values go through textContent, never through HTML.
export function registerInspector(controller) {
  const key = Symbol.for('frame.language.inspector.v1')
  const panel = (document[key] ??= createFramePanel())
  // A root that mounts after the switch is on starts hidden too.
  if (panel.hiding()) controller.hide(true)
  panel.roots.add(controller)
  panel.render()
  return {
    render: panel.render,
    remove() {
      panel.roots.delete(controller)
      if (!panel.roots.size) {
        panel.element.remove()
        delete document[key]
      } else panel.render()
    }
  }
}

function createFramePanel() {
  const roots = new Set()
  const element = document.createElement('frame-inspector')
  const shadow = element.attachShadow({ mode: 'open' })
  function add(parent, tag, label, attributes = {}) {
    const node = document.createElement(tag)
    node.textContent = label ?? ''
    for (const [k, v] of Object.entries(attributes)) node.setAttribute(k, v)
    parent.append(node)
    return node
  }
  add(
    shadow,
    'style',
    `
    :host{all:initial;position:fixed;z-index:2147483600;right:16px;bottom:16px;font:13px/1.5 system-ui,sans-serif;color:#edf5f4;color-scheme:dark}
    section,button,select{border:1px solid #42505e;border-radius:9px;background:#1d2835;color:inherit}
    section{width:min(345px,calc(100vw - 32px));max-height:calc(100dvh - 95px);overflow:auto;padding:15px;background:#101923;box-shadow:0 14px 60px #0004;margin-bottom:8px;box-sizing:border-box}
    strong{font-size:14px}button,select{font:inherit;padding:5px 9px;cursor:pointer;min-width:0}
    button:enabled:hover,select:hover{border-color:#70e6ce}
    button:disabled{opacity:.45;cursor:default}button[aria-expanded]{display:block;margin-left:auto;padding:7px 14px;font-weight:600;color:#87eddb;box-shadow:0 4px 16px #0a213321}
    div,label{display:flex;gap:6px;margin:9px 0;align-items:center}select,input{flex:1;min-width:0;accent-color:#77dec6}label input{flex:none}
    output{color:#87eddb;overflow-wrap:anywhere}pre{white-space:pre-wrap;overflow-wrap:anywhere;font:12px/1.55 ui-monospace,monospace;color:#d5e1ea;margin:9px 0 0}
  `
  )
  const box = add(shadow, 'section', '', {
    'aria-label': 'Frame inspector',
    hidden: '',
    id: 'frame-panel'
  })
  add(box, 'strong', 'State & history')
  const header = add(box, 'div')
  const select = add(header, 'select', '', { 'aria-label': 'Mounted component' })
  const branch = add(header, 'select', '', { 'aria-label': 'History branch' })
  const actions = add(box, 'div')
  const previous = add(actions, 'button', '←', { 'aria-label': 'Previous step' })
  const range = add(actions, 'input', '', { type: 'range', min: '0', 'aria-label': 'History step' })
  const next = add(actions, 'button', '→', { 'aria-label': 'Next step' })
  const reset = add(actions, 'button', 'Reset')
  // For a shared screen or a bug report. Names and steps stay, values do not.
  const hiding = add(box, 'label')
  const hide = add(hiding, 'input', '', { type: 'checkbox' })
  hiding.append('Hide values')
  const info = add(box, 'output')
  const data = add(box, 'pre')
  const toggle = add(shadow, 'button', 'Frame', {
    'aria-expanded': 'false',
    'aria-controls': 'frame-panel'
  })
  let current,
    hidingAll = false
  function choose(node, items, value) {
    const options = Array.from(node.options)
    if (
      items.length !== options.length ||
      items.some(([id, text], i) => options[i].value !== String(id) || options[i].textContent !== text)
    ) {
      node.replaceChildren()
      for (const [id, text] of items) add(node, 'option', text, { value: id })
    }
    node.value = String(value)
  }
  function render() {
    if (box.hidden || !roots.size) return
    const list = [...roots]
    if (!roots.has(current)) current = list[0]
    choose(
      select,
      list.map((item, i) => [i, i + 1 + ' · ' + item.debug.session.m.getSnapshot().name]),
      list.indexOf(current)
    )
    hide.checked = current.debug.hideValues
    hide.disabled = current.hideFixed
    const { branches, branch: id, steps, index, busy } = current.debug.history
    choose(
      branch,
      branches.map((b) => [b.id, b.name]),
      id
    )
    branch.hidden = branches.length === 1
    branch.disabled = reset.disabled = busy
    previous.disabled = busy || index === 0
    next.disabled = busy || index === steps.length - 1
    range.max = String(steps.length - 1)
    range.value = String(index)
    range.disabled = busy || steps.length === 1
    info.textContent =
      index + 1 + ' / ' + steps.length + '  ·  ' + steps[index].name + (busy ? '  ·  pending' : '')
    const snapshots = []
    for (const { name, state, derived } of current.debug.inspect()) {
      snapshots.push(name + '\n' + JSON.stringify({ state, derived }, null, 2))
    }
    data.textContent = snapshots.join('\n\n')
  }
  function move(i) {
    const step = current.debug.history.steps[i]
    if (step) current.seek(step.id)
  }
  select.onchange = () => {
    current = [...roots][select.selectedIndex]
    render()
  }
  branch.onchange = () => {
    const to = current.debug.history.branches[branch.selectedIndex]
    current.seek(to.tip, to.id)
  }
  previous.onclick = () => move(current.debug.history.index - 1)
  next.onclick = () => move(current.debug.history.index + 1)
  range.oninput = () => move(range.valueAsNumber)
  reset.onclick = () => current.reset()
  // One switch covers every root on the page, shown or not.
  hide.onchange = () => {
    hidingAll = hide.checked
    for (const root of roots) root.hide(hidingAll)
    render()
  }
  toggle.onclick = () => {
    box.hidden = !box.hidden
    toggle.setAttribute('aria-expanded', String(!box.hidden))
    render()
  }
  shadow.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !box.hidden) {
      toggle.click()
      toggle.focus()
    }
  })
  document.body.append(element)
  return { roots, element, render, hiding: () => hidingAll }
}
