import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
const base = '.next/static'
const files = readdirSync(base, { recursive: true }).filter((name) => name.endsWith('.js'))
assert.ok(files.length)
let client = false
for (const file of files) {
  const js = readFileSync(join(base, file), 'utf8')
  assert.doesNotMatch(js, /FRAME_READ_ONLY|frame-preset|Use 2 to 40 characters\./, file)
  if (js.includes('catalog.rename')) client = true
}
assert.ok(client)
console.log(
  'Verified the public contract and checked ' +
    files.length +
    ' client scripts for server implementation details.'
)
