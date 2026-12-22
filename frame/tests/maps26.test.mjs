import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, mkdirSync, rmSync, readFileSync, writeFileSync } from 'node:fs'
import { SourceMap } from 'node:module'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createContext, runInContext } from 'node:vm'
import { compile, compileProject } from '../src/index.mjs'
import { serve } from '../src/dev.mjs'
import { emitReact, emitReactClient, emitRSC } from '../src/web.mjs'

const cli = fileURLToPath(new URL('../bin/frame.mjs', import.meta.url))
const calc = '// dependency\r\nexport fn quotient(d:Int) -> Int = 80 / d'
const main =
  'import { quotient } from "./lib/Calc"\ncomponent Main() { state n = 0 view { Text("🚆 {quotient(n)}") } }'
const files = { 'Main.frame': main, 'lib/Calc.frame': calc }
const ir = compileProject(files, 'Main.frame')
const expected = { file: 'lib/Calc.frame', line: 2, column: 39, offset: calc.lastIndexOf('/') }
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'frame-maps-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  function put(name, text) {
    const path = join(root, name)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, text)
  }
  function run(...args) {
    return spawnSync(process.execPath, args, { cwd: root, encoding: 'utf8' })
  }
  for (const [file, text] of Object.entries(files)) put(file, text)
  put('node_modules/react/package.json', '{"type":"module","exports":"./index.js"}')
  // Evaluate just the hooks and function components needed to mount each
  // generated entry. The error is raised before any DOM operation.
  put(
    'node_modules/react/index.js',
    `
    export function createElement(type,props,...children){
      return typeof type==='function'?type(props):{type,props,children}
    }
    export function useState(init){return [typeof init==='function'?init():init,()=>{}]}
    export function useRef(current){return {current}}
    export function useEffect(){}
    export function useSyncExternalStore(_,read){return read()}
  `
  )
  function failure(module, props = {}) {
    put(
      'probe.mjs',
      `
      import Component from './${module}'
      Error.stackTraceLimit=50
      try { Component(${JSON.stringify(props)}) }
      catch(e){console.log(JSON.stringify({frame:e.frame,at:e.at,stack:e.stack,message:e.message,code:e.code}))}
    `
    )
    const probe = run('--enable-source-maps', 'probe.mjs')
    assert.equal(probe.status, 0, probe.stderr)
    const error = JSON.parse(probe.stdout)
    assert.equal(error.message, 'Division by zero')
    assert.equal(error.code, 'R0001')
    return error
  }
  return { root, put, run, failure }
}
function mapOf(code) {
  const encoded = code.match(/^\/\/# sourceMappingURL=data:application\/json;base64,([\w+/=]+)$/m)?.[1]
  assert.ok(encoded)
  return JSON.parse(Buffer.from(encoded, 'base64').toString('utf8'))
}
function verifySites(code) {
  const payload = mapOf(code)
  assert.equal(payload.version, 3)
  assert.equal(Object.hasOwn(payload, 'sourcesContent'), false)
  const map = new SourceMap(payload)
  let count = 0
  const lines = code.split(/\r\n|[\r\n\u2028\u2029]/)
  for (const [line, s] of lines.entries()) {
    const loc = s.match(/^  \d+:\{location:(\{.*?\}),invoke/)
    if (!loc) continue
    count++
    const expectedLocation = JSON.parse(loc[1])
    const actual = map.findEntry(line, s.indexOf('fn(e,env,read)'))
    assert.equal(actual.originalSource, 'frame:///' + expectedLocation.file)
    assert.equal(actual.originalLine + 1, expectedLocation.line)
    assert.equal(actual.originalColumn + 1, expectedLocation.column)
  }
  assert.ok(count > 0)
  return payload
}
test('opt-in maps use executable call sites, preserve directives and leave ordinary modules unchanged', () => {
  for (const emit of [emitReact, emitReactClient]) {
    const before = emit(ir)
    const code = emit(ir, { sourceMap: files })
    assert.equal(code.startsWith("'use client'"), emit === emitReactClient)
    assert.deepEqual(verifySites(code).sources, ['frame:///lib/Calc.frame', 'frame:///Main.frame'])
    assert.equal(code, emit(ir, { sourceMap: new Map(Object.entries(files)) }))
    assert.equal(before, emit(ir))
    assert.doesNotMatch(before, /sourceMappingURL|program\.frameSites=/)
    assert.throws(() => emit(ir, { sourceMap: { 'Main.frame': main } }), /lib\/Calc.frame/)
    assert.throws(() => emit(ir, { sourceMap: main }), /all linked/)
  }
})
test('single-file maps handle astral characters, line separators and non-ASCII source', () => {
  const source = 'component App() { view { Text("🚆\u2028Here {1 / 0}") } }'
  const code = emitReact(compile(source), { sourceMap: source, entry: 'Train.frame' })
  assert.deepEqual(verifySites(code).sources, ['frame:///Train.frame'])
  assert.ok(code.includes('"column":' + (source.indexOf('/') + 1) + ',"offset":' + source.indexOf('/')))
})
test('CLI maps the exact operator and caller in an imported helper and rejects unsupported targets', (t) => {
  const { root, run, failure } = fixture(t)
  const args = [cli, 'build', 'Main.frame', '--source-map', '-o', 'Main.mjs', '--target']
  const wrong = run(...args, 'html')
  assert.notEqual(wrong.status, 0)
  assert.match(wrong.stderr, /--source-map requires/)
  const built = run(...args, 'react-client')
  assert.equal(built.status, 0, built.stderr)
  const code = readFileSync(join(root, 'Main.mjs'), 'utf8')
  assert.ok(!code.includes(root))
  verifySites(code)
  const error = failure('Main.mjs')
  assert.deepEqual(error.frame, expected)
  assert.equal(error.at, expected.offset)
  assert.match(error.stack, /frame:\/\/\/lib\/Calc\.frame:2:39/)
  const caller = main.split('\n')[1].indexOf('quotient(n)') + 1
  assert.ok(error.stack.includes('frame:///Main.frame:2:' + caller), error.stack)
})
test('RSC maps both modules while keeping mixed-file server bodies and server-only paths private', (t) => {
  const { put, failure } = fixture(t)
  const sources = {
    'lib/Calc.frame': calc,
    'private/Metric.frame': 'export server fn metric(d:Int) -> Int = 80 / d',
    'Page.frame': `import {quotient} from "./lib/Calc"
      import {metric} from "./private/Metric"
      client component Pane(d:Int){view{Text("{quotient(d)}")}}
      server component Page(){view{Text("PRIVATE {metric(0)}") Pane(0)}}`
  }
  const project = compileProject(sources, 'Page.frame')
  const output = emitRSC(project, { sourceMap: sources })
  const client = output['Frame.client.mjs']
  const server = output['Frame.server.mjs']
  assert.deepEqual(verifySites(client).sources, ['frame:///lib/Calc.frame', 'frame:///Page.frame'])
  assert.doesNotMatch(client, /Metric|PRIVATE/)
  assert.ok(verifySites(server).sources.includes('frame:///private/Metric.frame'))
  for (const [name, code] of Object.entries(output)) put(name, code)
  assert.deepEqual(
    failure('Frame.client.mjs', {
      name: JSON.parse(output['frame-manifest.json']).roots[0],
      inputs: { d: 0 },
      resources: []
    }).frame,
    expected
  )
  const second = failure('Frame.server.mjs')
  assert.deepEqual(second.frame, { file: 'private/Metric.frame', line: 1, column: 44, offset: 43 })
  assert.ok(second.at > second.frame.offset)
  assert.match(second.stack, /frame:\/\/\/private\/Metric\.frame:1:44/)
  const only = 'server component Page(){view{Text("Static")}}'
  assert.equal(emitRSC(compile(only), { sourceMap: only })['Frame.client.mjs'], 'export {}\n')
})
test(
  'live preview shows the imported runtime location and keeps positions out of behavior comparisons',
  { timeout: 12000 },
  async (t) => {
    const { root, put } = fixture(t)
    put(
      'Main.frame',
      main.replace('component Main', 'server fn hidden() -> String = "PRIVATE"\ncomponent Main')
    )
    const server = serve(join(root, 'Main.frame'), 0)
    t.after(() => server.stop())
    await once(server, 'listening')
    const base = 'http://127.0.0.1:' + server.address().port
    const html = await (await fetch(base)).text()
    const response = await fetch(base + '/events', { signal: AbortSignal.timeout(8000) })
    const stream = response.body.pipeThrough(new TextDecoderStream()).getReader()
    let data = ''
    while (!data.includes('\n\n')) data += (await stream.read()).value
    await stream.cancel()
    const message = data.slice(6, data.indexOf('\n\n'))
    assert.doesNotMatch(message, /PRIVATE|dependency/)
    assert.deepEqual(JSON.parse(message).positions[expected.offset], expected)
    let events
    const issue = { style: {} }
    const element = () => ({ style: {}, append() {} })
    const document = {
      body: element(),
      createElement: element,
      querySelector: element,
      getElementById: (id) => (id === 'issue' ? issue : element())
    }
    const script = html.split('<script type="module">')[1].split('</script>')[0]
    const globals = {
      document,
      FrameVendor: { React: { createElement: element }, createRoot: () => ({ render() {} }) },
      EventSource: class {
        constructor() {
          events = this
        }
      },
      AbortController,
      queueMicrotask,
      setTimeout,
      clearTimeout
    }
    const context = createContext(globals)
    runInContext(script, context)
    events.onmessage({ data: message })
    assert.match(issue.textContent, /lib\/Calc\.frame:2:39  R0001  Division by zero/)
    // A valid edit can recover without baking diagnostic metadata into IR.
    const good = JSON.parse(message)
    good.ir.components[0].fields[0].value.value = 4
    events.onmessage({ data: JSON.stringify(good) })
    assert.equal(issue.textContent, '')
    const installed = runInContext('last', context)
    assert.ok(installed.frameSites)
    assert.equal(JSON.stringify(installed), JSON.stringify(good.ir))
    const previous = runInContext('live.m', context)
    good.positions[expected.offset].line++
    events.onmessage({ data: JSON.stringify(good) })
    assert.equal(runInContext('live.m', context), previous)
    events.onmessage({ data: message })
    assert.match(issue.textContent, /lib\/Calc\.frame:2:39/)
    assert.equal(runInContext('live.m', context), previous)
    previous.dispose()
  }
)
