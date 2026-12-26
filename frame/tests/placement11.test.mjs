import test from 'node:test'
import assert from 'node:assert/strict'
import { parse, FrameError } from '../src/parser.mjs'
import { compile, serverWidgets } from '../src/check.mjs'
import {
  compileProject,
  createProjectCompiler,
  projectFileIR,
  projectLocation
} from '../src/project.mjs'

const check = (text) => compile(text, { wasm: false })
const reject = (text, code, point) =>
  assert.throws(
    () => check(text),
    (e) =>
      e instanceof FrameError &&
      e.code === code &&
      (point === undefined || e.at === text.indexOf(point)),
    text
  )
const page = (content, defs = '', fields = '') =>
  defs + '\nserver component Page(){' + fields + ' view{' + content + '}}'

test('placement keywords are contextual and do not change older programs', () => {
  const legacy =
    'fn client(server:String)->String=server component Page(client:String="x"){let server=client view{Text(server)}}'
  const ir = check(legacy)
  assert.equal(ir.version, 4)
  for (const d of [...ir.components, ...ir.functions]) assert.equal(Object.hasOwn(d, 'placement'), false)
  const text =
    'server source db.get() -> String server fn title(s:String)->String=s.trim() client component Cards(){view{}} server component Page(){view{Cards}}'
  for (const program of [parse(text), JSON.parse(JSON.stringify(check(text)))]) {
    assert.deepEqual(
      program.components.map((x) => x.placement),
      ['client', 'server']
    )
    assert.equal(program.sources[0].placement, 'server')
    assert.equal(program.functions[0].placement, 'server')
    assert.equal(program.components[1].at, text.indexOf('server component'))
    assert.equal(program.entry, 'Page')
  }
  assert.equal(check(text).version, 8)
  assert.equal(check('client component App(){view{}}').version, 8)
  assert.equal(check('server fn value()->Int=3 component App(){view{}}').version, 8)
  assert.equal(check('server source db.fetch()->Int component App(){view{}}').version, 8)
})

test('malformed placement annotations point to their modifier', () => {
  for (const def of [
    'server model Counter(){}',
    'client fn val()->Int=1',
    'client source db.get()->Int',
    'server react component Host()',
    'client server component App(){view{}}',
    'server client component App(){view{}}',
    'server'
  ])
    reject(def, 'E1101', def)
})

test('server views support resources, matches, nested calls and keyed client components', () => {
  const source = `
  record Preset { id:Int, name:String }
  server source db.list(query:String)->List<Preset>
  server fn caption(p:Preset)->String=p.name.trim()
  server component Header(label:String){view{Title(label)}}
  client component Pick(id:Int,name:String){
    state picked=false
    action toggle(){edit{picked=!picked}}
    view{Button(name,onPress:toggle)}
  }
  server component Page(query:String=""){
    let key=query.trim()
    resource results=db.list(key)
    view{
      Column(gap:12px) {
        Header("Presets")
        match results {
          Loading=>Spinner("Loading")
          Failed(message)=>ErrorText(message)
          Ready(items)=>{
            if count(items)==0 {Text("Empty")}
            Grid { for p in items key p.id {Row {Pick(p.id,p.caption()) key p.id}} }
          }
        }
      }
    }
  }`
  const ir = check(source)
  const app = ir.components.at(-1)
  const ready = app.views[0].children[1].arms[2].body
  const pick = ready[1].children[0].children[0].children[0]
  assert.deepEqual(
    pick.args.map((a) => [a.name, a.value.type]),
    [
      ['id', 'Int'],
      ['name', 'String']
    ]
  )
  assert.equal(pick.component, true)
  assert.equal(pick.key.type, 'Int')
  assert.equal(pick.args[1].value.target, 'fn')
  assert.equal(pick.args[1].value.name, 'caption')
  assert.equal(app.fields[1].type, 'Resource<List<Preset>>')
  assert.equal(app.actions.length, 0)
  assert.equal(ir.version, 8)
  assert.deepEqual([...serverWidgets].sort(), [
    'Column',
    'ErrorText',
    'Grid',
    'Image',
    'Link',
    'Row',
    'Spinner',
    'Table',
    'TableRow',
    'Text',
    'Time',
    'Title'
  ])
})

test('only stateless declarations can live in a server component', () => {
  for (const field of ['state x=1', 'action next(){}', 'single action next(){}', 'own c=Counter()']) {
    reject(page('', 'model Counter(){state n=0}', field), 'E1102', field)
  }
  reject(
    page('', 'model Counter(){state n=0}', 'action early(){} state later=0'),
    'E1102',
    'action early'
  )
  assert.doesNotThrow(() => check(page('Text("{n}")', '', 'let n=1')))
})

test('server inputs are checked data, including nested records, generic variants and lists', () => {
  for (const type of [
    'View',
    'View?',
    'Paths',
    'Binding<Int>',
    'Action',
    'Action<String>',
    'Style<Text>',
    '(Int) -> Bool'
  ]) {
    const text = 'server component Page(input:' + type + '){view{}}'
    reject(text, 'E1103', 'input')
  }
  const defs = `
    type Option<T> = None | Some(T)
    record Tile { id:Int, title:String, available:Bool, ink:Color, width:Length }
    record Album { tiles:List<Option<Tile>> }
    client component Gallery(data:Option<List<Album>>){view{}}`
  const text = defs + ' server component Page(input:Option<List<Album>>){view{Gallery(input)}}'
  const arg = check(text).components.at(-1).views[0].args[0]
  assert.equal(arg.value.type, 'Option<List<Album>>')
  for (const replacement of ['List<Paths>', 'Option<Paths>', 'List<Option<Paths>>'])
    reject(text.replace('tiles:List<Option<Tile>>', 'tiles:' + replacement), 'E0305')
})

test('client controls belong behind a Frame client component, including inside control flow', () => {
  for (const widget of ['Plot', 'Button', 'TextField', 'Toggle', 'Slider', 'Palette'])
    reject(page('if false {Row{' + widget + '}}'), 'E1104', widget)
  const decl = 'react component Badge(label:String)'
  reject(page('Column{Badge("Hi")}', decl), 'E1105', 'Badge("Hi")')
  const wrapped = decl + ' client component Status(label:String){view{Badge(label)}}'
  assert.doesNotThrow(() => check(page('Status("Hi")', wrapped)))
  assert.doesNotThrow(() =>
    check(page('Status("Hi")', wrapped.replace('client component', 'component')))
  )
})

test('a server cannot send callbacks, bindings, generated geometry or slot content to client components', () => {
  const request = 'source api.title()->String',
    field = 'resource title=api.title()'
  for (const prefix of ['', 'client ']) {
    for (const [type, expr] of [
      ['Action', 'title.retry'],
      ['Action<String>', 'x=>x'],
      ['Binding<Int>', 'bind count'],
      ['Paths', 'trace(3,2)']
    ]) {
      const def = request + ' ' + prefix + 'component Control(input:' + type + '){view{}}'
      reject(page('Control(' + expr + ')', def, field), 'E1106', expr)
    }
    const def = prefix + 'component Panel(children:View?,tools:View?){view{slot tools slot children}}'
    assert.doesNotThrow(() => check(page('Panel', def)))
    for (const body of ['{}', '{Text("Contents")}', '{slot tools{Text("Action")}}'])
      reject(page('Panel' + body, def), 'E1106', 'Panel' + body)
  }
})

test('omitted client inputs are initialized locally and ordinary client composition stays unrestricted', () => {
  const definitions = `
    component Box(children:View,onPress:Action){view{slot children Button("Go",onPress:onPress)}}
    client component Chart(paths:Paths=trace(3,1), children:View?){
      state clicks=0
      action countUp(){edit{clicks=clicks+1}}
      view{Box(countUp){Plot(paths,ink:#ff0022) slot children}}
    }`
  const ir = check(page('Chart()', definitions))
  assert.equal(ir.components[1].params[0].init.target, 'builtin')
  assert.deepEqual(ir.components[2].views[0].args, [])
  assert.deepEqual(ir.components[2].views[0].slots, [])
  reject(page('Chart(paths:trace(4,2))', definitions), 'E1106', 'trace(4,2)')
})

test('module aliases preserve placement, linked offsets and exported interfaces', () => {
  const files = {
    'Library.frame': `export server fn caption(s:String)->String=s.trim()
      export server source db.name()->String
      export server component TitleBar(){view{Title("Presets")}}
      export client component Controls(value:String){view{Text(value)}}`,
    'Page.frame': `import {caption as format, db.name as read, TitleBar as Header, Controls as Form} from "./Library"
      server component Page(){
        resource text=read()
        view{Header match text{Loading=>Spinner() Failed(msg)=>ErrorText(msg) Ready(s)=>Form(s.format())}}
      }`
  }
  const build = createProjectCompiler(),
    ir = build(files, 'Page.frame')
  const local = projectFileIR(ir, 'Page.frame')
  assert.equal(local.sources[0].name, 'read')
  assert.equal(local.sources[0].placement, 'server')
  assert.equal(local.functions[0].placement, 'server')
  assert.equal(local.components.find((c) => c.name === 'Header').placement, 'server')
  assert.equal(local.components.find((c) => c.name === 'Form').placement, 'client')
  assert.deepEqual(projectLocation(ir, ir.components[0].at), {
    file: 'Library.frame',
    at: files['Library.frame'].indexOf('server component')
  })
  for (const before of ['server fn', 'server source', 'client component', 'server component']) {
    const next = {
      'Library.frame': files['Library.frame'].replace(before, before.split(' ')[1]),
      'Page.frame': files['Page.frame']
    }
    build(next, 'Page.frame')
    assert.deepEqual(build.stats.interfacesChanged, ['Library.frame'])
    assert.deepEqual(build.stats.reused, ['Page.frame'])
    build(files, 'Page.frame')
  }
})

test('module diagnostics report the caller and point to the imported declaration', () => {
  const files = {
    'Chart.frame': 'export client component Graph(data:Paths){view{}}',
    'Page.frame': 'import {Graph as Draw} from "./Chart" server component Page(){view{Draw(trace(1,2))}}'
  }
  assert.throws(
    () => compileProject(files, 'Page.frame'),
    (e) => {
      assert.equal(e.code, 'E1106')
      assert.equal(e.file, 'Page.frame')
      assert.equal(e.at, files['Page.frame'].indexOf('trace('))
      assert.equal(e.related.file, 'Chart.frame')
      assert.equal(e.related.at, files['Chart.frame'].indexOf('client component'))
      assert.ok(!e.message.includes('__Fm_'))
      return true
    }
  )
})

test('a host source cannot acquire shared visibility by redeclaration', () => {
  const files = {
    'A.frame': 'export server source db.read()->String',
    'B.frame': 'export source db.read()->String',
    'Page.frame':
      'import {db.read as a} from "./A" import {db.read as b} from "./B" server component Page(){view{}}'
  }
  assert.throws(
    () => compileProject(files, 'Page.frame'),
    (e) => e.code === 'E0907' && e.file === 'B.frame' && e.related.file === 'A.frame'
  )
  files['B.frame'] = files['A.frame']
  const ir = compileProject(files, 'Page.frame')
  assert.equal(ir.sources.length, 1)
  assert.equal(ir.sources[0].placement, 'server')
})

test('unshared resource contracts include nested result schemas for hydration', () => {
  const source =
    'record Item {id:Int} source api.rows()->List<Item> component Page(){resource rows=api.rows() view{}}'
  const shape = (text) => check(text).components[0].fields[0].contract
  assert.ok(shape(source).includes('Item'))
  assert.equal(shape(source), shape(source.replace('api.rows() view', 'api.rows().cacheFor(1min) view')))
  assert.notEqual(shape(source), shape(source.replace('id:Int', 'id:String')))
  assert.equal(check(source).version, 4)
})
