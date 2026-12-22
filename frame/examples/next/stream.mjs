import React from 'react'
import { renderToReadableStream } from 'react-dom/server'
import assert from 'node:assert/strict'
import { configure } from './app/frame/Frame.server.mjs'
import { findPresets } from '../../src/catalog.mjs'

// Hold the first read open until the renderer has sent the loading state.
// This checks ordering independently of scheduling speed and chunk sizes.
let release
const gate = new Promise((resolve) => {
  release = resolve
})
const calls = [],
  errors = []
const Page = configure({
  onRead: (e) => calls.push(e.source),
  onError: (e) => errors.push(e),
  sources: {
    'archive.featured': async () => {
      await gate
      return 'Ocean'
    },
    'api.search': findPresets
  }
})
const timer = setTimeout(() => {
  throw Error('Timed out waiting for the streaming render')
}, 10000)
try {
  const stream = await renderToReadableStream(
    React.createElement('main', null, React.createElement(Page)),
    { onError: (e) => errors.push(e) }
  )
  const decoder = new TextDecoder()
  const reader = stream.getReader()
  let html = ''
  async function more() {
    const { done, value } = await reader.read()
    html += decoder.decode(value, { stream: !done })
    return !done
  }
  while (!html.includes('Opening collection') && (await more())) {}
  assert.match(html, /Opening collection/)
  assert.doesNotMatch(html, /Tidal glass|Blue hour/)
  assert.deepEqual(calls, ['archive.featured'])
  release()
  while (await more()) {}
  assert.deepEqual(errors, [])
  assert.deepEqual(calls, ['archive.featured', 'api.search'])
  assert.match(html, />Tidal glass<\/h2>/)
  assert.match(html, />Blue hour<\/h2>/)
  assert.doesNotMatch(html, /archive\.featured/)
  console.log('The loading state streamed before both results. Each source ran once.')
} finally {
  release()
  clearTimeout(timer)
}
