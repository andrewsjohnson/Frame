import test from 'node:test'
import assert from 'node:assert/strict'
import { compile } from '../src/check.mjs'
import { compileProject } from '../src/project.mjs'
import { completeTests } from '../src/test-editor.mjs'
import { checkTests } from '../src/test-syntax.mjs'

const ir = compile(`
  source api.title(id:Int) -> String
  server source api.hidden() -> Int
  server action api.rename(id:Int,title:String) -> String
  react component External()
  component Child(link:Binding<Int>){view{}}
  client component Rename(initial:String,enabled:Bool=true) {
    state title=initial
    let valid=enabled
    action save(){try await api.rename(2,title)}
    view {
      Title(title)
      TextField("Title",bind title)
      if enabled { Button("Rename",onPress:save) }
      Button("Save {title}",onPress:save)
    }
  }
  server component Page(){view{Rename("One")}}
`)
const begin = 'import "./Rename.frame"\ntest "title" {\n    '
const mounted = begin + 'mount Rename("Start")\n    '
function at(marked, program = ir, explicit = true) {
  const pos = marked.indexOf('^')
  const text = marked.replace('^', '')
  const c = completeTests(text, pos, { ir: program, explicit })
  const item = (name) => c.items.find((i) => i.name === name)
  return {
    ...c,
    item,
    names: c.items.map((i) => i.name),
    apply: (name) => text.slice(0, c.from) + item(name).text + text.slice(c.to)
  }
}

test('sidecar snippets lead from the import to a checkable first test', () => {
  assert.deepEqual(at('^').names, ['import'])
  const text = at('import "./Rename.frame"\nte^').apply('test')
  assert.equal(checkTests(text, ir).cases[0].steps[0].name, 'Rename')
  assert.deepEqual(at(begin + '^').names, ['mount'])
  assert.deepEqual(at(begin + 'mount ^').names, ['Rename'])
  const c = at(begin + 'mount Re^')
  assert.equal(c.item('Rename').text, 'Rename(initial: "")')
  assert.equal(c.item('Rename').text.slice(0, c.item('Rename').select[0]), 'Rename(initial: "')
  assert.equal(at(begin + 'mount Ren^ame("a")').apply('Rename'), begin + 'mount Rename("a")')
  assert.equal(at(begin + 'mo^unt Rename("a")').apply('mount'), begin + 'mount Rename("a")')
})

test('argument slots suggest unused names, active signatures and boolean literals', () => {
  const c = at(begin + 'mount Rename(ini^tial: "A")')
  assert.equal(c.apply('initial'), begin + 'mount Rename(initial: "A")')
  assert.match(c.signature, /Rename\(initial: String, enabled: Bool\)/)
  assert.equal(c.parameter, 'initial')
  const b = at(begin + 'mount Rename("x", enabled: ^')
  assert.equal(b.parameter, 'enabled')
  assert.deepEqual(b.names, ['false', 'true'])
  const d = at(mounted + 'let req = take api.rename(title:"x,y(", ^')
  assert.equal(d.parameter, 'id')
  assert.deepEqual(d.names, ['id'])
  assert.match(d.signature, / -> String/)
})

test('only public providers complete in let and call counts, with namespace-safe replacement', () => {
  assert.deepEqual(at(mounted + 'let req = ta^').names, ['take'])
  assert.deepEqual(at(mounted + 'let req = take ^').names, ['api.rename', 'api.title'])
  assert.deepEqual(at(mounted + 'expect calls api.^', ir, false).names, ['rename', 'title'])
  const c = at(mounted + 'let req=take api.re^name(2,"x")')
  assert.equal(c.item('rename').kind, 'mutation')
  assert.equal(c.apply('rename'), mounted + 'let req=take api.rename(2,"x")')
  assert.equal(at(mounted + 'expect calls api.ti^tle == 1').item('title').text, 'title')
  assert.equal(
    at(mounted + 'let req=take a^pi.title(2)').apply('api'),
    mounted + 'let req=take api.title(2)'
  )
})

test('only unresolved handles from this test are suggested, with typed reply snippets', () => {
  const body = mounted + 'let read=take api.title(2) let save=take api.rename(2,"X") '
  assert.deepEqual(at(body + 'resolve ^').names, ['read', 'save'])
  assert.deepEqual(at(body + 'resolve read with "A" reject ^').names, ['save'])
  assert.deepEqual(at(body + 'reject save with "No" resolve ^').names, ['read'])
  const reply = at(body + 'resolve re^').item('read')
  assert.equal(reply.text, 'read with ""')
  assert.equal(reply.text.slice(0, reply.select[0]), 'read with "')
  assert.equal(at(body + 'resolve re^ad with "abc"').item('read').text, 'read')
  assert.equal(at(body + 'resolve read wi^').item('with').text, 'with ""')
  assert.deepEqual(at(body + 'resolve read with ^').item('""').select, [1, 1])
  assert.deepEqual(at(body + '} test "new" { mount Rename("X") reject ^').names, [])
})

test('expect restricts enabled checks to controls that have them and exposes local state and action status', () => {
  for (const name of ['enabled', 'disabled'])
    assert.deepEqual(at(mounted + 'expect ' + name + ' ^').names, ['Button', 'Select'])
  assert.ok(at(mounted + 'expect absent ^').item('Spinner'))
  assert.deepEqual(at(mounted + 'expect state.^').names, ['title'])
  assert.deepEqual(at(mounted + 'expect save.^').names, ['error', 'pending'])
  assert.deepEqual(at(mounted + 'expect save.pending == ^').names, ['false', 'true'])
  assert.equal(at(mounted + 'expect save.err^or == none').item('error').text, 'error')
  assert.equal(at(mounted + 'expect sav^e.pending == false').item('save').text, 'save')
  assert.equal(at(mounted + 'expect save.error == n^').item('none').text, 'none')
})

test('press and enter insert quoted literal labels and omit dynamic patterns', () => {
  assert.equal(at(mounted + 'pr^').item('press').text, 'press "Rename"')
  assert.deepEqual(at(mounted + 'press ^').names, ['Rename'])
  assert.equal(at(mounted + 'enter "New" into ^').item('Title').text, '"Title"')
  assert.equal(at(mounted + 'expect Button(^').item('Rename').text, '"Rename"')
  assert.equal(at(mounted + 'expect en^').item('enabled').text, 'enabled ')
  const s = at(mounted + 'ent^').item('enter')
  assert.equal(s.text, 'enter "" into "Title"')
  assert.deepEqual(s.select, [7, 7])
})

test('incomplete code still completes without opening menus in comments or labels', () => {
  for (const fragment of [
    'press "abc^',
    '// expect ^',
    'enter "text {^} x"',
    'press "a\\\\^b"',
    'enter "a\\"test^"'
  ])
    assert.deepEqual(at(mounted + fragment).items, [])
  assert.ok(at(mounted + '// }\nex^').item('expect'))
  const src =
    mounted + 'let first=take api.rename(id:1,title:"A")\nresolve first with "A"\nexpect Title("A")\n}'
  for (let i = 0; i <= src.length; i++) {
    const c = completeTests(src.slice(0, i), i, { ir, explicit: true })
    assert.ok(c.from >= 0 && c.from <= i && c.to === i)
    for (const x of c.items)
      assert.ok(x.select[0] >= 0 && x.select[0] <= x.select[1] && x.select[1] <= x.text.length)
  }
  assert.ok(
    completeTests('import "./X.frame" test "x" { mount X() ex', 100, { explicit: true }).items.find(
      (i) => i.name === 'expect'
    )
  )
})

test('linked component and provider suggestions use source names', () => {
  const project = compileProject(
    {
      'App.frame':
        'import {Pane as Card, api.title as lookup} from "./Lib" component Main(){view{Card()}}',
      'Lib.frame':
        'export source api.title(id:Int)->String export component Pane(){state title="" view{Title(title)}}'
    },
    'App.frame'
  )
  assert.deepEqual(at(begin + 'mount ^', project).names, ['Card', 'Main'])
  assert.deepEqual(at(begin + 'mount Card() let a=take ^', project).names, ['lookup'])
  assert.deepEqual(at(begin + 'mount Card() expect state.^', project).names, ['title'])
})
