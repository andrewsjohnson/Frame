import { createDebugSession } from './history.mjs'
import { createLivePreview } from './react.mjs'
import { registerInspector } from './devtools.mjs'

// React retains the function exported by the first evaluation. Only the
// program and subscriptions outlive a module update, never a shared store.
export function updateFrameModule(hot, program) {
  // Location tables move even on whitespace edits. Leave runtime lookups
  // intact without treating a new line number as a behavior change.
  if (program.frameSites) Object.defineProperty(program, 'frameSites', { enumerable: false })
  const live = hot?.data.frame ?? { listeners: new Set() }
  if (hot) hot.data.frame = live
  live.program = program
  for (const listener of live.listeners) listener()
  return live
}

function frameController(React, live, options, props, refresh, show) {
  let debug,
    inspector,
    mounted = false
  const inputs = { ...props }
  // The plugin or the host can fix hiding on. Otherwise the panel switches it.
  const fixed = options.hideValues === true
  const config = {
    ...options,
    props: inputs,
    deferActivation: true,
    components: props.components ?? options.components,
    onHistory() {
      queueMicrotask(() => inspector?.render())
    }
  }
  function replace(reset = false) {
    const next = live.program
    if (!reset && !next.functions.some((f) => f.js && !f.js.plan) && debug?.restyle(next)) {
      inspector?.render()
      return
    }
    const old = debug
    const prior = reset ? undefined : old?.session
    if (show) debug = createDebugSession(React, next, config, prior)
    else {
      const session = createLivePreview(React, next, config, prior)
      debug = { session, restyle: session.restyle, dispose: session.dispose }
    }
    old?.dispose()
    if (mounted) refresh()
  }
  replace()
  const update = () => {
    try {
      replace()
    } catch (error) {
      if (options.onError) options.onError(error)
      else console.error('[Frame] Kept the previous preview.', error)
    }
  }
  const controller = {
    get debug() {
      return debug
    },
    reset() {
      replace(true)
    },
    hideFixed: fixed,
    // A later hot update makes a new session, so keep the choice here too.
    hide(next) {
      if (fixed) return
      config.hideValues = next
      debug.hideValues = next
    },
    seek(id, branch) {
      debug.seek(id, branch)
      refresh()
    },
    commit(next) {
      for (const key of Object.keys(inputs)) if (!Object.hasOwn(next, key)) delete inputs[key]
      Object.assign(inputs, next)
      config.components = next.components ?? options.components
      debug.session.m.setProps(inputs)
      debug.session.m.activate()
      inspector?.render()
    },
    connect() {
      mounted = true
      live.listeners.add(update)
      if (show) inspector = registerInspector(controller)
      return () => {
        mounted = false
        live.listeners.delete(update)
        inspector?.remove()
        inspector = undefined
        // StrictMode may immediately reattach the very same controller.
        queueMicrotask(() => {
          if (!mounted) debug.dispose()
        })
      }
    }
  }
  return controller
}

export function createViteComponent(React, live, options, show) {
  return function Frame(props) {
    const [, refresh] = React.useReducer((n) => n + 1, 0)
    const [controller] = React.useState(() =>
      frameController(React, live, options, props, refresh, show)
    )
    const session = controller.debug.session
    React.useLayoutEffect(() => controller.connect(), [controller])
    React.useLayoutEffect(() => controller.commit(props), [controller, session, props])
    const inputs = session.m.getSnapshot().props
    const host = {}
    for (const key of ['className', 'style', 'partProps', 'frameTheme', 'frameMode', 'components'])
      if (!Object.hasOwn(inputs, key)) host[key] = props[key]
    return React.createElement(session.Render, { instance: session.m, host })
  }
}
