import { cookies } from 'next/headers'
import { bindActions } from '../../frame/Frame.server.mjs'
import { find, problem, update } from '../../../collection.mjs'
import { readPrints, cookieName } from '../../storage.mjs'

const execute = bindActions({
  authorize: ({ name }, context) => name === 'prints.save' && context.writable,
  actions: {
    'prints.save': async ({ item }, api) => {
      const issue = problem(item)
      if (issue) return api.fail(issue)
      const next = update(await readPrints(), item)
      const value = Buffer.from(JSON.stringify(next)).toString('base64url')
      const jar = await cookies()
      jar.set(cookieName, value, {
        path: '/',
        httpOnly: true,
        sameSite: 'lax',
        secure: api.context?.secure ?? false
      })
      return item
    }
  }
})
export async function GET(request) {
  const q = new URL(request.url).searchParams.get('q') ?? ''
  return Response.json(find(await readPrints(), q), {
    headers: { 'Cache-Control': 'private, no-store' }
  })
}
export async function POST(request) {
  const origin = request.headers.get('origin')
  // Behind a reverse proxy, pin the canonical external origin in configuration.
  // For direct connections use the request's Host. Next can rewrite the URL to localhost.
  const expected =
    process.env.TIDEPRESS_ORIGIN || new URL(request.url).protocol + '//' + request.headers.get('host')
  if (!origin || origin !== expected || request.headers.get('content-type') !== 'application/json')
    return new Response(null, { status: 403 })
  let input
  try {
    input = await request.json()
  } catch {
    return new Response(null, { status: 400 })
  }
  const result = await execute('prints.save', input, {
    writable: process.env.FRAME_READ_ONLY !== '1',
    secure: origin.startsWith('https:')
  })
  return Response.json(result)
}
