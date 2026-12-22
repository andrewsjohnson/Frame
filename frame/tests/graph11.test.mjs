import test from 'node:test'
import assert from 'node:assert/strict'
import { compile } from '../src/check.mjs'
import { compileProject } from '../src/project.mjs'
import { checkPlacement, splitProgram } from '../src/graph.mjs'
import { mount } from '../src/machine.mjs'
import { styleAttributes } from '../src/design.mjs'

const names = (defs) => defs.map((d) => d.name)
const body = (program) => JSON.stringify(program)
function forbidden(source, code, use, path) {
  assert.throws(
    () => compile(source),
    (e) => {
      assert.equal(e.code, code, source)
      assert.equal(e.at, source.lastIndexOf(use), source)
      if (path) assert.ok(e.hint.includes(path), e.hint)
      return true
    }
  )
}

test('a client cannot reach a server component through a slot or a conditional branch', () => {
  forbidden(
    `server component Secret(){view{Text("edge")}}
    component Panel(children:View){view{slot children}}
    client component Local(){view{Panel{if false {Secret}}}}
    server component Page(){view{Text("no local")}}`,
    'E1120',
    'Secret'
  )
  forbidden(
    `server component Detail(){view{}}
    component Ordinary(){view{for x in [1] key x {Detail}}}`,
    'E1120',
    'Detail'
  )
})

test('client restrictions cover indirect chains, function values, captures, defaults, styles and edits', () => {
  const fn = 'server fn hidden(x:Int)->Int=x+7\n'
  for (const code of [
    'fn step(n:Int)->Int=n.hidden() component Local(){let x=step(1) view{}}',
    'component Local(){let items=[1,2].map(hidden) view{}}',
    'component Local(){let items=[1,2].map(x=>hidden(x)) view{}}',
    'component Local(n:Int=hidden(0)){view{}}',
    'react component Host(n:Int=hidden(0)) component Local(){view{Host}}',
    'model Score(n:Int=hidden(0)){state points=n} component Local(){own trial=Score() view{}}',
    'component Local(){state n=0 action add(){edit{n=hidden(n)}} view{}}',
    'component Local(){view{Grid(columns:hidden(1)){Text("X")}}}'
  ])
    forbidden(fn + code, 'E1121', 'hidden', code.startsWith('fn ') ? 'Local → step → hidden' : undefined)
})

test('requests use their resolved source identity, local shadowing still resolves lexical callees', () => {
  forbidden(
    `server source admin.profile()->String
    component Read(){resource profile=admin.profile().latest() view{}}`,
    'E1122',
    'admin.profile'
  )
  const ir = compile(`server fn privateTitle(x:String)->String="private-only"
    fn apply(privateTitle:(String)->String)->String=privateTitle("OK")
    component App(){view{Text(apply(x=>x))}}`)
  assert.deepEqual(names(splitProgram(ir).client.functions), ['apply'])
})

test('a module diagnostic retains the spelling location of the forbidden aliased call', () => {
  const source = 'import {lookup as get} from "./Storage" client component App(){view{Text(get())}}'
  assert.throws(
    () =>
      compileProject(
        {
          'Storage.frame': 'export server fn lookup()->String="only here"',
          'App.frame': source
        },
        'App.frame'
      ),
    (e) => {
      assert.equal(e.code, 'E1121')
      assert.equal(e.file, 'App.frame')
      assert.equal(e.at, source.indexOf('get()'))
      assert.equal(e.related.file, 'Storage.frame')
      assert.match(e.message, /lookup/)
      assert.doesNotMatch(e.message, /__Fm_/)
      return true
    }
  )
  const read =
    'import {db.lookup as fetch} from "./Storage" component App(){resource r=fetch().latest() view{}}'
  assert.throws(
    () =>
      compileProject(
        {
          'Storage.frame': 'export server source db.lookup()->String',
          'App.frame': read
        },
        'App.frame'
      ),
    { file: 'App.frame', code: 'E1122', at: read.indexOf('fetch()') }
  )
})

test('split follows the checked graph through slots, nested roots, match arms and lowered helpers', () => {
  const ir = compile(`type Choice = One | Two
    server source secure.search()->String
    source api.read(n:Int)->String
    server fn privateLabel()->String="server-only-data"
    fn parameter()->Int=19
    fn common(x:String)->String=x.trim()
    fn formatOnServer()->String=privateLabel().common()
    fn dead()->String="dead-code"
    react component Link(label:String)
    component Wrap(children:View){view{slot children}}
    component Tile(label:String){view{Link(label)}}
    client component Shelf(name:String="client-default"){
      resource r=api.read(parameter()).latest()
      view{Wrap{Tile(name.common())}}
    }
    component Other(){view{Text("client-only-screen")}}
    server component Container(){view{Shelf(formatOnServer())}}
    server component Page(which:Choice=One){
      resource title=secure.search().latest()
      view{Column{Container match which {One=>Shelf Two=>Other}}}
    }`)
  const original = body(ir)
  const { server, client, roots } = splitProgram(ir)
  assert.deepEqual(roots, ['Shelf', 'Other'])
  assert.equal(client.entry, 'Shelf')
  assert.equal(server.entry, 'Page')
  assert.deepEqual(names(client.components), ['Link', 'Wrap', 'Tile', 'Shelf', 'Other'])
  assert.deepEqual(names(client.sources), ['api.read'])
  assert.deepEqual(names(client.functions), ['parameter', 'common'])
  assert.deepEqual(names(server.components), ['Container', 'Page'])
  assert.deepEqual(names(server.sources), ['secure.search'])
  assert.deepEqual(names(server.functions), ['privateLabel', 'common', 'formatOnServer'])
  assert.doesNotMatch(
    body(client),
    /privateLabel|server-only-data|formatOnServer|secure\.search|dead-code/
  )
  assert.doesNotMatch(body(server), /api\.read|client-default|client-only-screen|dead-code/)
  assert.ok(!server.wasm && !client.wasm)
  assert.equal(original, body(ir))
  client.functions.find((f) => f.name === 'common').name = 'changed'
  assert.ok(names(server.functions).includes('common'))
  assert.equal(original, body(ir))
})

test('serialized linked trees retain the original component identifier but omit module inventories', () => {
  const files = {
    'Confidential.frame': `export server fn privateTitle()->String="hidden implementation"`,
    'Controls.frame': `export client component Picker(label:String){view{Text(label)}}`,
    'App.frame': `import { privateTitle as title } from "./Confidential"
      import { Picker as Control } from "./Controls"
      server component Page(){view{Control(title())}}`
  }
  const ir = JSON.parse(body(compileProject(files, 'App.frame')))
  const key = ir.project.files.find((f) => f.file === 'App.frame').symbols.Control
  const { client, server, roots } = splitProgram(ir)
  assert.deepEqual(roots, [key])
  assert.equal(client.entry, key)
  assert.deepEqual(names(client.components), [key])
  assert.equal(server.components[0].views[0].name, key)
  assert.doesNotMatch(body(client), /Confidential|hidden implementation|privateTitle/)
  assert.ok(!client.project && !server.project)
})

test('empty graphs, client-only programs and stray server declarations are isolated', () => {
  const ir = compile(`server source admin.read()->String
    server fn secretNumber(x:Int)->Int=x*42
    record Private{data:Int}
    model Unused(){state secretText="private value"}
    server component Page(){resource data=admin.read().latest() view{Text("server-only")}}
    component App(){view{Text("client-only")}}`)
  const { server, client, roots } = splitProgram(ir)
  assert.deepEqual(roots, ['App'])
  assert.equal(server.entry, null)
  assert.deepEqual(server.components, [])
  assert.doesNotMatch(body(client), /admin|secretNumber|Private|Unused|private value|server-only/)
  assert.ok(!client.wasm)
  const noUI = splitProgram(compile('server component Static(){view{Text("server-only")}}'))
  assert.equal(noUI.client.entry, null)
  assert.deepEqual(noUI.client.components, [])
  assert.deepEqual(noUI.roots, [])
  assert.doesNotMatch(body(noUI.client), /server-only/)
  const original = compile('component App(){view{}}')
  assert.doesNotThrow(() => checkPlacement(original))
  assert.equal(splitProgram(original).client.entry, 'App')
})

test('component and request data keep recursive type dependencies, excluding unrelated records', () => {
  const ir = compile(`record Item{label:String}
    record Extra{secret:String}
    type Maybe<T> = Missing | Present(T)
    type PageData = Empty | PageOf(Maybe<List<Item>>)
    record Reply{page:PageData}
    server source admin.title()->Extra
    source catalog.get()->Reply
    client component Shelf(start:Maybe<List<Item>>){
      resource response=catalog.get().latest()
      view{}
    }
    server component Page(){
      resource title=admin.title().latest()
      view{Shelf(Present([Item("First")]))}
    }`)
  const { server, client } = splitProgram(ir)
  assert.deepEqual(names(server.records), ['Item', 'Extra'])
  assert.deepEqual(names(client.records), ['Item', 'Reply'])
  assert.deepEqual(names(client.unions), ['Maybe', 'PageData'])
  assert.deepEqual(names(server.unions), ['Maybe'])
  const parent = mount(server, { deferResources: true })
  const props = parent.getSnapshot().view[0].args
  const child = mount(client, { props, deferResources: true })
  assert.deepEqual(child.getSnapshot().props.start, { tag: 'Present', values: [[{ label: 'First' }]] })
  parent.dispose()
  child.dispose()
})

test('expanded models keep their initializer dependencies without retaining model definitions', () => {
  const ir = compile(`fn seed()->Int=9
    model Counter(n:Int=seed()){state value=n}
    component App(){own score=Counter() view{Text("{score.value}")}}
    server component Page(){view{App}}`)
  const { client } = splitProgram(ir)
  assert.deepEqual(client.models, [])
  assert.deepEqual(names(client.functions), ['seed'])
  const app = mount(client)
  assert.equal(app.getSnapshot().view[0].args.text, '9')
  app.dispose()
})

test('styles remap atom indices and preserve dynamic compound tokens, defaults and media rules', () => {
  const ir = compile(`theme Base {
      colors { title = #321abc shell = #765aa8 }
      dark { colors.title = #abff0d colors.shell = #654bee }
    }
    theme ServerSkin { colors {shell = #123aaa} }
    style serverLook: Text { color:colors.shell padding:11px }
    style tile: Grid { columns:3 when container.width < 440px {columns:1} }
    client component Panel(width:Length=2px) {
      view{Grid(style:tile, border:stroke(width,colors.title)){Text("Hi",color:colors.title)}}
    }
    server component Page(){
      view{Text("Server",style:serverLook,theme:ServerSkin) Panel}
    }`)
  const original = body(ir)
  const { client, server } = splitProgram(ir)
  assert.equal(body(ir), original)
  assert.doesNotMatch(body(client), /ServerSkin|serverLook|colors.shell|765aa8|654bee|123aaa|11px/)
  assert.doesNotMatch(body(server), /colors.title|321abc|abff0d|@container/)
  assert.match(client.design.css, /@container \(width < 440px\)/)
  assert.match(client.design.css, /#321abc/)
  assert.match(client.design.css, /#abff0d/)
  assert.match(server.design.css, /#123aaa/)
  assert.notEqual(client.design.scope, server.design.scope)
  const app = mount(client)
  const grid = app.getSnapshot().view[0]
  const attrs = styleAttributes(client.design, grid.appearance)
  assert.deepEqual(Object.values(attrs.style), ['2px solid var(--frame-colors-title)'])
  for (const name of attrs.className.split(' ')) assert.ok(client.design.css.includes('.' + name))
  app.dispose()
  const route = mount(server)
  assert.equal(route.getSnapshot().view[0].appearance.items.length, 5)
  route.dispose()
})

test('a server-only base theme does not reveal its linked name when the client has unrelated colors', () => {
  const ir = compileProject(
    {
      'Internal.frame':
        'theme Hidden {colors {ink=#badbad}} export server component Header(){view{Text("Welcome",color:colors.ink)}}',
      'App.frame':
        'import {Header} from "./Internal" client component Counter(){view{Text("One",color:#222333)}} server component Main(){view{Header Counter}}'
    },
    'App.frame'
  )
  const { client, server } = splitProgram(ir)
  assert.doesNotMatch(body(client), /Hidden|Internal|badbad/)
  assert.match(client.design.css, /#222333/)
  assert.match(server.design.css, /#badbad/)
})
