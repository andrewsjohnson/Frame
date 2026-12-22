import * as React from 'react'
import { configure, type Options } from './frame/Frame.server.mjs'
import { search } from './catalog'
import Library from './Library'

// This module stays on the server. Each render gets a new request cache.
export function createArchive(options: Options = {}) {
  const Archive = configure({
    Island: Library,
    sources: {
      'archive.featured': async () => 'Ocean',
      'api.search': search
    },
    ...options
  })
  return function Home() {
    return (
      <main>
        <header>
          <strong>
            <svg width="22" height="22" viewBox="0 0 22 22" aria-hidden="true">
              <path fill="currentColor" d="M1 1h20l-4 4H5v12l-4 4zm6 6h9l-4 4h-1v2l-4 4z" />
            </svg>
            Frame
          </strong>
          <span>Server rendering</span>
          <small>0.11</small>
        </header>
        <Archive />
        <footer>Frame language preview · An interactive catalog rendered with React</footer>
      </main>
    )
  }
}
