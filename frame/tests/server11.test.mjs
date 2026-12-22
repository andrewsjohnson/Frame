import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  readFileSync,
  writeFileSync,
  mkdtempSync,
  rmSync,
  readdirSync,
  linkSync,
  unlinkSync
} from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import {
  compile,
  createServerPage,
  createServerRequest,
  splitProgram,
  mount,
  findPresets,
  emitWasm,
  emitDeclarations
} from '../src/index.mjs'
import { emitReact, emitReactClient, emitRSC, emitHTML } from '../src/web.mjs'

const roundTrip = (x) => JSON.parse(JSON.stringify(x))
const graph = (src) => splitProgram(compile(src))
const sample = readFileSync(new URL('../examples/Server.frame', import.meta.url), 'utf8')
const program = compile(sample)
const archive = splitProgram(program)
const sources = { 'archive.featured': async () => 'Ocean', 'api.search': findPresets }
const flush = () => new Promise((r) => setImmediate(r))

test('archive renders its loading view first, then transfers only the visible public resource', async () => {
  const calls = []
  const request = createServerRequest(archive, { sources, onRead: (e) => calls.push(e.source) })
  const page = request.component('Archive')
  assert.deepEqual(calls, [])
  assert.equal(page.initial.view[1].args.label, 'Opening collection…')
  const result = await page.settle()
  assert.equal(result.view[1].args.text, 'Ocean collection')
  const v = result.view[2]
  const wire = roundTrip(await request.island(v.kind, { ...v.args, unknown: 'private detail' }))
  assert.deepEqual(calls, ['archive.featured', 'api.search'])
  assert.equal(request.reads, 2)
  assert.equal(wire.name, 'Finder')
  assert.deepEqual(wire.inputs, { start: 'ocean' })
  assert.equal(wire.resources.length, 1)
  assert.deepEqual(wire.resources[0].value.values, [findPresets({ query: 'ocean' })])
  assert.doesNotMatch(
    JSON.stringify(wire),
    /archive\.featured|private detail|edition|Archive|stack|signal/
  )
})

test('browser reads follow the sequence 0, 1, 1, 2 through hydration, search, return and retry', async (t) => {
  const request = createServerRequest(archive, { sources })
  const wire = roundTrip(await request.island('Finder', { start: 'ocean' }))
  const calls = [],
    timers = new Set()
  const m = mount(archive.client, {
    name: wire.name,
    props: wire.inputs,
    initialResources: wire.resources,
    deferResources: true,
    sources: {
      'api.search': (args) => {
        calls.push(args.query)
        return findPresets(args)
      }
    },
    resourceClock: {
      setTimeout(fn) {
        timers.add(fn)
        return fn
      },
      clearTimeout(fn) {
        timers.delete(fn)
      }
    }
  })
  t.after(() => m.dispose())
  const titles = () => m.getSnapshot().derived.results.values[0].map((p) => p.title)
  async function drain() {
    for (const f of [...timers]) if (timers.delete(f)) f()
    await flush()
  }
  assert.deepEqual(titles(), ['Tidal glass', 'Blue hour'])
  m.activate()
  m.bind('details', false)
  await drain()
  assert.deepEqual(calls, [])
  m.bind('query', '  EMBER ')
  await drain()
  assert.deepEqual(calls, ['ember'])
  assert.deepEqual(titles(), ['Solar flare', 'Copper light'])
  m.bind('query', 'ocean')
  await drain()
  assert.deepEqual(titles(), ['Tidal glass', 'Blue hour'])
  assert.deepEqual(calls, ['ember'])
  m.retry('results')
  await drain()
  assert.deepEqual(calls, ['ember', 'ocean'])
  assert.equal(m.getSnapshot().state.details, false)
})

test('independent reads run concurrently, identical reads share a promise only within one request', async () => {
  const g = graph(`source api.echo(q:String)->String
  component Card(){ resource both=api.echo("same").latest() view{} }
  server component Page(){resource first=api.echo("same").latest()
    resource other=api.echo("other").latest() view{Card}}`)
  const calls = []
  let release
  const gate = new Promise((done) => {
    release = done
  })
  const r = createServerRequest(g, {
    sources: {
      'api.echo': async ({ q }) => {
        calls.push(q)
        await gate
        return 'one ' + q
      }
    }
  })
  const a = r.component('Page').settle(),
    b = r.island('Card'),
    c = r.island('Card')
  await flush()
  assert.deepEqual(calls, ['same', 'other'])
  const fresh = createServerRequest(g, { sources: { 'api.echo': ({ q }) => 'two ' + q } })
  assert.deepEqual((await fresh.island('Card')).resources[0].value.values, ['two same'])
  release()
  assert.equal((await a).derived.first.values[0], 'one same')
  assert.deepEqual((await b).resources, (await c).resources)
  assert.deepEqual((await b).resources[0].value.values, ['one same'])
  assert.equal(r.reads, 2)
  assert.equal(fresh.reads, 1)
})

const dependent = `source api.name()->String
source api.echo(label:String)->String
component Leaf(){
 resource first=api.name().latest()
 let label=match first{Loading=>"" Failed(msg)=>"failed" Ready(value)=>value}
 resource second=api.echo(label).latest()
 view{}}
server component Page(){view{Leaf}}`
test('dependent resources wait for the argument to settle, including through a let', async () => {
  const calls = []
  const r = createServerRequest(graph(dependent), {
    sources: {
      'api.name': () => 'ocean',
      'api.echo': ({ label }) => {
        calls.push(label)
        return label
      }
    }
  })
  const wire = await r.island('Leaf')
  assert.deepEqual(calls, ['ocean'])
  assert.equal(wire.resources.length, 2)
  assert.deepEqual(wire.resources.find((d) => d.source === 'api.echo').args, { label: 'ocean' })
})
test('a missing public provider also defers reads derived from its placeholder', async () => {
  const r = createServerRequest(graph(dependent), { sources: { 'api.echo': () => 'unused' } })
  assert.deepEqual((await r.island('Leaf')).resources, [])
  assert.equal(r.reads, 0)
})

test('client prefetch walks active keyed children and forwarded slots and stops at React controls', async () => {
  const g = graph(`source api.echo(q:String)->String
  component Card(q:String){ resource data=api.echo(q).latest() view{} }
  component Group(children:View){view{slot children}}
  react component Host(children:View)
  client component Shelf(names:List<String>){
    view{
      Group {for name in names key name {Card(name)}}
      if false {Card("hidden")}
      Host {Card("host controlled")}
    }
  }
  server component Page(){view{Shelf(["z","a"])}}`)
  const r = createServerRequest(g, { sources: { 'api.echo': ({ q }) => q } })
  const wire = await r.island('Shelf', { names: ['z', 'a'] })
  assert.deepEqual(
    wire.resources.map((x) => x.args.q),
    ['a', 'z']
  )
  assert.equal(r.reads, 2)
  await assert.rejects(r.island('Card', { q: 'a' }), /Unknown Frame client entry/)
})

test('provider exceptions and malformed results have safe fallbacks and private error details', async () => {
  const errors = []
  const r = createServerRequest(archive, {
    sources: {
      'archive.featured': () => {
        throw Error('private database detail')
      },
      'api.search': () => [{ title: 'private detail' }]
    },
    onError: (e, detail) => errors.push([e.message, detail.source])
  })
  const page = await r.component('Archive').settle()
  assert.equal(page.view[1].kind, 'ErrorText')
  assert.equal(page.view[1].args.text, 'Request failed')
  const wire = await r.island('Finder', { start: 'ocean' })
  assert.deepEqual(wire.resources[0].value, { tag: 'Failed', values: ['Request failed'] })
  assert.doesNotMatch(JSON.stringify([page.view, wire]), /private/)
  assert.deepEqual(errors[0], ['private database detail', 'archive.featured'])
  assert.equal(errors[1][1], 'api.search')
  assert.match(errors[1][0], /Expected a Preset/)
  const unavailable = createServerRequest(archive)
  assert.equal((await unavailable.component('Archive').settle()).view[1].args.text, 'Request failed')
})

test('abort ends a suspended request even when the provider ignores the signal', async () => {
  const ctrl = new AbortController(),
    errors = []
  let received
  const r = createServerRequest(archive, {
    signal: ctrl.signal,
    onError: (e) => errors.push(e),
    sources: {
      'archive.featured': (args, ctx) => {
        received = ctx.signal
        return new Promise(() => {})
      }
    }
  })
  const task = r.component('Archive').settle()
  await flush()
  assert.equal(received, ctrl.signal)
  ctrl.abort(Error('navigation cancelled'))
  await assert.rejects(task, /navigation cancelled/)
  await assert.rejects(r.island('Finder', { start: 'ocean' }), /navigation cancelled/)
  assert.deepEqual(errors, [])
})

test('boundary data is checked, local defaults stay local and unknown roots fail closed', async () => {
  const g = graph(`record Card { ink:Color }
    component Canvas(item:Card,lines:Paths=trace(4,1),children:View?){view{slot children}}
    server component Page(){view{Canvas(Card(#aabbcc))}}`)
  const r = createServerRequest(g)
  const args = { item: { ink: '#AACCEE' } }
  assert.deepEqual(roundTrip(await r.island('Canvas', args)), {
    name: 'Canvas',
    inputs: { item: { ink: '#aaccee' } },
    resources: []
  })
  await assert.rejects(
    r.island('Canvas', { ...args, lines: { kind: 'Paths', lines: [] } }),
    /Cannot transfer Paths/
  )
  await assert.rejects(r.island('Canvas', { ...args, children: () => {} }), /Cannot transfer View/)
  await assert.rejects(r.island('Canvas', { item: { ink: 'bad' } }), /Expected a Color/)
  await assert.rejects(r.island('Canvas', {}), /Missing input/)
  assert.throws(() => r.component('Canvas'), /Unknown Frame component/)
})

test('server rendering supports static pages, nested components, styled grids and independent Suspense children', async () => {
  const g = graph(`server source db.title(label:String)->String
    server component Header(label:String){resource text=db.title(label).latest()
       view{match text{Loading=>Spinner() Failed(msg)=>ErrorText(msg) Ready(name)=>Title(name)}}}
    server component Page(){view{Grid(columns:2){Header("A") Header("B")}}}`)
  const React = {
    Suspense: Symbol('suspense'),
    createElement: (type, props, ...children) => ({ type, props, children })
  }
  const Page = createServerPage(React, g, null, {
    sources: { 'db.title': ({ label }) => 'Title ' + label }
  })
  const root = Page()
  assert.equal(root.props['data-frame-server'], 'Page')
  const grid = root.children[1].children[0][0]
  assert.match(grid.props.className, /frame-grid/)
  const [left, right] = grid.children[0]
  assert.equal(left.type, React.Suspense)
  assert.notEqual(left.props.key, right.props.key)
  const pending = right.children[0]
  const ready = await pending.type(pending.props)
  assert.equal(ready.children[0][0].children[0], 'Title B')
  assert.throws(() => createServerPage(React, archive, null), /client entry/)
})

test('RSC output has one private module and a client module with a public graph only', () => {
  const files = emitRSC(program)
  assert.match(files['Frame.server.mjs'], /archive\.featured/)
  assert.match(files['Frame.client.mjs'], /^'use client'/)
  for (const ext of ['mjs', 'd.mts']) {
    const text = files['Frame.client.' + ext]
    assert.doesNotMatch(text, /archive\.featured|Opening collection|edition|Trail archive/)
    assert.match(text, /api\.search/)
  }
  const manifest = JSON.parse(files['frame-manifest.json'])
  assert.deepEqual(manifest.roots, ['Finder'])
  assert.deepEqual(manifest.server.sources, ['archive.featured'])
  assert.deepEqual(manifest.client.sources, ['api.search'])
  const plain = emitRSC(compile('server component Page(){view{Title("Hello")}}'))
  assert.equal(plain['Frame.client.mjs'], 'export {}\n')
  assert.doesNotMatch(plain['Frame.server.mjs'], /import DefaultIsland/)
})
test('single-file targets reject a server entry and omit unreachable private declarations', () => {
  for (const emit of [emitReact, emitReactClient, emitDeclarations, emitHTML, emitWasm])
    assert.throws(() => emit(program), { code: 'E1130' })
  const local = compile(sample + '\ncomponent Local(){view{Finder("ocean")}}')
  for (const emit of [emitReact, emitReactClient, emitDeclarations, emitHTML])
    assert.doesNotMatch(emit(local), /archive\.featured|Opening collection|Trail archive/)
  assert.throws(() => emitRSC(local), { code: 'E1131' })
})

test('CLI preflights the whole directory and produces syntactically valid movable modules', (t) => {
  const cli = fileURLToPath(new URL('../bin/frame.mjs', import.meta.url))
  const root = mkdtempSync(join(tmpdir(), 'frame-server-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const run = (...args) => spawnSync(process.execPath, args, { cwd: root, encoding: 'utf8' })
  writeFileSync(join(root, 'Page.frame'), sample)
  const cmd = [cli, 'build', 'Page.frame', '--target', 'rsc', '-o', 'generated']
  const first = run(...cmd)
  assert.equal(first.status, 0, first.stderr)
  assert.deepEqual(readdirSync(join(root, 'generated')).sort(), Object.keys(emitRSC(program)).sort())
  for (const file of ['Frame.server.mjs', 'Frame.client.mjs']) {
    const check = run('--check', 'generated/' + file)
    assert.equal(check.status, 0, check.stderr)
  }
  assert.match(run(...cmd).stderr, /--force/)
  const server = join(root, 'generated', 'Frame.server.mjs')
  const last = join(root, 'generated', 'frame-manifest.json')
  writeFileSync(server, 'untouched')
  unlinkSync(last)
  linkSync(join(root, 'Page.frame'), last)
  assert.match(run(...cmd, '--force').stderr, /regular output/)
  assert.equal(readFileSync(server, 'utf8'), 'untouched')
  assert.equal(readFileSync(last, 'utf8'), sample)
  unlinkSync(last)
  assert.equal(run(...cmd, '--force').status, 0)
  assert.match(readFileSync(server, 'utf8'), /archive\.featured/)
})

test('offline demo contains the rendered results and no server provider', () => {
  const text = readFileSync(new URL('../demo/Server.html', import.meta.url), 'utf8')
  const body = text.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
  assert.match(body, />Tidal glass<\/h2>/)
  assert.match(body, />Blue hour<\/h2>/)
  assert.match(body, /data-frame-root=/)
  assert.doesNotMatch(text, /archive\.featured|<script src=/)
})
