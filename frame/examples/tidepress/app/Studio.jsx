'use client'
import * as React from 'react'
import { configure } from './frame/Frame.client.mjs'
import { makePrintControls } from '../controls.mjs'

export default configure({
  components: makePrintControls(React),
  sources: {
    'prints.find': async ({ query }, ctx) => {
      try {
        const response = await fetch('/api/prints?q=' + encodeURIComponent(query), {
          signal: ctx.signal,
          cache: 'no-store'
        })
        if (response.ok) return await response.json()
      } catch (error) {
        if (ctx.signal.aborted) throw error
      }
      return ctx.fail({ tag: 'Unavailable', values: [] })
    }
  },
  actions: {
    'prints.save': async (args) => {
      const response = await fetch('/api/prints', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(args)
      })
      if (!response.ok) return { ok: false, failure: { tag: 'WriteFailed', values: [] } }
      return response.json()
    }
  }
})
