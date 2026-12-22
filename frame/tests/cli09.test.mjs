import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { spawnSync } from 'node:child_process'
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { serve } from '../src/dev.mjs'
import { mount } from '../src/machine.mjs'
import { openProject } from '../src/project-node.mjs'

const cli = fileURLToPath(new URL('../bin/frame.mjs', import.meta.url))
const main =
  'import { caption } from "./labels/Caption"\ncomponent Main() { view { Text(caption("Ocean")) } }'
const part = 'export fn caption(name: String) -> String = "Hello {name}"'

function fixture(t) {
  const tmp = mkdtempSync(join(tmpdir(), 'frame-project-'))
  const root = join(tmp, 'app')
  mkdirSync(join(root, 'labels'), { recursive: true })
  t.after(() => rmSync(tmp, { recursive: true, force: true }))
  const put = (name, src) => writeFileSync(join(root, name), src)
  const command = (...args) =>
    spawnSync(process.execPath, [cli, ...args], { cwd: root, encoding: 'utf8' })
  put('App.frame', main)
  put('labels/Caption.frame', part)
  put('Ignored.frame', 'This unrelated file is intentionally incomplete')
  return { tmp, root, put, command }
}
function textOf(ir) {
  const m = mount(ir)
  try {
    return m.getSnapshot().view[0].args.text
  } finally {
    m.dispose()
  }
}

test('check and build use the reachable graph, track transitive edits and protect imported sources', (t) => {
  const { root, command, put } = fixture(t)
  const greeting = part.replace('caption', 'greeting')
  put('Greeting.frame', greeting)
  put(
    'labels/Caption.frame',
    'import { greeting } from "../Greeting"\nexport fn caption(name: String) -> String = greeting(name)'
  )
  const project = openProject(join(root, 'App.frame'))
  assert.equal(textOf(project.compile()), 'Hello Ocean')
  assert.equal(project.paths.size, 3)
  const before = command('check', 'App.frame', '--fingerprint')
  assert.equal(before.status, 0, before.stderr)
  put('Greeting.frame', '// whitespace\n' + greeting)
  assert.equal(command('check', 'App.frame', '--fingerprint').stdout, before.stdout)
  put('Greeting.frame', greeting.replace('Hello', 'Welcome'))
  const after = command('check', 'App.frame', '--fingerprint')
  assert.equal(after.status, 0, after.stderr)
  assert.notEqual(after.stdout, before.stdout)
  const build = command('build', 'App.frame', '--target', 'ir')
  assert.equal(build.status, 0, build.stderr)
  assert.equal(textOf(JSON.parse(readFileSync(join(root, 'App.json'), 'utf8'))), 'Welcome Ocean')
  const bad = command('build', 'App.frame', '-o', 'Greeting.frame', '--force')
  assert.notEqual(bad.status, 0)
  assert.match(bad.stderr, /different from the input/)
  assert.equal(readFileSync(join(root, 'Greeting.frame'), 'utf8'), greeting.replace('Hello', 'Welcome'))
})

test('diagnostics identify the file, local line and excerpt for both linking and target generation', (t) => {
  const { command, put } = fixture(t)
  put('labels/Caption.frame', '// line one\n' + part.replace('"Hello {name}"', '12'))
  const fail = command('check', 'App.frame')
  assert.notEqual(fail.status, 0)
  assert.match(fail.stderr, /Caption\.frame:2:/)
  assert.match(fail.stderr, /String = 12/)
  put('labels/Caption.frame', '// private\n' + part.replace('export ', ''))
  const hidden = command('check', 'App.frame')
  assert.match(hidden.stderr, /App\.frame:1:.*E0905/)
  assert.match(hidden.stderr, /Caption\.frame:2:/)
  put('labels/Caption.frame', '// no issue\n' + part)
  put('App.frame', main.replace('Main()', 'Main(x: Int)'))
  const build = command('build', 'App.frame')
  assert.notEqual(build.status, 0)
  assert.match(build.stderr, /App\.frame:2:.*E0601/)
})

test('imports stay inside the entry directory and exclude node_modules', (t) => {
  const { root, tmp, put } = fixture(t)
  writeFileSync(join(tmp, 'Outside.frame'), part)
  mkdirSync(join(root, 'node_modules'))
  put('node_modules/Caption.frame', part)
  for (const path of ['../Outside', './node_modules/Caption']) {
    put('App.frame', main.replace('./labels/Caption', path))
    const project = openProject(join(root, 'App.frame'))
    assert.throws(() => project.compile())
    assert.equal(project.paths.size, 1)
  }
})

test(
  'directory imports cannot follow a link outside the app',
  { skip: process.platform === 'win32' },
  (t) => {
    const { root, tmp, put } = fixture(t)
    writeFileSync(join(tmp, 'Outside.frame'), part)
    symlinkSync(tmp, join(root, 'linked'), 'dir')
    put('App.frame', main.replace('./labels/Caption', './linked/Outside'))
    assert.throws(() => openProject(join(root, 'App.frame')).compile(), /Symlink/)
  }
)

test(
  'project dev watches imported files, last working builds and newly created imports',
  { timeout: 15000 },
  async (t) => {
    const { root, put } = fixture(t)
    const server = serve(join(root, 'App.frame'), 0)
    t.after(() => server.stop())
    await once(server, 'listening')
    const url = 'http://127.0.0.1:' + server.address().port + '/events'
    async function events() {
      const response = await fetch(url, { signal: AbortSignal.timeout(11000) })
      const stream = response.body.pipeThrough(new TextDecoderStream()).getReader()
      t.after(() => stream.cancel().catch(() => {}))
      let buf = ''
      return async () => {
        while (!buf.includes('\n\n')) {
          const { value, done } = await stream.read()
          if (done) throw Error('Unexpected end of dev stream')
          buf += value
        }
        const end = buf.indexOf('\n\n')
        const event = JSON.parse(buf.slice(6, end))
        buf = buf.slice(end + 2)
        return event
      }
    }
    const next = await events()
    assert.equal(textOf((await next()).ir), 'Hello Ocean')
    put('save.tmp', part.replace('Hello', 'New'))
    renameSync(join(root, 'save.tmp'), join(root, 'labels/Caption.frame'))
    assert.equal(textOf((await next()).ir), 'New Ocean')
    put('labels/Caption.frame', 'export fn caption(x:')
    assert.match((await next()).error, /Caption\.frame:/)
    const reconnect = await events()
    const last = await reconnect()
    assert.match(last.error, /Caption\.frame:/)
    assert.equal(textOf(last.ir), 'New Ocean')
    put('App.frame', main.replace('Caption', 'Other'))
    assert.match((await next()).error, /Other/)
    // Create the file immediately, before the first asynchronous watch poll.
    put('labels/Other.frame', part.replace('Hello', 'Recovered'))
    assert.equal(textOf((await next()).ir), 'Recovered Ocean')
    put('labels/Caption.frame', part)
    put('labels/Other.frame', part.replace('Hello', 'Linked'))
    assert.equal(textOf((await next()).ir), 'Linked Ocean')
    // A new missing directory and immediate repair should work too.
    put('App.frame', main.replace('labels/Caption', 'more/Caption'))
    assert.match((await next()).error, /more/)
    mkdirSync(join(root, 'more'))
    put('more/Caption.frame', part)
    assert.equal(textOf((await next()).ir), 'Hello Ocean')
  }
)
