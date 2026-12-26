import { scalarBinary } from './scalar.mjs'
import { localEngine, checkedScalar } from './local-eval.mjs'
import { FrameError } from './parser.mjs'
import { mergeStyles, styleAttributes, emitLocalCSS } from './design.mjs'

import { createUpdateTrace } from './update-trace.mjs'

// Changes are staged against scalar fields and optional server-write statuses.
// All mutable data below belongs to one mounted instance.
export function localStore(ir, c, plan, inputs, options, createWrites, createRows) {
  const observer = options.onProfile ? createUpdateTrace(options, 'local', c.name) : null
  const { reset, run } = localEngine(ir, options.wasm !== false, observer)
  const bits = new Map([...c.params, ...c.fields].map((f, i) => [f.name, 1 << i]))
  const derived = c.fields.filter((f) => f.k === 'let')
  const rows = createRows?.(ir, plan, derived, run)
  const components = new Map(ir.components.map((component) => [component.name, component]))
  const actions = new Map()
  const buttons = new WeakMap()
  function props(input, owner = c) {
    const result = {}
    for (const p of owner.params) {
      const supplied = Object.hasOwn(input, p.name) ? input[p.name] : undefined
      const value = supplied === undefined && p.init ? run(p.init, {}) : supplied
      if (value === undefined)
        throw new FrameError(
          'R0002',
          'Missing input ' + p.name,
          p.at,
          'Supply props or give the parameter a default.'
        )
      result[p.name] =
        rows && p.type.startsWith('List<') ? rows.input(p.type, value) : checkedScalar(p.type, value)
    }
    return result
  }
  function report(error) {
    if (options.onError) options.onError(error)
    else console.error(error)
  }
  function guard(work) {
    try {
      work()
    } catch (error) {
      report(error)
    }
  }
  reset()
  let env = props(inputs)
  for (const f of c.fields)
    if (f.k === 'state')
      env[f.name] = rows && f.type.startsWith('List<') ? rows.initial(f, env) : run(f.value, env)
  const writes = createWrites?.(ir, c, options, bits, () => env, commit, actions, reset, run, report)
  for (const action of c.actions) {
    if (action.single) continue
    const setup = action.steps.slice(0, -1)
    const edits = action.steps.at(-1).changes
    actions.set(action.name, () =>
      guard(() => {
        const next = { ...env }
        for (const step of setup) {
          reset()
          next[step.name] = run(step.value, next)
        }
        reset()
        let dirty = 0
        for (const change of edits) {
          const key = change.target.path[0]
          const right = run(change.value, next)
          const value =
            change.op === '='
              ? right
              : scalarBinary(change.op[0], next[key], right, undefined, change.float)
          next[key] = value
          if (value !== env[key]) dirty |= bits.get(key)
          else dirty &= ~bits.get(key)
        }
        for (const step of setup) delete next[step.name]
        if (dirty) commit(next, dirty)
      })
    )
  }
  function bind(ref, value, row) {
    guard(() => {
      const key = ref.path[0]
      const checked = checkedScalar(ref.type, value)
      if (row) {
        const field = ref.path[1]
        if (checked !== row.slot.value[field]) {
          const value = Object.freeze({ ...row.slot.value, [field]: checked })
          commit({ ...env }, row.mask, undefined, {
            slot: row.slot,
            mask: row.mask,
            index: row.index,
            value
          })
        }
        return
      }
      if (checked !== env[key]) commit({ ...env, [key]: checked }, bits.get(key))
    })
  }
  // Evaluate into scratch values first. A failing later expression must not
  // publish even the first new label, nor advance state for the next click.
  function commit(next, dirty, install, edit) {
    reset()
    observer?.begin()
    const stats = observer ? { recomputed: [], collections: [] } : null
    for (let i = 0; i < derived.length; i++) {
      if (!(dirty & plan.derived[i])) continue
      const f = derived[i]
      stats?.recomputed.push(f.name)
      next[f.name] = rows ? rows.derive(f, next, edit, dirty, stats?.collections) : run(f.value, next)
      if (next[f.name] !== env[f.name]) dirty |= bits.get(f.name)
    }
    const changed = []
    stage(tree, next, dirty, false, changed, edit)
    if (stats) stats.expressions = observer.end()
    if (edit) edit.slot.value = edit.value
    if (install) install()
    else writes?.edited(dirty)
    env = next
    for (const { cell, value } of changed) {
      cell.value = value
      // A previously dormant arm has no server snapshot. Keep its first
      // visible text stable for React just as for the initial tree.
      if (cell.text || cell.attachSpan) cell.initial ??= value
    }
    // Queue React's structural work before publishing changed leaf text.
    // Observers then see the new status and label in the same checkpoint.
    if (install) for (const { cell } of changed) if (cell.yes) cell.publish()
    for (const { cell } of changed) if (!install || !cell.yes) cell.publish()
    if (stats) observer.send(stats, [...new Set(changed.map(({ cell }) => cell.v.at))])
  }
  // Control keys are fixed at compile time. Only ranges are non-scalar.
  function sameControl(a, b) {
    if (!a) return false
    for (const key in b)
      if (a[key] !== b[key] && (key !== 'range' || a[key][0] !== b[key][0] || a[key][1] !== b[key][1]))
        return false
    return true
  }
  // Branch decisions and leaf updates share one transaction. Never evaluate
  // a hidden arm. When it becomes visible, refresh even those fields that
  // changed while it was hidden. Child scopes are temporary and per call.
  function stage(nodes, data, dirty, entering, changed, edit) {
    for (const cell of nodes) {
      if (!entering && !(cell.subtree & dirty)) continue
      if (entering && !cell.subtree && cell.value !== undefined) continue
      if (cell.rows) {
        rows.visit(cell, data, dirty, entering, changed, edit, stage)
        continue
      }
      if (cell.children) {
        const inner = cell.component ? cell.evaluate(data) : data
        stage(cell.children, inner, dirty, entering, changed, edit)
        continue
      }
      const value = entering || cell.mask & dirty ? cell.evaluate(data) : cell.value
      const different = cell.value !== value
      if (cell.yes) {
        const capture = cell.v.capture
        const yes = capture ? value !== null : value
        const scope = capture && yes ? { ...data, [capture]: value } : data
        stage(yes ? cell.yes : cell.no, scope, dirty, entering || different, changed)
      }
      if (!changed) cell.initial = cell.value = value
      else if (different && (cell.text || cell.yes || !sameControl(cell.value, value)))
        changed.push({ cell, value })
    }
  }
  reset()
  for (const f of derived) env[f.name] = rows ? rows.derive(f, env) : run(f.value, env)
  const direct = new Set(plan.direct)
  let cursor = 0
  function subscribe(cell) {
    // Fixed inputs publish via refs without subscribing through React.
    let listeners
    cell.subscribe = (fn) => {
      listeners ??= new Set()
      listeners.add(fn)
      return () => listeners.delete(fn)
    }
    cell.read = () => cell.value
    cell.publish = () => listeners?.forEach((fn) => fn())
  }
  function prepare(v, row) {
    const isDirect = direct.has(cursor)
    const mask = plan.views[cursor++]
    const cell = { v, mask, subtree: mask }
    function children(nodes, parent = row) {
      return nodes.map((node) => {
        const child = prepare(node, parent)
        cell.subtree |= child.subtree
        return child
      })
    }
    if (v.k === 'for') {
      const first = cursor
      cursor = rows.prepare(cell, env, first - 1, (entry) => {
        cursor = first
        return children(v.children, entry)
      })
      return cell
    }
    if (v.k === 'if') {
      cell.evaluate = (data) => run(v.test, data)
      cell.yes = children(v.yes)
      cell.no = children(v.no)
      subscribe(cell)
      const plain = (nodes) => {
        const child = nodes[0]
        return (
          nodes.length === 1 &&
          child.text &&
          child.v.name !== 'Title' &&
          !child.v.part &&
          !child.appearance &&
          !child.v.skin &&
          !child.v.mode
        )
      }
      if (!v.capture && plain(cell.yes) && plain(cell.no)) shareSpan(cell)
      return cell
    }
    if (v.component) {
      const child = components.get(v.name)
      cell.component = true
      cell.evaluate = (data) => {
        const args = {}
        for (const { name, value } of v.args) args[name] = run(value, data)
        const inner = props(args, child)
        for (const f of child.fields) inner[f.name] = run(f.value, inner)
        return inner
      }
      cell.children = children(child.views)
      return cell
    }
    // Only static style atoms pass the planner. The stylesheet already
    // contains their values, so layout just needs the last rule per slot.
    cell.appearance = v.appearance
      ? mergeStyles(
          v.appearance.map((style) => ({
            items: style.rules.map(({ index }) => {
              const { name, when } = ir.design.rules[index]
              return { index, name, when }
            })
          }))
        )
      : null
    if (['Column', 'Row', 'Grid', 'Table', 'TableRow'].includes(v.name)) {
      cell.children = children(v.children ?? [])
      return cell
    }
    const text = ['Title', 'Text', 'ErrorText'].includes(v.name)
    cell.text = text
    const ref = v.args.find((a) => a.value.k === 'bind')?.value.ref
    cell.evaluate = (data) => {
      if (text) return run(v.args[0].value, data)
      const out = {}
      for (const { name, value } of v.args) {
        if (name === 'onPress' || name === 'onSubmit') out[name] = actions.get(value.path[0])
        else out[name] = run(value.k === 'bind' ? value.ref : value, data)
      }
      return out
    }
    if (text) {
      // An uneditable row caption never needs a DOM ref or a publisher.
      if (row && !mask) return cell
      // React always receives the same initial text, including during SSR.
      // Frame owns just this childless widget's text. Reattach after Strict
      // Mode or a hidden tree with the latest committed value.
      let node = null
      cell.publish = () => {
        if (!node) return
        const first = node.firstChild
        if (first?.nodeType === 3 && !first.nextSibling && cell.value) first.data = cell.value
        else node.textContent = cell.value
      }
      cell.attach = (element) => {
        node = element
        if (node && node.textContent !== cell.value) cell.publish()
      }
    } else {
      subscribe(cell)
      if (v.name === 'TextField') cell.bind = (value) => bind(ref, value, row)
      else if (ref)
        cell.change = (e) => bind(ref, ref.type === 'Bool' ? e.target.checked : +e.target.value, row)
      if (isDirect) attachInput(cell)
      if (
        v.name === 'Button' &&
        mask &&
        v.args.some((a) => a.name === 'enabled') &&
        v.args.every(
          ({ name, value }) =>
            name === 'enabled' ||
            name === 'onPress' ||
            (name === 'label' && value.k === 'format' && value.parts.every((p) => typeof p === 'string'))
        )
      ) {
        let node
        const publish = cell.publish
        const update = () => {
          if (node) node.disabled = cell.value.enabled === false
        }
        cell.attachButton = (el) => {
          if (node) buttons.delete(node)
          node = el
          if (node) {
            buttons.set(node, cell)
            update()
          }
        }
        cell.publish = () => {
          update()
          publish()
        }
      }
    }
    return cell
  }
  const tree = c.views.map((v) => prepare(v))
  stage(tree, env, 0, true, null)
  function setProps(input) {
    reset()
    const values = props(input)
    let dirty = 0
    for (const key of Object.keys(values)) if (values[key] !== env[key]) dirty |= bits.get(key)
    if (dirty) commit({ ...env, ...values }, dirty)
  }
  // React filters events on buttons whose original props say disabled.
  // Delegate these fixed commands at the component root using live state.
  function click(event) {
    const button = buttons.get(event.target)
    if (button && !event.target.disabled && button.value.enabled !== false) button.value.onPress()
  }
  return { tree, setProps, click, dispose: writes?.dispose }
}

// Two unstyled text arms share one span. Keep the alert role, inspected
// source offset and active text subscription together on each switch.
function shareSpan(cell) {
  let current, node
  function sync() {
    current?.attach(null)
    current = null
    if (!node) return
    current = (cell.value ? cell.yes : cell.no)[0]
    if (current.v.name === 'ErrorText') node.setAttribute('role', 'alert')
    else node.removeAttribute('role')
    node.className = 'frame-' + current.v.name.toLowerCase()
    node.setAttribute('data-frame-node', current.v.at)
    current.attach(node)
  }
  const publish = cell.publish
  cell.publish = () => {
    sync()
    publish()
  }
  cell.attachSpan = (el) => {
    node = el
    sync()
  }
}

// Only a value can change on these controls. React owns the actual
// input and delivers changes. Keep its live value, native reset value and
// range readout in sync, including after failed edits and reattachment.
function attachInput(cell) {
  const range = cell.v.name === 'Slider'
  const toggle = cell.v.name === 'Toggle'
  let input, output
  function sync() {
    if (toggle) {
      const value = cell.value.value
      if (input && input.checked !== value) input.checked = value
      if (input && input.defaultChecked !== value) input.defaultChecked = value
      return
    }
    const value = String(cell.value.value)
    if (input) {
      if (input.value !== value) input.value = value
      if (input.defaultValue !== value) input.defaultValue = value
    }
    if (output && output.textContent !== value) output.textContent = value
  }
  cell.attachInput = (node) => {
    input = node
    if (node && cell.value !== cell.initial) sync()
  }
  cell.attachOutput = (node) => {
    output = node
    if (node) sync()
  }
  const change = cell.change
  cell.change = (event) => {
    const before = cell.value
    if (range || toggle) change(event)
    else cell.bind(event.currentTarget.value)
    // A failed transaction never publishes. Restore the committed value.
    if (cell.value === before) sync()
  }
  const publish = cell.publish
  cell.publish = () => {
    sync()
    publish()
  }
}

export function createLocalComponent(React, ir, plan, options, helpers) {
  const { createElement: h, useState, useSyncExternalStore } = React
  const layout = typeof window === 'undefined' ? React.useEffect : React.useLayoutEffect
  const c = ir.components.find((component) => component.name === ir.entry)
  const names = new Set(c.params.map((p) => p.name))
  const design = ir.design
  const css = emitLocalCSS(ir)
  const TextInput = helpers.createTextInput?.(React)
  function Branch({ cell, yes, no }) {
    const value = useSyncExternalStore(cell.subscribe, cell.read, cell.read)
    return (cell.v.capture ? value !== null : value) ? yes() : no()
  }
  function preventSubmit(event) {
    if (event.key === 'Enter' && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229)
      event.preventDefault()
  }
  function Control({ cell, attrs }) {
    return control(cell, attrs, useSyncExternalStore(cell.subscribe, cell.read, cell.read))
  }
  function control(cell, attrs, p) {
    const direct = !!cell.attachInput
    switch (cell.v.name) {
      case 'Button':
        return h(
          'button',
          {
            type: 'button',
            ...attrs,
            disabled: p.enabled === false,
            'data-quiet': p.quiet || undefined,
            ...(cell.attachButton ? { ref: cell.attachButton } : { onClick: p.onPress })
          },
          p.label
        )
      case 'TextField':
        if (direct)
          return h('input', {
            ref: cell.attachInput,
            type: 'text',
            ...attrs,
            'data-commit': 'input',
            'aria-label': p.label,
            placeholder: p.label,
            defaultValue: p.value,
            autoComplete: 'off',
            maxLength: p.maxLength ?? 65536,
            onChange: cell.change,
            onKeyDown: preventSubmit
          })
        return h(TextInput, {
          p: { ...p, value: { value: p.value } },
          bind: cell.bind,
          submit: p.onSubmit,
          attrs
        })
      case 'Slider':
        return h(
          'label',
          attrs,
          h('span', {}, p.label),
          h('input', {
            type: 'range',
            'aria-label': p.label,
            disabled: p.enabled === false,
            min: p.range[0],
            max: p.range[1],
            step: 1,
            ...(direct ? { defaultValue: p.value, ref: cell.attachInput } : { value: p.value }),
            onChange: cell.change
          }),
          h('output', { ref: cell.attachOutput }, p.value)
        )
      case 'Toggle':
        return h(
          'label',
          attrs,
          p.label,
          h('input', {
            type: 'checkbox',
            disabled: p.enabled === false,
            ...(direct ? { defaultChecked: p.value, ref: cell.attachInput } : { checked: p.value }),
            onChange: cell.change
          })
        )
    }
  }
  return function App(inputs) {
    const [store] = useState(() => {
      const instance = localStore(ir, c, plan, inputs, options, helpers.localWrites, helpers.localRows)
      instance.attachLabels = helpers.localLabels?.(instance.tree)
      instance.applied = inputs
      return instance
    })
    React.useEffect(() => {
      if (!store.dispose) return
      // Strict Mode reattaches in the same turn. Do not cancel that mount.
      store.active = true
      return () => {
        store.active = false
        queueMicrotask(() => {
          if (!store.active) store.dispose()
        })
      }
    }, [store])
    layout(() => {
      // Initialization already normalized this React props object. A second
      // pass here used to copy entire lists and publish a phantom update.
      // Record replacements only after a successful commit, including when
      // StrictMode replays effects or React reconnects a hidden tree.
      if (store.applied === inputs) return
      store.setProps(inputs)
      store.applied = inputs
    }, [inputs, store])
    const host = (key) => (names.has(key) ? undefined : inputs[key])
    const theme =
      design && Object.hasOwn(design.themes, host('frameTheme')) ? host('frameTheme') : design?.primary
    const mode = host('frameMode')
    const parts = host('partProps')
    // The local row planner excludes component calls and dynamic styles.
    // Each template has one inherited theme and part configuration during
    // this render. Keep the cache render-local for changing host props.
    const templates = plan.rows ? new Map() : null
    function attributes(cell, skin) {
      const { v } = cell
      const existing = templates?.get(v)
      if (existing) return existing
      if (templates && !v.part && !cell.appearance && !v.mode && !v.skin) {
        const plain = { className: 'frame-' + v.name.toLowerCase(), 'data-frame-node': v.at }
        templates.set(v, plain)
        return plain
      }
      const part = v.part && Object.hasOwn(parts ?? {}, v.part) ? parts[v.part] : null
      const attrs = styleAttributes(design, cell.appearance, v.skin ?? (v.mode ? skin : null), v.mode)
      attrs.className = ['frame-' + v.name.toLowerCase(), attrs.className, part?.className]
        .filter(Boolean)
        .join(' ')
      attrs.style = { ...attrs.style, ...part?.style }
      attrs['data-frame-node'] = v.at
      attrs['data-frame-part'] = v.part
      attrs['data-frame-theme'] = v.skin ?? (v.mode ? skin : undefined)
      templates?.set(v, attrs)
      return attrs
    }
    function draw(cell, key, skin, sharedRef) {
      const { v } = cell
      if (cell.optional) return null
      if (cell.rows)
        return h(
          React.Fragment,
          { key },
          cell.rows.map((row) =>
            // Let a single child carry the key, avoiding one fiber per row.
            row.children.length === 1
              ? draw(row.children[0], row.key, skin)
              : h(
                  React.Fragment,
                  { key: row.key },
                  row.children.map((item, i) => draw(item, i, skin))
                )
          )
        )
      // Build each arm's elements on its first render, after its expressions
      // have been evaluated. Parent renders make fresh caches for host props.
      // A pair of plain text alternatives can share a host span, as in
      // React. Keep separate keys for interactive content, parts and layouts.
      if (cell.yes) {
        // React must see the same initial arm on a parent render. The ref
        // owns subsequent label and role changes, even after a remount.
        if (cell.attachSpan)
          return draw((cell.initial ? cell.yes : cell.no)[0], key, skin, cell.attachSpan)
        const arm = (nodes, prefix) => {
          if (!nodes.length) return () => null
          let elements
          return () =>
            (elements ??=
              nodes.length === 1
                ? draw(nodes[0], prefix, skin)
                : nodes.map((item, i) => draw(item, prefix + i, skin)))
        }
        return h(Branch, { key, cell, yes: arm(cell.yes, 'y'), no: arm(cell.no, 'n') })
      }
      if (cell.component)
        return h(
          'div',
          { key, className: 'frame-component', 'data-frame': v.name },
          cell.children.map((item, i) => draw(item, i, design?.primary))
        )
      const attrs = attributes(cell, skin)
      if (cell.text) {
        // A static label never changes while mounted, so React can own its text.
        const ref = sharedRef ?? (cell.mask ? cell.attach : undefined)
        if (v.name === 'ErrorText') return h('span', { key, role: 'alert', ...attrs, ref }, cell.initial)
        return h(
          v.name === 'Title' ? 'h' + (v.level ?? 2) : 'span',
          { key, ...attrs, ref },
          cell.initial
        )
      }
      if (v.name === 'Table') {
        const { label, headers, showLabel } = v.plain
        return h(
          'table',
          { key, ...attrs, 'aria-label': showLabel ? undefined : label },
          showLabel ? h('caption', null, label) : null,
          h(
            'thead',
            null,
            h(
              'tr',
              null,
              headers.map((text, i) => h('th', { key: i, scope: 'col' }, text))
            )
          ),
          h(
            'tbody',
            null,
            cell.children.map((item, i) => draw(item, i, skin))
          )
        )
      }
      if (v.name === 'TableRow')
        return h(
          'tr',
          { key, ...attrs },
          cell.children.map((item, i) =>
            v.header && i === 0
              ? h('th', { key: i, scope: 'row' }, draw(item, i, skin))
              : h('td', { key: i }, draw(item, i, skin))
          )
        )
      if (cell.children)
        return h(
          'div',
          { key, ...attrs },
          cell.children.map((item, i) => draw(item, i, skin))
        )
      // Fixed controls have no hooks. Give their native root the key directly.
      if (cell.attachInput || cell.attachButton) return control(cell, { ...attrs, key }, cell.value)
      return h(Control, { key, cell, attrs })
    }
    const classes = [
      'frame-component',
      design && design.scope + '-root',
      theme && design.scope + '-t-' + theme,
      host('className')
    ]
    return h(
      'div',
      {
        className: classes.filter(Boolean).join(' '),
        'data-frame': c.name,
        onClick: store.click,
        ref: store.attachLabels,
        'data-frame-mode': ['light', 'dark', 'auto'].includes(mode) ? mode : undefined,
        'data-frame-theme': theme,
        style: host('style')
      },
      options.stylesheet === false ? null : h('style', { 'data-frame-css': c.name }, css),
      store.tree.map((cell, i) => draw(cell, i, theme))
    )
  }
}
