import { test } from 'node:test'
import assert from 'node:assert/strict'
import { compile } from '../src/check.mjs'
import { parse, FrameError } from '../src/parser.mjs'

const panel = `component Panel(title:String, children:View, tools:View?) {
  view {
    Row { Title(title) slot tools }
    slot children
  }
}`
const picker = 'react component Picker(label:String, value:String, onChange:Action<String>)'
const root = (view, declarations = '', fields = '') => `${declarations}
component App() { ${fields} view { ${view} } }`
const entry = (ir) => ir.components.find((c) => c.name === ir.entry)
const check = (source) => JSON.parse(JSON.stringify(compile(source)))
const reject = (source, code, fragment) =>
  assert.throws(
    () => compile(source),
    (e) => e instanceof FrameError && e.code === code && (!fragment || e.message.includes(fragment)),
    source
  )

test('children and named slots compile as separate checked view lists', () => {
  const src = root(
    'Panel("Title") { Text("Body") slot tools { Button("Go", onPress:go) } Text("End") }',
    panel,
    'action go(){}'
  )
  const ir = check(src),
    [call] = entry(ir).views
  assert.equal(ir.version, 7)
  assert.deepEqual(
    ir.components[0].params.map((p) => p.type),
    ['String', 'View', 'View?']
  )
  assert.equal(ir.components[0].views[0].children[1].k, 'slot')
  assert.equal(ir.components[0].views[1].name, 'children')
  assert.deepEqual(
    call.args.map((a) => a.name),
    ['title']
  )
  assert.equal(call.children, null)
  assert.equal(call.component, true)
  const tools = call.slots.find((s) => s.name === 'tools')
  assert.equal(tools.at, src.indexOf('tools { Button'))
  assert.equal(tools.children[0].args[1].value.type, 'Action')
  assert.deepEqual(
    call.slots.find((s) => s.name === 'children').children.map((x) => x.args[0].value.parts[0]),
    ['Body', 'End']
  )
})
test('explicit children, empty trailing blocks, absent optional slots and forwarding', () => {
  const wrapper = `component Shell(tools:View?, children:View) {
    view {Panel("Nested") {slot tools {slot tools} slot children}}
  }`
  const ir = check(root('Shell { slot children {} } Panel("Empty") {}', panel + '\n' + wrapper))
  const [a, b] = entry(ir).views
  for (const v of [a, b]) {
    assert.equal(v.slots.length, 1)
    assert.equal(v.slots[0].name, 'children')
    assert.deepEqual(v.slots[0].children, [])
  }
  assert.equal(ir.components[1].views[0].slots[0].children[0].name, 'tools')
  const optional = check(root('Box', 'component Box(children:View?) {view {slot children}}'))
  assert.deepEqual(entry(optional).views[0].slots, [])
})
test('caller scope is preserved inside named content, matches and keyed loops', () => {
  const src = root(
    `for item in items key item.id {
    Panel(item.text) {
      slot tools { Button("Choose",onPress:choose(item.id)) }
      TextField("Title",bind item.text)
      match item.size { Large => Text(item.text) Small => Text("Small") }
    }
  }`,
    panel + '\ntype Size=Large|Small\nrecord Item{id:Int,text:String,size:Size}',
    'state items=[Item(1,"one",Large)] action choose(id:Int){}'
  )
  const [loop] = entry(check(src)).views
  assert.equal(loop.binding.field, 'id')
  assert.deepEqual(loop.binding.source, ['items'])
  const [tools, children] = loop.children[0].slots
  assert.equal(tools.children[0].args[1].value.target, 'event')
  assert.equal(children.children[0].args[1].value.type, 'Binding<String>')
  assert.equal(children.children[1].arms[0].body[0].args[0].value.type, 'String')
  reject(root('Panel("Hi"){ Text(title) }', panel), 'E0202', 'title')
})
test('a React declaration is bodyless, may trail the entry and has a stable host name', () => {
  const src =
    root('Picker("Pick", q, change)', '', 'state q="" action change(s:String){edit{q=s}}') +
    '\n' +
    picker
  const ir = check(src)
  assert.equal(ir.entry, 'App')
  const host = ir.components.find((c) => c.react)
  assert.equal(host.hostName, 'Picker')
  assert.equal(host.at, src.indexOf('react component'))
  const [call] = entry(ir).views
  assert.equal(call.component, true)
  assert.equal(call.react, true)
  assert.equal(call.hostName, 'Picker')
  assert.equal(call.args[2].value.type, 'Action<String>')
  assert.deepEqual(call.args[2].value.path, ['change'])
  assert.equal(parse(picker, { module: true }).entry, undefined)
  reject(picker, 'E0100')
  reject(picker + ' {} component App(){view{}}', 'E1005')
})
test('React defaults are checked in declaration scope and provided to each call', () => {
  const src =
    root('Badge { Text("A") } Badge(label:"B") { slot children {} }') +
    '\nreact component Badge(children:View,label:String=lower("DEFAULT"),active:Bool=true)'
  const [a, b] = entry(check(src)).views
  assert.equal(a.args[0].value.target, 'builtin')
  assert.equal(a.args[0].value.type, 'String')
  assert.equal(a.args[1].value.type, 'Bool')
  assert.equal(b.args[0].value.parts[0], 'B')
  assert.equal(b.args[1].value.value, true)
  reject(root('Badge', 'react component Badge(label:String=q)', 'state q=""'), 'E0202')
  reject(root('Badge', 'react component Badge(label:String=false)'), 'E0301')
})
test('typed payloads distinguish a handler reference from a bound event', () => {
  const ir = check(`record Item { title:String }
    react component ListPicker(items: List<Item>, onPick:Action<Item>)
    component Proxy(onPick:Action<Item>,items:List<Item>) {
      view {
        ListPicker(items,onPick)
        for item in items key item.title {
          Button(item.title,onPress:onPick(value:item))
        }
      }
    }
    component App(){state last="" action pick(i:Item){edit{last=i.title}}
      view{ Proxy(pick,[Item("Hello")]) }
    }`)
  const [host, loop] = ir.components[1].views
  const handler = host.args[1].value,
    event = loop.children[0].args[1].value
  assert.equal(handler.origin, 'param')
  assert.equal(handler.type, 'Action<Item>')
  assert.equal(event.target, 'event')
  assert.equal(event.type, 'Action')
  assert.equal(event.name, 'onPick')
  assert.equal(event.args[0].value.type, 'Item')
  assert.equal(entry(ir).views[0].args[0].value.type, 'Action<Item>')
})
test('owned model actions match typed callbacks and maintain status fields', () => {
  const ir = check(
    root(
      'Picker("Letter", a.letter, a.pick) Button("Save",onPress:a.pick("x"),enabled:!a.pick.pending)',
      picker + '\nmodel Letter(){state letter="" action pick(x:String){edit{letter=x}}}',
      'own a=Letter()'
    )
  )
  const [pick, save] = entry(ir).views
  assert.deepEqual(pick.args[2].value.path, ['a$pick'])
  assert.equal(pick.args[2].value.type, 'Action<String>')
  assert.equal(save.args[1].value.name, 'a$pick')
  assert.equal(save.args[2].value.type, 'Bool')
})
test('slot mistakes point at their source and keep data arguments separate', () => {
  const typo = root('Panel("Hello") { slot tolos { Text("wrong") } Text("body") }', panel)
  assert.throws(() => compile(typo), { code: 'E1001', at: typo.indexOf('tolos') })
  const placeholder = 'component App(content:View){view{ slot cotnent }}'
  assert.throws(() => compile(placeholder), { code: 'E1001', at: placeholder.indexOf('cotnent') })
  reject(root('Panel("Title")', panel), 'E1003', 'children')
  reject(root('Panel("Title"){ slot tools{} }', panel), 'E1003', 'children')
  reject(root('Panel("Title"){ slot tools{} slot tools{} Text("X") }', panel), 'E1002', 'tools')
  reject(root('Panel("Title"){ slot children{} Text("X") }', panel), 'E1002', 'children')
  reject(root('Panel("Title",children:"value")', panel), 'E1004')
  reject(root('Panel("Title"){ Row{slot tools{}} }', panel), 'E1004')
  reject(root('Panel("Title"){if true {slot tools{}}}', panel), 'E1004')
  reject(root('Panel { Text("x") }', panel), 'E0302', 'title')
  reject(root('Footer { Text("x") }', 'component Footer(){view{}}'), 'E1001')
})
test('views and callback inputs cannot leak into ordinary data or pure calls', () => {
  reject('component App(body:View="literal"){view{}}', 'E1004')
  reject('component App(body:View?){let data=body view{}}', 'E1004')
  reject('component App(body:View){view{Text("{body}")}}', 'E1004')
  reject(root('', 'record Box {body:View}'), 'E0203')
  reject(root('', 'fn render(body:View)->String="x"'), 'E0203')
  reject(root('', 'fn invoke(callback:Action<String>)->String="x"'), 'E0203')
  reject(root('', 'source api.get()->Action<String>'), 'E0203')
  reject('component App(choose:Action<View>){view{}}', 'E0203')
  reject('component App(choose:Action<Binding<Int>>){view{}}', 'E0203')
  reject('component App(choose:Action<(Int)->Int>){view{}}', 'E0311')
  reject('component App(choose:Action<Int>){let y=map([1],choose) view{}}', 'E0414')
  reject('component App(choose:Action<Int>){let x=choose(1) view{}}', 'E0414')
  reject('component App(choose:Action<Int>){let x=choose view{}}', 'E0203')
  reject('component App(choose:Action<Int>){action go(){let x=choose} view{}}', 'E0100')
})
test('handler arity, payload and result signatures are checked at the call site', () => {
  const bad = (s, fields, code) => reject(root('Picker("A","B",' + s + ')', picker, fields), code)
  bad('change', 'action change(n:Int){}', 'E0301')
  bad('change', 'action change(){}', 'E0301')
  bad('change', 'action change(s:String,n:Int){}', 'E0302')
  bad('change("x")', 'action change(s:String){}', 'E0414')
  bad('x=>x', '', 'E0310')
  reject('component App(change:Action<Int>){view{Button("OK",onPress:change("x"))}}', 'E0301')
  reject('component App(change:Action<Int>){view{Button("OK",onPress:change())}}', 'E0302')
  reject('component App(change:Action<Int>){view{Button("OK",onPress:change)}}', 'E0301')
})
test('React declarations protect reserved properties, registration and binding ownership', () => {
  for (const prop of ['key', 'ref'])
    reject(root('', 'react component Box(' + prop + ':String)'), 'E1005')
  reject(root('', 'react component Box(value:Binding<Int>)'), 'E1005')
  reject('react component Picker() component App(components:String){view{}}', 'E1005')
  assert.equal(check('component App(components:String){view{Text(components)}}').version, 4)
})

test('host props can use motion names and lowered defaults keep declaration order', () => {
  const src = root(
    'Badge(animation:mode,transition:250) Badge(transition:120,animation:"slide")',
    'react component Badge(active:Bool=true,transition:Int,animation:String)',
    'state mode="fade"'
  )
  for (const host of entry(check(src)).views) {
    assert.deepEqual(
      host.args.map((a) => a.name),
      ['active', 'transition', 'animation']
    )
    assert.deepEqual(
      host.args.map((a) => a.value.type),
      ['Bool', 'Int', 'String']
    )
  }
  reject(root('Button("Go",onPress:go,transition:"none")', '', 'action go(){}'), 'E0805')
})
