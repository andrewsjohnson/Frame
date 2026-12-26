import { styleAttributes, sameBehavior, emitCSS, canUpdateDisplay } from './design.mjs'
import { createResourceCache } from './pool.mjs'
import { mount, isReusableView } from './machine.mjs'
import { paint } from './trails.mjs'
import { isFragment, checkHosts, checkReactEntry } from './interop.mjs'
import { createPaletteTabs } from './palette.mjs'
import { createTextInput } from './text-input.mjs'
// prettier-ignore
// prettier-ignore
import { drawImage, drawLink, drawPager, drawSelectField, drawTable, drawTableRow, drawTime, nextSort } from './controls.mjs'

// React and storage are provided by the application. No global DOM or disk access on import.
export function createReactHost(React, ir, defaults = {}) {
  const { createElement: h, useState, useEffect, useLayoutEffect, useSyncExternalStore, useRef } = React
  const PaletteTabs = createPaletteTabs(React)
  const layout = typeof window === 'undefined' ? useEffect : useLayoutEffect
  const inks = ['#67e8cb', '#6aabff', '#ae9aff', '#ff8878', '#ffc662']
  const names = ['Mint', 'Sky', 'Iris', 'Coral', 'Amber']
  function Drawing({ paths, ink, paper, onPaint, attrs }) {
    const canvas = useRef(null)
    layout(() => {
      paint(canvas.current, paths, ink, paper)
      onPaint?.()
    }, [paths, ink, paper, onPaint])
    return h('canvas', {
      ...attrs,
      ref: canvas,
      width: 1440,
      height: 630,

      role: 'img',
      'aria-label': paths.count + ' trails in ' + ink
    })
  }
  const TextInput = createTextInput(React)
  function Owner({ name, inputs, config, host, path = ir.entry }) {
    const [instance] = useState(
      () =>
        config.staged?.get(path) ??
        mount(config.program?.current ?? ir, {
          ...config,
          name,
          props: inputs,
          ...(config.adoption && {
            previous: config.adoption.saved.get(path),
            restoreResources: config.adoption.replay
          }),
          instancePath: path,
          deferResources: true
        })
    )
    const mounted = useRef(false)
    layout(() => {
      if (!config.active) return
      config.staged.delete(path)
      config.active.set(path, instance)
      return () => {
        if (config.active.get(path) === instance) config.active.delete(path)
      }
    }, [instance, config, path])
    layout(() => {
      instance.setProps(inputs)
      instance.activate()
    }, [inputs, instance])
    useEffect(() => {
      mounted.current = true
      return () => {
        mounted.current = false
        // React may immediately reattach the same instance in development.
        queueMicrotask(() => {
          if (!mounted.current) instance.dispose()
        })
      }
    }, [instance])
    return h(Render, { instance, config, path, host })
  }
  function Render({ instance, config = defaults, path = ir.entry, host = {} }) {
    const gesture = useRef()
    const memo = useRef(null)
    const elements = (memo.current ??= new WeakMap())
    const s = useSyncExternalStore(instance.subscribe, instance.getSnapshot, instance.getSnapshot)
    function report(e) {
      if (config.onError) config.onError(e)
      else console.error(e)
    }
    const root = path === ir.entry
    // Child layout effects run before this one. A later conditional mount
    // must start fresh, even if that path existed before hot reload.
    layout(() => {
      if (root && config.initialResources && (config.hot || config !== defaults))
        config.initialResources = undefined
      if (root && config.adoption) {
        config.adoption.saved.clear()
        config.adoption = null
      }
    }, [root, config])
    const design = s.design
    // Cached event handlers must not keep earlier full snapshots alive.
    const sheet = design
    const theme =
      design && Object.hasOwn(design.themes, host.frameTheme) ? host.frameTheme : design?.primary
    const mode = ['light', 'dark', 'auto'].includes(host.frameMode) ? host.frameMode : undefined
    const registry = host.components ?? config.components
    if (root) checkHosts(config.program?.current ?? ir, registry)
    function content(slot, key, base) {
      return h(
        React.Fragment,
        { key },
        slot.nodes ? slot.nodes.map((v) => draw(v, slot.owner, base, slot.design)) : slot.value
      )
    }
    function draw(v, owner, base, design = sheet, inline = false) {
      // Reusing the element lets React skip reconciliation of an unchanged
      // region. Keep context, host overrides, inspectors and replay independent.
      if (!isReusableView(v) || config.inspect || host.partProps || owner !== instance || v.recorded)
        return element(v, owner, base, design, inline)
      const prev = elements.get(v)
      if (
        prev &&
        prev.owner === owner &&
        prev.base === base &&
        prev.design === design &&
        prev.inline === inline &&
        prev.theme === theme &&
        prev.mode === mode &&
        prev.registry === registry &&
        prev.config === config
      )
        return prev.node
      const node = element(v, owner, base, design, inline)
      elements.set(v, { node, owner, base, design, inline, theme, mode, registry, config })
      return node
    }
    function element(v, owner, base, design, inline) {
      const p = v.args,
        key = viewKey(v)
      // An inert recorded child has already run. Draw its captured tree
      // without mounting the component or starting another provider request.
      if (v.recorded)
        return h(
          'div',
          { key, className: 'frame-component', 'data-frame': v.kind },
          v.children.map((child) => draw(child, owner, childPath(base, key), design))
        )
      if (v.slot) return content(v.slot, key, childPath(base, key))
      if (v.react) {
        const component =
          registry && Object.hasOwn(registry, v.hostName) ? registry[v.hostName] : PaletteTabs
        const inputs = { key }
        for (const [name, value] of Object.entries(p)) {
          inputs[name] = isFragment(value)
            ? content(value, name, childPath(childPath(base, key), name))
            : value
        }
        return h(component, inputs)
      }
      const part = v.part && Object.hasOwn(host.partProps ?? {}, v.part) ? host.partProps[v.part] : null
      const attrs = styleAttributes(design, v.appearance, v.skin ?? (v.mode ? theme : null), v.mode)
      attrs.className = ['frame-' + v.kind.toLowerCase(), attrs.className, part?.className]
        .filter(Boolean)
        .join(' ')
      attrs.style = { ...attrs.style, ...part?.style }
      attrs['data-frame-node'] = v.site
      attrs['data-frame-part'] = v.part
      attrs['data-frame-theme'] = v.skin ?? (v.mode ? theme : undefined)
      if (config.inspect) attrs['data-frame-select'] = config.inspect(v, path)
      if (!design && v.args.gap != null) attrs.style.gap = v.args.gap
      if (!design && v.args.height != null) attrs.style.height = v.args.height
      const bind = (value, group) => {
        try {
          owner.bind(
            p.value.path,
            value,
            group ?? (gesture.current?.key === key ? gesture.current.id : undefined)
          )
        } catch (e) {
          report(e)
        }
      }
      const fire = (event) => {
        try {
          Promise.resolve(typeof event === 'function' ? event() : owner.dispatch(event)).catch(report)
        } catch (error) {
          report(error)
        }
      }
      if (v.component)
        return h(Owner, {
          key,
          name: v.kind,
          inputs: p,
          config,
          host: { partProps: host.partProps, components: registry },
          path: childPath(base, key)
        })
      // A table's checkboxes write the list of chosen row ids.
      const choose = (list) => {
        try {
          owner.bind(p.selected.path, list)
        } catch (e) {
          report(e)
        }
      }
      switch (v.kind) {
        case 'Grid':
        case 'Column':
        case 'Row':
          return h(
            inline ? 'span' : 'div',
            { key, ...attrs },
            v.children.map((child) => draw(child, owner, base, design, inline))
          )
        case 'Table':
          return drawTable(h, v, attrs, key, (row) => draw(row, owner, base, design, false), {
            sort: (column) => {
              const next = nextSort(p, column)
              try {
                owner.bind(p.sort.path, next.by)
                owner.bind(p.descending.path, next.down)
              } catch (e) {
                report(e)
              }
            },
            select: choose
          })
        case 'TableRow':
          return drawTableRow(h, v, attrs, key, (cell) => draw(cell, owner, base, design, false), {
            select: choose
          })
        case 'Spinner':
          return h(
            'span',
            { key, role: 'status', ...attrs },
            h('i', { 'aria-hidden': true }),
            p.label || 'Loading…'
          )
        case 'Title':
          return h('h' + (p.level ?? 2), { key, ...attrs }, p.text)
        case 'Text':
          return h('span', { key, ...attrs }, p.text)
        case 'ErrorText':
          return h('span', { key, role: 'alert', ...attrs }, p.text)
        case 'Button':
          return h(
            'button',
            {
              key,
              type: 'button',
              ...attrs,
              disabled: p.enabled === false,
              'data-quiet': p.quiet || undefined,
              onClick: () => fire(p.onPress)
            },
            v.children.length
              ? v.children.map((child) => draw(child, owner, base, design, true))
              : p.label
          )
        case 'TextField':
          return h(TextInput, { key, p, bind, attrs, submit: () => fire(p.onSubmit) })
        case 'Slider':
          return h(
            'label',
            { key, ...attrs },
            h('span', {}, p.label),
            h('input', {
              type: 'range',
              onPointerDown: () => {
                gesture.current = { key, id: Symbol() }
              },
              onPointerUp: () => {
                gesture.current = null
              },
              onPointerCancel: () => {
                gesture.current = null
              },
              onBlur: () => {
                gesture.current = null
              },
              onKeyDown: () => {
                gesture.current = null
              },
              'aria-label': p.label,
              disabled: p.enabled === false,
              min: p.range[0],
              max: p.range[1],
              step: 1,
              value: p.value.value,
              onChange: (e) => bind(+e.target.value)
            }),
            h('output', {}, p.value.value)
          )
        case 'Pager':
          return drawPager(h, p, { key, ...attrs }, bind)
        case 'Toggle':
          return h(
            'label',
            { key, ...attrs },
            p.label,
            h('input', {
              type: 'checkbox',
              disabled: p.enabled === false,
              checked: p.value.value,
              onChange: (e) => bind(e.target.checked)
            })
          )
        case 'Select':
          return drawSelectField(React, p, attrs, key, bind)
        case 'Link':
          return drawLink(h, v, { key, ...attrs }, config.Link, (child) =>
            draw(child, owner, base, design, true)
          )
        case 'Image':
          return drawImage(h, p, { key, ...attrs })
        case 'Time':
          return drawTime(h, p, { key, ...attrs }, useSyncExternalStore)
        case 'Palette':
          return h(
            'div',
            { key, ...attrs, role: 'group', 'aria-label': p.label },
            h('span', {}, p.label),
            ...inks.map((ink, i) =>
              h('button', {
                key: ink,
                'aria-label': names[i],
                title: names[i],
                type: 'button',
                style: {
                  backgroundColor: ink,
                  width: 24,
                  height: 24,
                  borderRadius: '50%',
                  outline: p.value.value === ink ? '2px solid currentColor' : undefined,
                  outlineOffset: 3
                },
                'aria-pressed': p.value.value === ink,
                disabled: p.enabled === false,
                onClick: () => bind(ink)
              })
            ),
            h('input', {
              type: 'color',
              'aria-label': 'Custom ' + p.label,
              disabled: p.enabled === false,
              value: p.value.value,
              onChange: (e) => bind(e.target.value)
            })
          )
        case 'Plot':
          return h(Drawing, {
            key,
            paths: p.paths,
            ink: p.ink,
            paper: p.paper,
            attrs,
            onPaint: config.onPaint
          })
      }
    }
    const classes = [
      'frame-component',
      root && design && design.scope + '-root',
      root && theme && design.scope + '-t-' + theme,
      host.className
    ].filter(Boolean)
    return h(
      'div',
      {
        className: classes.join(' '),
        'data-frame': s.name,
        'data-frame-mode': mode,
        'data-frame-theme': root ? theme : undefined,
        style: host.style
      },
      root && config.stylesheet !== false
        ? h('style', { 'data-frame-css': s.name }, emitCSS({ components: (config.program?.current ?? ir).components, design }))
        : null,
      s.view.map((v) => draw(v, instance, path))
    )
  }
  // The declarations give explicit Frame inputs precedence over optional
  // host props. In particular a String named style is data, never DOM CSS.
  const inputNames = new Set(ir.components.find((c) => c.name === ir.entry)?.params.map((p) => p.name))
  const hostKeys = ['className', 'style', 'partProps', 'frameTheme', 'frameMode', 'components'].filter(
    (key) => !inputNames.has(key)
  )
  function App(props) {
    checkReactEntry(ir)
    const [config] = useState(() => ({
      ...defaults,
      resourceCache: defaults.resourceCache ?? createResourceCache()
    }))
    return h(Owner, {
      name: ir.entry,
      inputs: props,
      config,
      host: Object.fromEntries(hostKeys.map((key) => [key, props[key]]))
    })
  }
  // Keep private hydration props out of the user input namespace. A server
  // component can even supply a data field called key through this wrapper.
  function Boundary({ inputs, resources }) {
    const [config] = useState(() => ({
      ...defaults,
      initialResources: resources,
      resourceCache: defaults.resourceCache ?? createResourceCache()
    }))
    return h(Owner, { name: ir.entry, inputs, config, host: {} })
  }
  return { App, Render, Boundary }
}

function viewKey(v) {
  return v.kind + ':' + (v.key === null ? v.id : v.id + ':' + v.key)
}
function childPath(path, key) {
  return path + '/' + key.length + ':' + key
}

// Build the entire visible candidate before retiring the last working preview.
// A new React host adopts these instances on mount. Removed children leave the
// map on unmount, so reintroducing a key later starts fresh.
export function createLivePreview(React, ir, options = {}, prior) {
  checkHosts(ir, options.components)
  // A React host can defer, omit, or reorder its JSX. Keep typed data
  // through the initial commit only. Never eagerly mount its children.
  // Capture only the replay flag in stage(). Closing over prior here would
  // keep every preceding session alive through the returned preview methods.
  const replay = !!prior?.checkpoint
  const saved = new Map(prior?.checkpoint)
  if (prior?.active && !replay) {
    for (const [path, instance] of prior.active) {
      const { name, types, defaults } = instance.getSnapshot()
      const state = instance.getConfirmedState()
      saved.set(path, { name, types, state, defaults })
    }
  }
  const staged = new Map(),
    active = new Map()
  const config = {
    ...options,
    hot: true,
    adoption: prior ? { saved, replay } : null,
    staged,
    active,
    program: { current: ir },
    resourceCache: options.resourceCache ?? createResourceCache()
  }
  function restyle(next) {
    if (!active.size) return false
    const captions = !sameBehavior(ir, next)
    if (captions && !canUpdateDisplay(ir, next)) return false
    const transaction = Array.from(active.values(), (m) => m.prepareStyles(next, captions))
    config.program.current = ir = next
    const notifications = transaction.map((install) => install())
    for (const send of notifications) send()
    return true
  }
  function stage(name, props, path) {
    if (active.size >= 512) throw Error('Live preview exceeds 512 components')
    const previous = saved.get(path)
    saved.delete(path)
    const m = mount(ir, {
      ...config,
      name,
      props,
      previous,
      instancePath: path,
      deferResources: true,
      restoreResources: replay
    })
    active.set(path, m)
    if (path !== ir.entry) staged.set(path, m)
    function visit(nodes, base = path) {
      for (const v of nodes) {
        // The host decides whether its children actually mount. Eagerly
        // staging a hidden child here would start effects before mount.
        if (v.react) continue
        if (v.component) stage(v.kind, v.args, childPath(base, viewKey(v)))
        else visit(v.children, v.slot ? childPath(base, viewKey(v)) : base)
      }
    }
    visit(m.getSnapshot().view)
    return m
  }
  function dispose() {
    for (const m of active.values()) m.dispose()
    active.clear()
    staged.clear()
    config.adoption = null
  }
  try {
    const m = stage(ir.entry, options.props || {}, ir.entry)
    // Effects start only after every visible instance can be constructed.
    if (!options.deferActivation) for (const instance of active.values()) instance.activate()
    const { Render } = createReactHost(React, ir, config)
    return { m, Render, active, dispose, restyle }
  } catch (err) {
    dispose()
    throw err
  }
}
