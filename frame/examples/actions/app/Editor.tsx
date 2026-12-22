'use client'

import { configure } from './frame/Frame.client.mjs'
import { readTitle, rename } from './actions'

export default configure({
  sources: { 'api.title': () => readTitle() },
  // Wrap the function so no client-only context is sent to the server.
  actions: { 'catalog.rename': (args) => rename(args) }
})
