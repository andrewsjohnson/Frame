import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { compile, compileProject, complete, formatFrame, mount } from '../src/index.mjs'
import { runTests } from '../src/testing.mjs'
const source = readFileSync(new URL('../docs/Content.frame', import.meta.url), 'utf8')
const app = (v, defs = '') => defs + ' component App(){ action save(){} view{' + v + '}}'
const invalid = (s, code = 'E0302') => assert.throws(() => compile(s), { code })

test('shorthand and reordered labels work on functions, records and components', () => {
  const s =
    'record Pair { a:Int b:Int } fn diff(_ x:Int, y:Int)->Int=x-y component Show(named value:Int) { view {Text("{value}")} } component App(){let a=9 let b=2 let pair=Pair(b:, a:) let value=diff(pair.a,y:pair.b) view{Show(value:)}}'
  const m = mount(compile(s))
  assert.equal(m.getSnapshot().view[0].args.value, 7)
  m.dispose()
  invalid(s.replace('Show(value:)', 'Show(value)'))
  invalid(s.replace('diff(pair.a,y:', 'diff(x:pair.a,y:'))
  invalid(s.replace('y:pair.b', 'pair.b'))
  invalid(s.replace('b:, a:', 'b:, b:'))
  invalid(s.replace('b:, a:', 'b:, z:'))
  invalid(s.replace('b:, a:', 'b:'))
  invalid(s.replace('_ x:Int, y:Int', 'named x:Int, _ y:Int'))
})
test('bare strings and both forms of the same label reach the same widget', () => {
  const m = mount(
    compile(
      app('Button("Go",onPress:save) Button(onPress:save){"Go"} Text{"A"} Title{"B"} "C" Column("D")')
    )
  )
  const [a, b, c, d, e, f] = m.getSnapshot().view
  assert.equal(a.args.label, b.args.label)
  assert.deepEqual(
    [c, d, e, f.children[0]].map((x) => x.args.text),
    ['A', 'B', 'C', 'D']
  )
  m.dispose()
})
test('positional content coexists with named slots, legacy data still binds first', () => {
  const s = app(
    'Box("A"){slot tools{"B"}} Box{"A"} Panel("name"){"body"}',
    'component Box(children:View, tools:View?){view{slot children slot tools}} component Panel(title:String,children:View){view{Title(title) slot children}}'
  )
  const [a, b, c] = compile(s).components.at(-1).views
  assert.deepEqual(a.slots.map((x) => x.name).sort(), ['children', 'tools'])
  assert.equal(
    a.slots.find((x) => x.name === 'children').children[0].args[0].value.parts[0],
    b.slots[0].children[0].args[0].value.parts[0]
  )
  assert.equal(c.args[0].name, 'title')
})
test('duplicate children, nested buttons and invalid string content fail at compile time', () => {
  for (const v of ['Text("A"){"B"}', 'Button(label:"A",onPress:save){"B"}', 'Column("A"){"B"}'])
    invalid(app(v), 'E1002')
  invalid(source.replace('Card(status)', 'Card(status){"B"}'), 'E1002')
  invalid(source.replace('Card(status)', 'Card(3)'), 'E0301')
  invalid(app('Button(onPress:save){Row{Button("B",onPress:save)}}'), 'E1004')
  invalid(app('Text{"A" "B"}'), 'E1004')
})
test('formatted children retain lexical actions, interpolation and test labels', async () => {
  const formatted = formatFrame(source)
  assert.equal(formatFrame(formatted), formatted)
  const out = await runTests(
    'import "./Content.frame"\ntest "both buttons" {mount Content() expect Text("0 pts") press "+ Add one" expect Text("1 pts") press "Again" expect Text("2 pts")}',
    compile(formatted)
  )
  assert.equal(out.passed, 1, JSON.stringify(out.results))
})
test('named higher-order arguments infer in declaration order', () => {
  compile('component App(){ let values=map(transform: x => x + 1, items: [1,2]) view{Text("ok")} }')
})
test('import aliases preserve the named contract and content ownership', () => {
  const files = {
    'Panel.frame':
      'export component Panel(named title:String, children:View){view{Title(title) slot children}}',
    'App.frame':
      'import {Panel as Box} from "./Panel" component App(){let title="Hi" view{ Box("Ready",title:) }}'
  }
  const ir = compileProject(files, 'App.frame')
  const box = ir.components.find((x) => x.name === ir.entry).views[0]
  assert.equal(box.args[0].name, 'title')
  assert.equal(box.slots[0].name, 'children')
  files['App.frame'] = files['App.frame'].replace('Box("Ready",title:)', 'Box(title){"Ready"}')
  assert.throws(() => compileProject(files, 'App.frame'), { code: 'E1002' })
})
test('server rendering permits bare text and rejects implicit client slots', () => {
  compile('server component Page(){view{Column{"Hello" Title{"Hello"}}}}')
  invalid(
    'component Card(children:View){view{slot children}} server component Page(){view{Card("Hi")}}',
    'E1106'
  )
})
test('signature help keeps positional markers and excludes their labels', () => {
  const s =
    'fn add(_ amount:Int, extra:Int)->Int=amount+extra component App(){let b=add(1,extra:2) view{Text("{b}")}}'
  const r = complete(s, s.indexOf('extra:2'), { explicit: true, ir: compile(s) })
  assert.match(r.signature, /_ amount: Int/)
  assert.deepEqual(
    r.items.filter((x) => x.kind === 'argument').map((x) => x.name),
    ['extra']
  )
})
