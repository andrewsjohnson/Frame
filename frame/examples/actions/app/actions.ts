'use server'

import { cookies } from 'next/headers'
import { bindActions, type ActionInputs } from './frame/Frame.server.mjs'

// This example edits one public preset in this browser's session only.
// A database-backed host can supply its authenticated principal here.
const execute = bindActions<{ canEdit: boolean }>({
  authorize: ({ name, args }, context) => context.canEdit && name === 'catalog.rename' && args.id === 2,
  actions: {
    'catalog.rename': async ({ title }, { reject }) => {
      const value = title.trim().replace(/\s+/g, ' ')
      if (value.length < 2 || value.length > 40) return reject('Use 2 to 40 characters.')
      const jar = await cookies()
      jar.set('frame-preset', encodeURIComponent(value), { httpOnly: true, sameSite: 'lax', path: '/' })
      return value
    }
  }
})
export async function rename(args: ActionInputs['catalog.rename']) {
  // Derive permissions here. Never accept the policy from the browser.
  return execute('catalog.rename', args, { canEdit: process.env.FRAME_READ_ONLY !== '1' })
}
export async function readTitle() {
  const jar = await cookies()
  try {
    const title = decodeURIComponent(jar.get('frame-preset')?.value ?? '').trim()
    if (title.length >= 2 && title.length <= 40) return title
  } catch {}
  return 'Tidal glass'
}
