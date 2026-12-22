// Run from the SDK root. Pass the extracted Frame 0.7.0 directory to
// compile the original sources. Never import code from the old SDK.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { openProject } from '../src/project-node.mjs'
import { emitHTML, emitReact, emitRSC } from '../src/web.mjs'
import { mount } from '../src/index.mjs'

const version = (root) => JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version
const sizes = (text) => ({
  bytes: Buffer.byteLength(text),
  gzipBytes: gzipSync(text, { level: 9 }).length
})
const build = (path) => openProject(path).compile()
const legacy = process.argv[2]
const report = { version: version('.'), node: process.version }
const options = process.argv.slice(2)
if (options.length > 1 || legacy?.startsWith('-'))
  throw Error('Usage: node tools/release-check.mjs [path-to-extracted-0.7.0/frame]')
if (legacy) {
  assert.equal(version(legacy), '0.7.0', 'Supply the original 0.7.0 directory')
  const names = [
    'Components',
    'Counter',
    'Exposure',
    'Gallery',
    'Models',
    'Scratch',
    'Search',
    'Styles',
    'Tasks',
    'Trails'
  ]
  for (const name of names) {
    const ir = build(join(legacy, 'examples', name + '.frame'))
    assert.ok(emitReact(ir).includes('export default configure()'), name)
    assert.ok(emitHTML(ir).includes('</html>'), name)
    const m = mount(ir)
    try {
      assert.ok(m.getSnapshot().view.length, name)
      if (name === 'Counter') {
        await m.dispatch('increment')
        assert.equal(m.getSnapshot().state.count, 1)
        await m.dispatch('reset')
        assert.equal(m.getSnapshot().state.count, 0)
      }
      if (name === 'Styles') {
        await m.dispatch('next')
        assert.equal(m.getSnapshot().state.seed, 5)
      }
    } finally {
      m.dispose()
    }
  }
  report.from070 = {
    compiledEmittedAndMounted: names,
    actions: ['Counter.increment', 'Counter.reset', 'Styles.next']
  }
}
function current() {
  const search = build('examples/library/Search.frame')
  const rsc = emitRSC(build('examples/Server.frame'))
  const client = rsc['Frame.client.mjs']
  assert.ok(rsc['Frame.server.mjs'].includes('archive.featured'))
  assert.ok(!client.includes('archive.featured'), 'server source in client output')
  return { 'Search.mjs': emitReact(search), 'Search.html': emitHTML(search), ...rsc }
}
const outputs = current()
assert.deepEqual(current(), outputs, 'generated output changed between builds')
report.outputs = Object.fromEntries(Object.entries(outputs).map(([name, text]) => [name, sizes(text)]))
console.log(JSON.stringify(report, null, 2))
