import test from 'node:test'
import assert from 'node:assert/strict'
import { complete, compile, diagnostics, compileProject, projectFileIR } from '../src/index.mjs'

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
const picker = 'react component Picker(value:String, onChange:Action<String>)\n'
const panel =
  'component Panel(title:String, children:View, tools:View?){view{Row{Title(title) slot tools} slot children}}\n'
const app =
  picker +
  panel +
  `component App(notify:Action<String>,clear:Action){
  state term="ember"
  action choose(value:String) {edit{term=value}}
  action step(n:Int){}
  action noop(){}
  action pair(a:String,b:String){}
  view{`
const end = '}}'

test('React declaration and component-only parameter snippets work in unfinished files', () => {
  for (const code of ['rea^', 'react co^']) {
    const decl = at(code)
    const name = decl.names[0]
    const item = decl.item(name)
    assert.equal(item.text.slice(...item.select), 'Picker')
    compile(decl.apply(name) + ' component Demo(){view{}}')
  }
  assert.deepEqual(at('component App(children: Vi^').names, ['View', 'View?'])
  assert.equal(at('react component Card(onChoose: Act^').item('Action<T>').text, 'Action<String>')
  assert.equal(at('component App(onChoose: Action<Str^').item('String').kind, 'type')
  assert.equal(at('component App(){state a: Vi^').item('View'), undefined)
  const c = at(app + 'Pic^ker(term, choose)' + end)
  assert.equal(c.item('Picker').text, 'Picker')
  assert.match(c.item('Picker').detail, /React.*onChange: Action<String>/)
  compile(c.apply('Picker'))
})

test('typed event completions insert only bare, matching actions, including forwarded inputs', () => {
  for (const prefix of ['Picker(term, onChange: ^', 'Picker(term, ^']) {
    const c = at(app + prefix + ')' + end)
    assert.equal(c.parameter, 'onChange')
    assert.equal(c.signature, 'Picker(value: String, onChange: Action<String>)')
    assert.deepEqual(
      c.items.filter((i) => i.kind !== 'argument').map((i) => i.name),
      ['choose', 'notify']
    )
    for (const name of ['choose', 'notify']) {
      assert.equal(c.item(name).text, name)
      compile(c.apply(name))
    }
  }
  const c = at(app + 'Button("Send",onPress: not^)' + end)
  assert.equal(c.item('notify').text, 'notify()')
  assert.deepEqual(c.item('notify').select, [7, 7])
  const arg = at(app + 'Button("Send",onPress: notify(te^))' + end)
  assert.equal(arg.signature, 'notify(value: String)')
  assert.equal(arg.parameter, 'value')
  compile(arg.apply('term'))
})

test('named view inputs are excluded from function arguments and required blocks are generated', () => {
  const c = at(app + 'Panel(^')
  assert.equal(c.parameter, 'title')
  assert.equal(c.signature, 'Panel(title: String) { children: View, tools: View? }')
  assert.deepEqual(
    c.items.filter((x) => x.kind === 'argument').map((x) => x.name),
    ['title']
  )
  const only = at(
    'component Shell(children:View, tools: View?){view{slot children}} component App(){view{She^}}'
  )
  assert.equal(only.item('Shell').text, 'Shell() {\n    \n}')
  compile(only.apply('Shell'))
  const existing = at(
    'component Shell(children:View){view{slot children}} component App(){view{She^ll {Text("Body")}}}'
  )
  assert.equal(existing.item('Shell').text, 'Shell')
  compile(existing.apply('Shell'))
  const both = at(
    'component Shell(children: View, tools: View){view{slot tools slot children}} component App(){view{She^}}'
  )
  compile(both.apply('Shell'))
  const placeholder = at(
    'component Shell(children: View, tools: View?){view{Row {slot ^} slot children}}'
  )
  assert.deepEqual(placeholder.names, ['children', 'tools'])
  assert.equal(placeholder.item('tools').text, 'tools')
  compile(placeholder.apply('tools'))
  assert.equal(at('component Shell(children:View){view{Text(chil^)}}').item('children'), undefined)
})

test('slot suggestions respect the receiving component, nested blocks and already supplied content', () => {
  const base = app + 'Panel("Demo") key "sample" {'
  const c = at(base + 'slot ^ Text(term)}' + end)
  assert.deepEqual(c.names, ['tools'])
  assert.equal(c.item('tools').text, 'tools {\n      \n  }')
  compile(c.apply('tools'))
  const existing = at(base + 'slot to^ols {Text(term)} Text(term)}' + end)
  assert.equal(existing.item('tools').text, 'tools')
  compile(existing.apply('tools'))
  assert.deepEqual(at(base + 'slot tools {Text(term)} slot ^}' + end).names, ['children'])
  assert.deepEqual(at(base + 'slot ^ slot tools {Text(term)}}' + end).names, ['children'])
  assert.deepEqual(at(base + 'Row{slot ^}}' + end).names, [])
  assert.deepEqual(at(base + 'slot tools {slot ^} Text(term)}' + end).names, [])
  assert.equal(at(base + 'slot tools {Text(te^)} Text(term)}' + end).item('term').kind, 'state')
  assert.equal(at(base + 'sl^ Text(term)}' + end).item('slot tools').kind, 'slot')
})

test('typo repairs edit only the misspelled slot name and preserve any existing content', () => {
  const example = app + 'Panel("Demo"){slot tools {Picker(term,onChange: choose)} Text(term)}' + end
  for (const [original, typo, name] of [
    ['slot children', 'slot chidlren', 'children'],
    ['slot tools {', 'slot toosl {', 'tools'],
    ['Picker(term', 'Pikcer(term', 'Picker'],
    ['onChange: choose', 'onChagne: choose', 'onChange'],
    ['onChange: choose', 'onChange: chocse', 'choose']
  ]) {
    const bad = example.replace(original, typo)
    const [issue] = diagnostics(bad)
    assert.equal(issue?.fix?.text, name, typo)
    const fixed = bad.slice(0, issue.at) + issue.fix.text + bad.slice(issue.end)
    assert.equal(fixed, example)
    compile(fixed)
  }
  const repeated = example.replace('slot tools {', 'slot tools{} slot tools {')
  assert.equal(diagnostics(repeated)[0].fix, undefined)
})

test('incomplete project edits see imported aliases and checked slot signatures', () => {
  const imports = 'import { Picker as Choose, Panel as Card } from "./Views"\n'
  const text =
    imports +
    'component App(done:Action<String>){view{Card("Demo"){slot tools {Choose("ember",done)} Text("Ember")}}}'
  const files = { 'App.frame': text, 'Views.frame': 'export ' + picker + 'export ' + panel }
  const ir = projectFileIR(compileProject(files, 'App.frame'), 'App.frame')
  assert.deepEqual(at(text.replace('slot tools', 'slot ^'), ir).names, ['tools'])
  const alias = at(text.replace('Choose("ember"', 'Cho^ose("ember"'), ir)
  assert.match(alias.item('Choose').detail, /React Picker · Choose/)
  const choices = at(text.replace('done)}', 'onChange: ^)}'), ir)
  assert.equal(choices.signature, 'Choose(value: String, onChange: Action<String>)')
  assert.deepEqual(choices.names, ['done'])
  for (let i = 0; i < text.length; i++) complete(text.slice(0, i), i, { ir, explicit: true })
})

test('forwarding reuses owner placeholders and respects explicit slot block edits', () => {
  const outer = panel + 'component Wrapper(children:View, tools:View?) {view{ Panel("nested"){'
  const input = at(outer + 'slot child^}}}')
  assert.equal(input.item('children').text, 'children')
  compile(input.apply('children'))
  const named = at(outer + 'slot to^ slot children}}}')
  assert.equal(named.item('tools').text, 'tools { slot tools }')
  compile(named.apply('tools'))
  const edited = at(outer + 'slot to^ols { slot tools } slot children}}}')
  assert.equal(edited.item('tools').text, 'tools')
  compile(edited.apply('tools'))
  assert.deepEqual(at(app + 'Panel("x") { slot ^ Row {Text("y")}}' + end).names, ['tools'])
})

test('typed callback suggestions filter model actions and incompatible types', () => {
  const source =
    picker +
    `model Store(){state term="a" action choose(x:String){edit{term=x}} action cancel(){}}
    model NumberStore(){state n=0 action step(delta:Int){}}
    component App(){own store=Store() own numbers=NumberStore()
      view{Picker(store.term,onChange:`
  const root = at(source + ' ^)' + end)
  assert.deepEqual(root.names, ['store'])
  const choice = at(source + ' store.^)' + end)
  assert.deepEqual(choice.names, ['choose'])
  assert.equal(choice.item('choose').text, 'choose')
  compile(choice.apply('choose'))
  assert.equal(at('react component Picker(value: ^').item('Binding'), undefined)
  for (const type of ['View', 'Binding', 'Action', 'Paths'])
    assert.equal(at('component App(onChange:Action<^').item(type), undefined)
})
