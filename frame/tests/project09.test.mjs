import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { compile, mount, FrameError } from '../src/index.mjs'
import {
  compileProject,
  createProjectCompiler,
  projectDependencies,
  projectFileIR,
  projectLocation
} from '../src/project.mjs'

const sources = Object.fromEntries(
  ['Search', 'Catalog', 'PresetCard'].map((name) => [
    name + '.frame',
    readFileSync(new URL('../examples/library/' + name + '.frame', import.meta.url), 'utf8')
  ])
)
const program = (app, lib, extra = {}) =>
  compileProject({ 'App.frame': app, 'Lib.frame': lib, ...extra }, 'App.frame')
const roundTrip = (ir) => JSON.parse(JSON.stringify(ir))
function snapshot(ir, options) {
  const machine = mount(roundTrip(ir), options)
  try {
    return machine.getSnapshot()
  } finally {
    machine.dispose()
  }
}
function checkError(code, file, at, match) {
  return (error) => {
    assert.ok(error instanceof FrameError)
    assert.equal(error.code, code, error.message)
    assert.equal(error.file, file)
    if (at != null) assert.equal(error.at, at)
    if (match) assert.match(error.message, match)
    return true
  }
}

test('single-file callers retain the same IR and diagnostics with or without Wasm', () => {
  const text = 'fn square(n:Int)->Int=n*n component App(){let result=square(3) view{}}'
  for (const wasm of [true, false]) {
    const ir = compileProject({ 'App.frame': text }, './App.frame', { wasm })
    assert.deepEqual(ir, compile(text, { wasm }))
    assert.equal(projectFileIR(ir, 'App.frame'), ir)
  }
  const bad = 'component App(){ view { Text(42) } }'
  assert.throws(() => program(bad), checkError('E0301', 'App.frame', bad.indexOf('42')))
})

test('the reachable graph is read once per canonical file and contains no source text', () => {
  const files = new Map(
    Object.entries({
      ...sources,
      'Ignored.frame': 'broken!',
      'PresetCard.frame': sources['PresetCard.frame'].replace('./Catalog', './folder/../Catalog.frame')
    })
  )
  const reads = []
  const ir = compileProject((f) => {
    reads.push(f)
    return files.get(f)
  }, 'Search')
  assert.deepEqual(reads, ['Search.frame', 'Catalog.frame', 'PresetCard.frame'])
  assert.deepEqual(ir, compileProject(files, 'Search.frame'))
  assert.equal(ir.entry, 'Search')
  assert.equal(ir.sources[0].name, 'api.search')
  const { files: order } = ir.project
  assert.deepEqual(
    order.map((x) => x.file),
    ['Catalog.frame', 'PresetCard.frame', 'Search.frame']
  )
  assert.deepEqual(order[2].imports, ['Catalog.frame', 'PresetCard.frame'])
  assert.deepEqual(order[0].exports, ['api.search', 'Preset'])
  assert.ok(!JSON.stringify(ir.project).includes('query.trim'))
  const text = order.map((x) => files.get(x.file)).join('\n')
  for (const { file, start, end } of order) {
    assert.equal(text.slice(start, end), files.get(file))
    assert.deepEqual(projectLocation(ir, end), { file, at: files.get(file).length })
  }
  const result = ir.components.at(-1).fields.find((d) => d.k === 'resource')
  assert.equal(result.debounce, 300)
  assert.equal(result.cacheFor, 300000)
  assert.equal(result.staleAfter, 30000)
  assert.equal(result.value.args[0].value.name, 'lower')
  assert.equal(result.value.args[0].value.args[0].value.name, 'trim')
})

test('headers honor comments, strings, multiline imports and names outside module syntax', () => {
  const app = `// import { broken } from "./Bad"
    import { trim, } from "std/text"
    import {
      label as title, // export in a comment
    } from "../Lib"
    component App(){ view { Text(title(" import export ")) } }`
  assert.deepEqual(projectDependencies(app, 'ui/App.frame'), ['Lib.frame'])
  const ir = compileProject(
    { 'ui/App.frame': app, 'Lib.frame': 'export fn label(s:String)->String=trim(s)' },
    'ui/App.frame'
  )
  assert.equal(snapshot(ir).view[0].args.text, 'import export')
  assert.throws(() => program('export view {}'), checkError('E0901', 'App.frame', 7))
  assert.throws(() => program('import {} from "./Lib"'), checkError('E0901', 'App.frame', 8))
})

test('imports stay within the supplied project and cycles point to the closing edge', () => {
  for (const path of [
    '../Escape',
    './../Escape',
    './lib/../../Escape',
    '/absolute',
    'pkg',
    'std/http',
    'https://example.org/Lib',
    'C:\\foo',
    './foo?bar',
    './dir//mod'
  ]) {
    const app = `import { x } from ${JSON.stringify(path)} component App(){view{}}`
    const accessed = []
    assert.throws(
      () =>
        compileProject((f) => {
          accessed.push(f)
          return app
        }, 'App.frame'),
      checkError('E0902', 'App.frame', app.indexOf('"'))
    )
    assert.deepEqual(accessed, ['App.frame'])
  }
  const app = 'import { x } from "./Lib" component App(){view{}}'
  const dep = 'import { App } from "./App.frame"'
  assert.throws(
    () => program(app, dep),
    checkError('E0903', 'Lib.frame', dep.indexOf('"'), /App\.frame → Lib\.frame → App\.frame/)
  )
  assert.throws(() => program(app), checkError('E0902', 'App.frame', app.indexOf('"'), /Lib\.frame/))
  assert.throws(() => program(app, 'export record'), checkError('E0100', 'Lib.frame'))
})

test('private names stay lexical, imports are explicit, and diagnostics link to declarations', () => {
  const lib = 'fn secret()->String="hidden" export fn label()->String=secret()'
  const app = 'import { label } from "./Lib" component App(){view{Text(secret())}}'
  assert.throws(
    () => program(app, lib),
    checkError('E0905', 'App.frame', app.indexOf('secret'), /not imported/)
  )
  const direct = app.replace('label', 'secret')
  assert.throws(
    () => program(direct, lib),
    (error) => {
      checkError('E0905', 'App.frame', direct.indexOf('secret'), /private/)(error)
      assert.equal(error.related.file, 'Lib.frame')
      assert.equal(error.related.at, 0)
      return true
    }
  )
  assert.throws(
    () => program(app.replace('label', 'absent'), lib),
    checkError('E0905', 'App.frame', null, /No export/)
  )
  assert.throws(
    () => program(app.replace('label', 'label, label'), lib),
    checkError('E0904', 'App.frame', null, /Duplicate/)
  )
  const renamed = program(app.replace('secret()', 'label()'), lib)
  const hidden = renamed.project.files[0].symbols.secret
  assert.throws(
    () => program(app.replace('secret()', hidden + '()'), lib),
    checkError('E0905', 'App.frame')
  )
  const shadow = app.replace('view{', 'state ' + hidden + '=0 view{').replace('secret()', hidden + '()')
  assert.throws(() => program(shadow, lib), checkError('E0905', 'App.frame'))
  const backdoor = 'export fn label()->String=secret()'
  assert.throws(
    () => program('fn secret()->String="entry" ' + app, backdoor),
    checkError('E0905', 'Lib.frame')
  )
  const local = 'export fn label(secret:Int)->String=secret()'
  assert.throws(
    () => program('fn secret()->String="entry" ' + app, local),
    checkError('E0202', 'Lib.frame')
  )
  assert.equal(snapshot(renamed).view[0].args.text, 'hidden')
})

test('generic parameters are lexical and record identity survives changing the entry point', () => {
  const lib = 'export record Item { n:Int } export fn id<T>(x:T)->T=x component Preview(){view{}}'
  const app =
    'import { id, Item } from "./Lib" record T { data:Item } component App(){let n=id(42) view{}}'
  const ir = program(app, lib)
  const preview = compileProject({ 'Lib.frame': lib }, 'Lib.frame')
  assert.equal(ir.records[0].name, preview.records[0].name)
  assert.equal(snapshot(ir).derived.n, 42)
  assert.equal(projectFileIR(ir, 'App.frame').functions[0].param, 'T')
})

test('exported signatures, including nested data and model fields, cannot expose private types', () => {
  for (const decl of [
    'record Box { value:List<Secret> }',
    'fn Box(use:(Secret)->String)->String="ok"',
    'type Box = Value(Secret)',
    'model Box(){state x=Secret(1)}',
    'component Box(s:Secret){view{}}',
    'source Box()->Secret'
  ]) {
    const lib = 'record Secret { n:Int } export ' + decl
    assert.throws(
      () => program('import {Box} from "./Lib" component App(){view{}}', lib),
      checkError('E0906', 'Lib.frame', null, /private type Secret/)
    )
  }
})

test('aliases preserve nominal identity, private helpers and lexical bindings across modules', () => {
  const lib = `export record RowData {value:String}
    fn caption(x:RowData)->String="from A {x.value}"
    export fn label(x:RowData)->String=x.caption()`
  const other = { 'Other.frame': lib.replace('from A', 'from B') }
  const app = `import {RowData as A, label as left} from "./Lib"
    import {RowData as B, label as right} from "./Other"
    component App(){
      state x=A("one")
      let a=x.left().trim()
      let b=B("two").right()
      let labels=map([x], left)
      let keep=map(labels, caption=>caption)
      view{ Text(a) Text(b) }
    }`
  const ir = program(app, lib, other)
  assert.notEqual(ir.records[0].name, ir.records[1].name)
  assert.deepEqual(snapshot(ir).derived, {
    a: 'from A one',
    b: 'from B two',
    labels: ['from A one'],
    keep: ['from A one']
  })
  assert.throws(
    () => program(app.replace('x.left()', 'x.right()'), lib, other),
    checkError('E0301', 'App.frame', null, /Other\.frame::RowData.*Lib\.frame::RowData/)
  )
})

test('linked constructor tags remain compatible with host data and exhaustive matches', () => {
  const lib = 'export type Choice<T> = Some(T) | Nothing'
  const app = `import { Choice } from "./Lib"
    component App(input:Choice<Int>){
      let made:Choice<Int> = Some(7)
      let n=match input { Some(value)=>value Nothing=>0 }
      view{match made{Some(value)=>Text("{value}") Nothing=>Text("empty")}}
    }`
  const state = snapshot(program(app, lib), { props: { input: { tag: 'Some', values: [42] } } })
  assert.deepEqual(state.derived.made, { tag: 'Some', values: [7] })
  assert.equal(state.derived.n, 42)
  assert.equal(state.view[0].args.text, '7')
  assert.throws(
    () => program(app.replace(' Nothing=>0', ''), lib),
    checkError('E0604', 'App.frame', null, /Nothing/)
  )
})

test('matching source contracts share a host key and divergent declarations are rejected', () => {
  const app = `import {api.search as lookup} from "./Lib"
    import {api.search as find} from "./Other"
    component App(){resource x=lookup("a") resource y=find("b") view{}}`
  const lib = 'export source api.search(q:String)->Int'
  const ir = program(app, lib, { 'Other.frame': lib })
  assert.equal(ir.sources.length, 1)
  assert.deepEqual(
    ir.components[0].fields.map((f) => f.value.name),
    ['api.search', 'api.search']
  )
  assert.throws(
    () => program(app, lib, { 'Other.frame': lib.replace('Int', 'String') }),
    checkError('E0907', 'Other.frame', 7, /api\.search/)
  )
  assert.throws(
    () => program(app.replace('lookup("a")', 'api.search("a")'), lib, { 'Other.frame': lib }),
    checkError('E0905', 'App.frame')
  )
})

test('text and collection modules use the same builtin operations as unqualified code', () => {
  const app = `import { trim, lower as fold } from "std/text"
    import { map as select, count as size } from "std/collections"
    component App(){
      let words=[" AQUA "," INDIGO "].select(s=>s.trim().fold())
      let n=words.size()
      view{Text("{n}")}
    }`
  assert.deepEqual(snapshot(program(app)).derived, { words: ['aqua', 'indigo'], n: 2 })
  assert.throws(() => program(app.replace('lower', 'count')), checkError('E0905', 'App.frame'))
})

test('owned models, named styles and themes resolve in their defining module', async () => {
  const lib = `export theme Hazel { colors.accent = #445566 }
    export style badge:Text { color:colors.accent weight:bold }
    export model Counter(initial:Int){state value=initial action inc(){edit{value+=1}}}`
  const ir = program(
    `import { Counter, badge, Hazel } from "./Lib"
    component App(){
      own c=Counter(1)
      view{Column(theme:Hazel){Text("{c.value}",style:badge) Button("+",onPress:c.inc)}}
    }`,
    lib
  )
  assert.match(ir.design.css, /#445566/)
  const m = mount(roundTrip(ir))
  try {
    const children = () => m.getSnapshot().view[0].children
    assert.equal(children()[0].args.text, '1')
    await m.dispatch(children()[1].args.onPress)
    assert.equal(children()[0].args.text, '2')
  } finally {
    m.dispose()
  }
})

test('local editor signatures retain inferred record members without leaking private helpers', () => {
  const ir = compileProject(sources, 'Search.frame')
  const search = projectFileIR(ir, 'Search.frame')
  assert.equal(search.components.at(-1).at, sources['Search.frame'].indexOf('component'))
  assert.equal(search.components[0].name, 'PresetCard')
  assert.equal(search.components[0].at, -1)
  assert.deepEqual(search.functions, [])
  assert.equal(search.records[0].hidden, true)
  assert.equal(search.records[0].displayName, 'Preset')
  assert.equal(search.displayType(search.sources[0].result), 'List<Catalog.frame::Preset>')
  assert.equal(search.sources[0].result, 'List<' + search.records[0].name + '>')
  const card = projectFileIR(ir, 'PresetCard.frame')
  assert.equal(card.records[0].name, 'Preset')
  assert.equal(card.functions[0].params[0].type, 'Preset')
  const probe = sources['PresetCard.frame'].replace('item.title', 'item.__frameProbe()')
  const context = card.probe(probe, probe.indexOf('__frameProbe'))
  assert.equal(context.receiverType, 'Preset')
  assert.equal(context.locals[0].type, 'Preset')
  assert.equal(context.functions[0].name, 'caption')
  assert.equal(projectFileIR(null, 'App.frame'), null)
  assert.equal(projectFileIR(ir, 'Missing.frame'), null)
  assert.equal(projectFileIR(roundTrip(ir), 'PresetCard.frame').functions[0].name, 'caption')
})

test('incremental compiles reuse unchanged parses, report changed interfaces and retain the last good build', () => {
  const compile = createProjectCompiler()
  const ir = compile(sources, 'Search.frame')
  assert.equal(compile.stats.parsed.length, 3)
  const edited = {
    ...sources,
    'PresetCard.frame': '// unrelated 🐬\n' + sources['PresetCard.frame'].replace('trails"', 'paths"')
  }
  const changed = compile(edited, 'Search.frame')
  assert.deepEqual(compile.stats, {
    parsed: ['PresetCard.frame'],
    reused: ['Search.frame', 'Catalog.frame'],
    interfacesChanged: []
  })
  assert.equal(ir.functions[0].name, changed.functions[0].name)
  assert.notEqual(ir.functions[0].at, changed.functions[0].at)
  const bad = { ...edited, 'Catalog.frame': sources['Catalog.frame'].replace('trails', 'curves') }
  assert.throws(
    () => compile(bad, 'Search.frame'),
    (error) => {
      checkError(
        'E0204',
        'PresetCard.frame',
        edited['PresetCard.frame'].indexOf('p.trails'),
        /Catalog\.frame::Preset/
      )(error)
      assert.equal(error.related.file, 'Catalog.frame')
      assert.equal(error.related.at, sources['Catalog.frame'].indexOf('record'))
      return true
    }
  )
  assert.deepEqual(compile(edited, 'Search.frame'), changed)
  assert.deepEqual(compile.stats.parsed, [])
  const fixed = {
    ...bad,
    'PresetCard.frame': edited['PresetCard.frame'].replaceAll('.trails', '.curves')
  }
  const repaired = compile(fixed, 'Search.frame')
  assert.deepEqual(compile.stats.interfacesChanged, ['Catalog.frame'])
  const contract = (ir) => ir.components.at(-1).fields.find((d) => d.k === 'resource').contract
  assert.equal(contract(ir), contract(changed))
  assert.notEqual(contract(ir), contract(repaired))
})
