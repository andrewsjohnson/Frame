import { readFileSync, readdirSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import assert from 'node:assert/strict'
const root = '.next/static'
const files = readdirSync(root, { recursive: true }).filter((f) => f.endsWith('.js'))
assert.ok(files.length)
let bytes = 0,
  compressed = 0
for (const f of files) {
  const body = readFileSync(root + '/' + f)
  assert.ok(!body.includes('archive.first'), 'Private source in ' + f)
  bytes += body.length
  compressed += gzipSync(body, { level: 9 }).length
}
console.log('All production browser chunks', { count: files.length, bytes, gzipBytes: compressed })
// Baseline with the pinned Next/React versions is 313,443 bytes for all chunks.
assert.ok(compressed <= 360 * 1024, 'All route chunks exceed the 360 KiB gzip budget')
