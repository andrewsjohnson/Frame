// Embed the exact demos from the candidate. Give each practice run separate
// storage so a tester cannot replace real Relay boards or studio drafts.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const read = (name) => readFileSync(new URL(name, import.meta.url))
const apps = {
  book: ['../frame/demo/Handbook.html', null],
  relay: ['../Relay/Relay.html', 'frame-relay:v1'],
  studio: ['../frame/demo/Tidepress.html', 'tidepress:v1']
}
const files = {}
for (const [id, [path, key]] of Object.entries(apps)) {
  const html = read(path)
  if (key) assert.equal(html.toString().split(key).length, 2, 'Review storage isolation for ' + path)
  files[id] = { key, body: html.toString('base64') }
}
const output = resolve(process.argv[2] ?? 'Frame-Device-Check.html')
const version = JSON.parse(read('../frame/package.json')).version
const template = read('device.html').toString().replaceAll('FRAME_VERSION', version)
assert.equal(template.split("'BUNDLE_DATA'").length, 2)
writeFileSync(
  output,
  template.replace("'BUNDLE_DATA'", () => JSON.stringify(files))
)
console.log(output)
