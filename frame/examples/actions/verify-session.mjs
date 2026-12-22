// Optional integration check for the Next.js version in the lockfile.
// The reference manifest and Flight response format are Next-specific.
// Exercise the production handlers over loopback with isolated processes.
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import next from 'next'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { once } from 'node:events'
import assert from 'node:assert/strict'
if (process.argv[2] !== '--session-check') {
  for (const mode of ['0', '1']) {
    const run = spawnSync(process.execPath, [fileURLToPath(import.meta.url), '--session-check'], {
      env: {
        ...process.env,
        NODE_ENV: 'production',
        NEXT_TELEMETRY_DISABLED: '1',
        FRAME_READ_ONLY: mode
      },
      stdio: 'inherit',
      timeout: 45000
    })
    if (run.error) throw run.error
    assert.equal(run.status, 0, 'Session test failed in mode ' + mode)
  }
} else await checkSession()

async function checkSession() {
  const entries = JSON.parse(readFileSync('.next/server/server-reference-manifest.json', 'utf8')).node
  const reference = (name) => Object.keys(entries).find((id) => entries[id].exportedName === name)
  const handler = next({ dev: false, dir: process.cwd(), hostname: '127.0.0.1' })
  await handler.prepare()
  const server = createServer(handler.getRequestHandler())
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  const readOnly = process.env.FRAME_READ_ONLY === '1'
  try {
    async function invoke(name, args, cookie = '') {
      const response = await fetch(origin + '/', {
        method: 'POST',
        headers: {
          'Next-Action': reference(name),
          Origin: origin,
          'Content-Type': 'text/plain;charset=UTF-8',
          Accept: 'text/x-component',
          cookie
        },
        body: JSON.stringify(args)
      })
      const body = await response.text()
      assert.equal(response.status, 200)
      const reply = body.split('\n').find((l) => l.startsWith('1:'))
      assert.ok(reply, 'Expected a server result')
      return {
        payload: JSON.parse(reply.slice(2)),
        saved: response.headers
          .getSetCookie()
          .map((v) => v.split(';')[0])
          .find((v) => v.startsWith('frame-preset='))
      }
    }
    assert.equal((await invoke('readTitle', [])).payload, 'Tidal glass')
    const invalid = await invoke('rename', [{ id: '2', title: 'Drift' }])
    assert.deepEqual(invalid, {
      payload: { ok: false, error: 'Invalid action input' },
      saved: undefined
    })
    const other = await invoke('rename', [{ id: 3, title: 'Drift' }])
    assert.deepEqual(other, { payload: { ok: false, error: 'Not authorized' }, saved: undefined })
    const bad = await invoke('rename', [{ id: 2, title: 'x' }])
    assert.deepEqual(bad, {
      payload: { ok: false, error: readOnly ? 'Not authorized' : 'Use 2 to 40 characters.' },
      saved: undefined
    })
    const reply = await invoke('rename', [{ id: 2, title: '  Blue   tidal  ' }])
    if (readOnly)
      assert.deepEqual(reply, { payload: { ok: false, error: 'Not authorized' }, saved: undefined })
    else {
      assert.deepEqual(reply.payload, { ok: true, value: 'Blue tidal' })
      assert.ok(reply.saved)
      assert.equal((await invoke('readTitle', [], reply.saved)).payload, 'Blue tidal')
      assert.equal((await invoke('readTitle', [])).payload, 'Tidal glass')
      const after = await invoke('rename', [{ id: 2, title: 'x' }], reply.saved)
      assert.equal(after.saved, undefined)
      assert.equal(after.payload.ok, false)
    }
    console.log(
      'Next production server function HTTP checks passed for ' +
        (readOnly ? 'read-only mode' : 'editable mode, session persistence and isolation')
    )
  } finally {
    server.closeAllConnections()
    server.close()
    await handler.close()
  }
}
