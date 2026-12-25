import test from 'node:test'
import assert from 'node:assert/strict'
import { complete, compile, diagnostics, compileProject, projectFileIR } from '../src/index.mjs'
import { serverWidgets } from '../src/check.mjs'

function at(marked, ir) {
  const pos = marked.indexOf('^')
  assert.ok(pos >= 0)
  const source = marked.replace('^', '')
  const result = complete(source, pos, { explicit: true, ir })
  const item = (name) => result.items.find((x) => x.name === name)
  return {
    ...result,
    item,
    names: result.items.map((x) => x.name),
    apply: (name) => source.slice(0, result.from) + item(name).text + source.slice(result.to)
  }
}

test('placement declaration snippets compile and preserve existing declarations', () => {
  assert.deepEqual(at('export server ^').names, ['action', 'component', 'fn', 'source'])
  assert.deepEqual(at('export client ^').names, ['component'])
  for (const [code, name] of [
    ['ser^', 'server'],
    ['cli^', 'client'],
    ['server co^', 'component'],
    ['client co^', 'component']
  ]) {
    const c = at(code),
      def = c.item(name)
    const app = compile(c.apply(name))
    assert.equal(app.entry, def.text.slice(...def.select))
    assert.equal(app.components[0].placement, code.startsWith('s') ? 'server' : 'client')
  }
  for (const name of ['fn', 'source']) {
    const content = at('export server ^').apply(name)
    const ir = compileProject(
      { 'Page.frame': content + '\nserver component Page(){view{}}' },
      'Page.frame'
    )
    assert.equal(ir[name === 'fn' ? 'functions' : 'sources'][0].placement, 'server')
  }
  for (const code of [
    'cli^ent component App(){view{}}',
    'server co^mponent Page(){view{}}',
    'ser^ver fn read()->Int=3',
    'server sou^rce api.read()->Int'
  ]) {
    const c = at(code)
    assert.equal(c.apply(c.names[0]), code.replace('^', ''))
  }
})

test('server parameter and body completions omit slots, actions, state and bindings', () => {
  for (const code of ['server component Page(tag:^', 'server source api.get(tag:^']) {
    const c = at('record Item{id:Int}\n' + code)
    assert.deepEqual(c.names, [
      'Bool',
      'Color',
      'Date',
      'DateTime',
      'Duration',
      'Float',
      'Instant',
      'Int',
      'Item',
      'Length',
      'List',
      'String',
      'TimeOfDay'
    ])
  }
  const body = at('server source db.get(q:String)->String\nserver component Page(q:String){^ view{}}')
  assert.deepEqual(body.names, ['let', 'resource', 'view'])
  assert.equal(body.item('resource').text, 'resource results = db.get(q)')
  compile(body.apply('resource'))
  const client = at('client component Editor(text:^')
  for (const name of ['Binding', 'View', 'View?', 'Action', 'Action<T>', 'Paths'])
    assert.ok(client.item(name))
})

const controls =
  [
    'server component Header(){view{Title("App")}}',
    'client component Card(title:String, paths:Paths=trace(2,3), children:View?){view{Text(title) slot children}}',
    'component Ordinary(){view{}}',
    'react component Host()',
    'component Draw(paths:Paths){view{}}',
    'component Slot(children:View){view{slot children}}',
    'component Edit(value:Binding<String>){view{}}',
    'component Click(onPress:Action){view{}}',
    'component Select(onChange:Action<String>){view{}}'
  ].join('\n') + '\n'

test('server views offer only static widgets and callable children with data signatures', () => {
  const source = controls + 'server component Page(label:String){view{'
  const c = at(source + '^}}')
  assert.deepEqual(
    c.items.filter((d) => d.kind === 'view').map((d) => d.name),
    [...serverWidgets].sort()
  )
  assert.deepEqual(
    c.items.filter((d) => d.kind === 'component').map((d) => d.name),
    ['Card', 'Header', 'Ordinary']
  )
  assert.equal(c.item('Card').detail, 'Client · Card(title: String)')
  assert.equal(c.item('Header').detail, 'Server · Header()')
  compile(c.apply('Header'))
  const call = at(source + 'Card(^)}}')
  assert.equal(call.signature, 'Card(title: String)')
  assert.deepEqual(
    call.items.filter((d) => d.kind === 'argument').map((d) => d.name),
    ['title']
  )
  compile(call.apply('label'))
  assert.deepEqual(at(source + 'Card(label){slot ^').names, [])
  assert.deepEqual(at(source + 'Car^').names, ['Card'])
  for (const modifier of ['', 'client ']) {
    const client = at(controls + modifier + 'component Page(){view{^}}')
    assert.equal(client.item('Header'), undefined)
    for (const name of ['Button', 'Toggle', 'Host', 'Slot', 'Edit', 'Click', 'Select', 'Draw', 'Card'])
      assert.ok(client.item(name))
  }
})

test('private sources, provider policies and retry members respect placement', () => {
  const sources = 'server source api.secret()->String source api.shared()->String\n'
  const server = sources + 'server component Page(){resource data=api.'
  const client = sources + 'client component Page(){resource data=api.'
  assert.deepEqual(at(server + '^').names, ['secret', 'shared'])
  assert.deepEqual(at(client + '^').names, ['shared'])
  assert.deepEqual(at(server + 'secret().^').names, [])
  assert.ok(at(client + 'shared().^').item('refreshOnFocus'))
  assert.deepEqual(at(server + 'secret() view{Text(data.^').names, [])
  assert.deepEqual(at(client + 'shared() view{Button("Again", onPress:data.^').names, ['retry'])
})

test('functions, chain methods and callbacks omit private calls and their callers while editing', () => {
  const defs =
    'server fn privateName(s:String)->String=s.trim()\n' +
    'fn privateLabel(s:String)->String=s.privateName()\n' +
    'fn privateList(s:String)->List<String>=[s].map(privateLabel)\n' +
    'fn publicName(s:String)->String=s.lower()\n'
  for (const tail of ['^', 'text.^', '[text].map(^', 'text.pu^blicName() view{}}']) {
    const expression = 'component App(text:String){let result=' + tail
    for (const modifier of ['', 'client ']) {
      const c = at(defs + modifier + expression)
      assert.ok(c.item('publicName'))
      for (const name of ['privateName', 'privateLabel', 'privateList'])
        assert.equal(c.item(name), undefined)
    }
    if (tail.includes('pu^')) continue
    const server = at(defs + 'server ' + expression)
    for (const name of ['privateName', 'privateLabel', 'privateList', 'publicName'])
      assert.ok(server.item(name))
  }
  compile(
    at(defs + 'server component App(text:String){let clean=text.priv^ view{Text(clean)}}').apply(
      'privateLabel'
    )
  )
})

test('project aliases survive incomplete edits and stale placement in the last successful build', () => {
  const imports =
    'import {db.get as read, TitleBar as Header, clean as format, Item as Card} from "./UI"\n'
  const def = 'component Page(text:String){'
  const source = imports + 'server ' + def + 'resource result=read() view{Header Card(text.format())}}'
  const files = {
    'Page.frame': source,
    'UI.frame':
      'export server source db.get()->String\nexport server component TitleBar(){view{}}\n' +
      'export server fn clean(s:String)->String=s.trim()\nexport client component Item(title:String){view{Text(title)}}'
  }
  const ir = projectFileIR(compileProject(files, 'Page.frame'), 'Page.frame')
  for (const [tail, name] of [
    ['view{^', 'Header'],
    ['resource result=^', 'read'],
    ['let t=text.^', 'format']
  ]) {
    assert.ok(at(imports + 'server ' + def + tail, ir).item(name))
    for (const modifier of ['', 'client '])
      assert.equal(at(imports + modifier + def + tail, ir).item(name), undefined)
  }
  assert.ok(at(imports + 'client ' + def + 'view{^', ir).item('Card'))
  for (let i = 0; i < source.length; i++) complete(source.slice(0, i), i, { ir, explicit: true })
})

test('server spelling repairs suggest only available views', () => {
  const typo = (name) => diagnostics('server component Page(){view{' + name + '("Hello")}}')[0]
  assert.equal(typo('Ttile').fix.text, 'Title')
  assert.equal(typo('Butotn').fix, undefined)
})

test('private imports are traced through unexported helpers while callable parameters can shadow them', () => {
  const prelude =
    'import {label as caption} from "./Private"\nfn indirect(s:String)->String=caption(s)\n'
  const files = {
    'Page.frame': prelude + 'server component Page(){view{Text(indirect("Hello"))}}',
    'Private.frame':
      'server fn hidden(s:String)->String=s.trim() export fn label(s:String)->String=s.hidden()'
  }
  const ir = projectFileIR(compileProject(files, 'Page.frame'), 'Page.frame')
  assert.deepEqual(
    ir.functions.map((f) => f.name),
    ['caption', 'indirect']
  )
  const code = prelude + 'client component Page(s:String){let title=s.^'
  const client = at(code, ir),
    server = at(code.replace('client component', 'server component'), ir)
  for (const name of ['caption', 'indirect']) {
    assert.equal(client.item(name), undefined)
    assert.ok(server.item(name))
  }
  const shadow = at(
    'server fn hidden(s:String)->String=s fn apply(hidden:(String)->String)->String=hidden("x") component App(){let result=ap^'
  )
  assert.ok(shadow.item('apply'))
})
