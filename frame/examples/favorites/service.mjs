// A single local Node host owns the file. The comparison and file replacement
// run in the same turn, so two requests cannot commit the same revision.
import {
  closeSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { dirname, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import { compile } from '../../src/check.mjs'
import { createServerActions } from '../../src/actions.mjs'

const program = compile(readFileSync(new URL('Favorites.frame', import.meta.url), 'utf8'))
const defaults = [
  [1, 'Bulbasaur'],
  [25, 'Pikachu'],
  [133, 'Eevee']
]
const validID = (id) => Number.isInteger(id) && id > 0 && id <= 2147483647
const validToken = (token) =>
  typeof token === 'string' &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(token)
const revision = (n) => Number.isSafeInteger(n) && n >= 0

function restore(file, names) {
  let raw
  try {
    raw = readFileSync(file, 'utf8')
  } catch (e) {
    if (e.code === 'ENOENT') return new Map()
    throw e
  }
  const state = JSON.parse(raw)
  const result = new Map()
  if (state?.schema !== 1 || !Array.isArray(state.rows)) throw Error('Unsupported favorites file')
  for (const row of state.rows) {
    if (
      !names.has(row?.id) ||
      result.has(row.id) ||
      !revision(row.revision) ||
      !row.revision ||
      typeof row.starred !== 'boolean' ||
      !validToken(row.operation)
    )
      throw Error('Invalid favorites file or item missing from catalog')
    result.set(row.id, row)
  }
  return result
}

function persist(file, rows) {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
  const tmp = file + '.' + randomUUID() + '.tmp'
  const fd = openSync(tmp, 'wx', 0o600)
  try {
    try {
      writeFileSync(fd, JSON.stringify({ schema: 1, rows: [...rows.values()] }) + '\n')
      fsyncSync(fd)
    } finally {
      closeSync(fd)
    }
    renameSync(tmp, file)
  } catch (err) {
    rmSync(tmp, { force: true })
    throw err
  }
}

async function readRequest(req) {
  let bytes = 0
  const chunks = []
  for await (const chunk of req) {
    bytes += chunk.length
    if (bytes > 1024) return null
    chunks.push(chunk)
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    return null
  }
}

export function createFavoritesService({ file, names = defaults, base = '/api/favorites' }) {
  const path = resolve(file)
  const catalog = new Map(names)
  for (const [id, name] of catalog) {
    if (!validID(id) || typeof name !== 'string' || !name.trim() || name.length > 1024)
      throw Error('Invalid catalog entry')
  }
  if (!/^\/(?:[\w-]+\/)*[\w-]+$/.test(base)) throw Error('Expected a local API path')
  let rows = restore(path, catalog)
  // The sum is a collection revision. Each accepted write advances it once.
  let clock = [...rows.values()].reduce((n, row) => n + row.revision, 0)
  if (!revision(clock)) throw Error('Invalid collection revision')
  function snapshot() {
    const ids = [...rows.values()]
      .filter((r) => r.starred)
      .map((r) => r.id)
      .sort((a, b) => a - b)
    return {
      ids,
      names: ids.map((id) => catalog.get(id)),
      revisions: Object.fromEntries([...rows].map(([id, r]) => [id, r.revision]))
    }
  }
  function detail(id, operation) {
    const row = rows.get(id)
    return {
      id,
      revision: row?.revision ?? 0,
      starred: row?.starred ?? false,
      clock,
      confirmed: !!operation && row?.operation === operation
    }
  }

  // The demo accepts writes from its single local catalog. Check the complete
  // Frame contract before making a change, even for requests from other clients.
  const execute = createServerActions(program, {
    authorize: ({ args }, { id }) => args.choice.id === id && catalog.has(id),
    actions: {
      'dex.save': ({ choice }, { context, fail }) => {
        const { id, expected, operation } = context
        const reject = () => fail({ tag: 'Rejected', values: [] })
        if (choice.refuse) reject()
        const last = rows.get(id)
        if (
          last?.operation === operation &&
          last.revision === expected + 1 &&
          last.starred === choice.starred
        )
          return last.starred
        if ((last?.revision ?? 0) !== expected || last?.operation === operation) {
          context.conflict = true
          reject()
        }
        if (!revision(clock + 1)) throw Error('Revision limit reached')
        const next = new Map(rows)
        next.set(id, { id, revision: expected + 1, starred: choice.starred, operation })
        persist(path, next)
        rows = next
        clock++
        return choice.starred
      }
    }
  })

  async function handle(req, res) {
    const route = req.url.split('?')[0]
    if (route !== base && !route.startsWith(base + '/')) return false
    function send(status, body) {
      res.writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff'
      })
      res.end(JSON.stringify(body))
      return true
    }
    const { host, origin } = req.headers
    if (
      !/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host) ||
      (origin && origin !== 'http://' + host && origin !== 'https://' + host) ||
      req.headers['sec-fetch-site'] === 'cross-site'
    )
      return send(403, { error: 'Local requests only' })
    if (route === base) {
      if (req.method !== 'GET') return send(405, { error: 'Expected GET' })
      return send(200, { names: snapshot().names, clock })
    }
    const segment = route.slice(base.length + 1)
    const id = Number(segment)
    if (String(id) !== segment || !catalog.has(id)) return send(404, { error: 'Unknown item' })
    const operation = req.headers['x-frame-operation']
    if (operation !== undefined && !validToken(operation))
      return send(400, { error: 'Invalid operation' })
    if (req.method === 'GET') return send(200, detail(id, operation))
    if (req.method !== 'PUT') return send(405, { error: 'Expected GET or PUT' })
    if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] ?? ''))
      return send(415, { error: 'Expected JSON' })
    if (Number(req.headers['content-length']) > 1024) return send(413, { error: 'Request too large' })
    const body = await readRequest(req)
    if (
      !operation ||
      !revision(body?.expected) ||
      Object.keys(body).length !== 2 ||
      !body.choice ||
      body.choice.id !== id ||
      Object.keys(body.choice).length !== 3
    )
      return send(400, { error: 'Invalid request' })
    const context = { id, operation, expected: body.expected }
    const result = await execute('dex.save', { choice: body.choice }, context)
    if (result.ok) return send(200, detail(id, operation))
    if (context.conflict) return send(409, detail(id, operation))
    if (result.failure) return send(422, result)
    if (result.error === 'Invalid action input') return send(400, result)
    return send(503, { error: 'Save unavailable' })
  }
  return { handle, snapshot }
}
