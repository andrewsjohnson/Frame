import { createReactHost } from './react.mjs'

// A client entry point receives only a public root name, checked data inputs
// and the resources found below that root. Keep the registry on this side.
export function createIsland(React, program, roots, options = {}) {
  const hosts = new Map(
    roots.map((name) => [name, createReactHost(React, { ...program, entry: name }, options)])
  )
  return function FrameIsland({ name, inputs, resources }) {
    const host = hosts.get(name)
    if (!host) throw new Error('Unknown Frame client entry')
    return React.createElement(host.Boundary, {
      key: JSON.stringify([name, inputs, resources]),
      inputs,
      resources
    })
  }
}
