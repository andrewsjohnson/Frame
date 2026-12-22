// Exercise only a fresh, local production server. Each run has its own browser context.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { setTimeout as pause } from 'node:timers/promises'

async function exercise(...args) {
  const run = spawn(process.execPath, ['verify-browser.mjs', ...args], { stdio: 'inherit' })
  const [code] = await once(run, 'exit')
  assert.equal(code, 0, 'Browser checks failed')
}
const socket = createServer()
socket.listen(0, '127.0.0.1')
await once(socket, 'listening')
const port = socket.address().port
await new Promise((resolve) => socket.close(resolve))
const origin = 'http://127.0.0.1:' + port
const next = createRequire(import.meta.url).resolve('next/dist/bin/next')
const server = spawn(process.execPath, [next, 'start', '-H', '127.0.0.1', '-p', String(port)], {
  stdio: 'inherit',
  env: { ...process.env, NEXT_TELEMETRY_DISABLED: '1', TIDEPRESS_ORIGIN: '', FRAME_READ_ONLY: '0' }
})
const exited = once(server, 'exit')
try {
  let ready = false
  for (let i = 0; i < 100 && server.exitCode === null; i++) {
    try {
      const response = await fetch(origin)
      await response.text()
      if (response.ok) {
        ready = true
        break
      }
    } catch {}
    await pause(150)
  }
  assert.ok(ready, 'Build the application before the browser checks')
  const wrongOrigin = await fetch(origin + '/api/prints', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'https://invalid.example' },
    body: '{}'
  })
  assert.equal(wrongOrigin.status, 403)
  await exercise(origin)
  await exercise()
} finally {
  if (server.exitCode === null) server.kill()
  await exited
}
