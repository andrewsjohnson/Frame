import test from 'node:test'
import assert from 'node:assert/strict'
import { checkTests, parseTests } from '../src/test-syntax.mjs'
import { FrameError } from '../src/parser.mjs'
import { compile } from '../src/check.mjs'
import { compileProject } from '../src/project.mjs'

const program = compile(`
  record Item {id:Int, label:String, ink:Color}
  type Result<T> = Empty | Data(T) | Pair(T,T)
  source api.list(id:Int) -> Result<List<Item>>
  server action write.rename(id:Int,title:String) -> String
  server source private.lookup() -> Int
  react component Host()
  client component Edit(initial:String, n:Int=1) {
    state title=initial
    state number=n
    let visible=n>0
    action save(){try await write.rename(n,title)}
    view { Title(title) }
  }
  client component Plain(){view{}}
  server component Page(){view{Edit("one")}}
`)
const header = 'import "../examples/Edit.frame"\n'
const suite = (body) => header + 'test "sample" { ' + body + ' }'
const testBody = (body) => suite('mount Edit("Start") ' + body + ' expect Title()')
const checked = (body, ir = program) => checkTests(suite(body), ir).cases[0].steps
function invalid(source, code, needle) {
  assert.throws(
    () => checkTests(source, program),
    (e) => {
      assert.ok(e instanceof FrameError, e)
      assert.equal(e.code, code, source)
      if (needle) assert.ok(source.startsWith(needle, e.at), source.slice(e.at))
      return true
    }
  )
}

test('test imports, labels, comments and UTF-16 offsets survive checking', () => {
  const text =
    header +
    `// one fixture
    test "🖋 rename" {
      mount Edit(n: 2, initial: "Tidal glass")
      enter "A \\"label\\"" into "Title"
      press "Save"
      let pending = take write.rename(title: "A \\"label\\"",id: 2)
      expect save.pending == true
      resolve pending with "New"
      expect save.error == none
      expect state.title == "New"
      expect calls write.rename == 1
    }
    test "default" {mount Edit("Start") expect Title("Start")}`
  const parsed = parseTests(text),
    suite = checkTests(text, program)
  assert.equal(parsed.entry, '../examples/Edit.frame')
  assert.equal(parsed.at, text.indexOf('"../'))
  assert.deepEqual(
    suite.cases.map((c) => c.name),
    ['🖋 rename', 'default']
  )
  const steps = suite.cases[0].steps
  assert.deepEqual(
    steps.map((s) => s.k),
    ['mount', 'enter', 'press', 'take', 'expect', 'resolve', 'expect', 'expect', 'expect']
  )
  assert.deepEqual(steps[0].args, { initial: 'Tidal glass', n: 2 })
  assert.deepEqual(steps[1], {
    k: 'enter',
    at: text.indexOf('enter'),
    value: 'A "label"',
    label: 'Title'
  })
  assert.deepEqual(steps[3], {
    k: 'take',
    at: text.indexOf('let pending'),
    name: 'write.rename',
    handle: 'pending',
    args: { id: 2, title: 'A "label"' }
  })
  assert.equal(steps[4].value, true)
  assert.equal(steps[6].value, null)
  assert.equal(steps[7].value, 'New')
  assert.equal(steps[8].value, 1)
  assert.deepEqual(suite.cases[1].steps[0].args, { initial: 'Start' })
})

test('one import, unique case names, one leading mount and at least one assertion are mandatory', () => {
  const body = 'test "x" { mount Plain() expect Text() }'
  for (const path of [
    'A.frame',
    './A.test.frame',
    '/tmp/A.frame',
    './a.js',
    '../a//b.frame',
    './.frame',
    'C:/a.frame'
  ])
    invalid('import ' + JSON.stringify(path) + ' ' + body, 'E1301')
  invalid(header, 'E1302')
  invalid(header + body + body, 'E1302')
  invalid(header + body.replace('"x"', '" "'), 'E1302')
  invalid(header + body.replace('"x"', '"x\\n"'), 'E1302')
  invalid(suite('mount Plain() press "Something"'), 'E1302')
  invalid(suite('expect Text()'), 'E1303')
  invalid(testBody('mount Plain()'), 'E1303', 'mount Plain')
  invalid(suite('mount Host() expect Text()'), 'E1303', 'Host')
  invalid(suite('mount Page() expect Text()'), 'E1303', 'Page')
  invalid(suite('mount Missing() expect Text()'), 'E1303', 'Missing')
  invalid(header + body + 'import "./B.frame"', 'E1300')
})

test('typed widget matchers distinguish empty text, wildcard, absence and enabled controls', () => {
  const steps = checked(
    'mount Plain() expect Text("") expect absent Spinner() expect enabled Button("Next") expect disabled Button() expect Plot()'
  )
  assert.equal(steps[1].label, '')
  assert.equal(Object.hasOwn(steps[2], 'label'), false)
  assert.deepEqual(
    steps.slice(1).map((x) => x.mode),
    ['present', 'absent', 'enabled', 'disabled', 'present']
  )
  invalid(testBody('expect enabled Text()'), 'E1307', 'enabled')
  invalid(testBody('expect Missing()'), 'E1307', 'Missing')
  invalid(testBody('expect Plot("ink")'), 'E1307', '"ink"')
  invalid(testBody('expect Button(1)'), 'E1300', '1')
  invalid(testBody('enter 2 into "Label"'), 'E1300', '2')
  invalid(testBody('press save'), 'E1300', 'save')
})

test('duration literals require a contiguous unit and advance at most one day per step', () => {
  const steps = checked(
    'mount Plain() advance 0ms advance 35ms advance 2s advance 3min advance 24h expect Column()'
  )
  assert.deepEqual(
    steps.filter((x) => x.k === 'advance').map((x) => x.ms),
    [0, 35, 2000, 180000, 86400000]
  )
  for (const value of ['1.5ms', '-1s', '1 s', '1', '1week', '86400001ms', '24h0', 'ms'])
    invalid(testBody('advance ' + value), 'E1306')
})

test('read and write handles are scoped to a case, typed and settle at most once', () => {
  const take = 'let call = take write.rename(2,"A") '
  const ok = testBody(take + 'resolve call with "Accepted"')
  assert.equal(
    checkTests(
      ok + 'test "other" {mount Plain() ' + take + 'reject call with "Denied" expect Text()}',
      program
    ).cases.length,
    2
  )
  invalid(ok + 'test "other" {mount Plain() resolve call with "A" expect Text()}', 'E1305', 'call')
  invalid(testBody('reject unknown with "Oops"'), 'E1305', 'unknown')
  invalid(testBody(take + take), 'E1305', 'call')
  invalid(testBody(take + 'reject call with "A" resolve call with "B"'), 'E1305', 'call')
  invalid(testBody(take + 'resolve call with 1'), 'E1310', '1')
  invalid(testBody(take + 'reject call with false'), 'E1310', 'false')
  invalid(testBody(take + 'reject call with ""'), 'E1310', '""')
  invalid(testBody('let x = take missing.id(1)'), 'E1304', 'missing')
  invalid(testBody('expect calls private.lookup == 0'), 'E1304', 'private')
  invalid(testBody('expect calls api.list == -1'), 'E1308', '-1')
  invalid(testBody('expect calls api.list == true'), 'E1310', 'true')
})

test('argument errors use the failing test argument location', () => {
  for (const call of [
    'Edit()',
    'Edit("A",x:2)',
    'Edit("A",1,3)',
    'Edit("A",initial:"B")',
    'Edit(n:1,"A")'
  ])
    invalid(suite('mount ' + call + ' expect Title()'), 'E1309')
  invalid(suite('mount Edit("A", true) expect Title()'), 'E1310', 'true')
  invalid(testBody('let w=take write.rename(1)'), 'E1309', 'write.rename')
  invalid(testBody('let w=take write.rename(1,unknown:"A")'), 'E1309', 'unknown')
  invalid(testBody('let w=take write.rename(1,2)'), 'E1310', '2')
  invalid(testBody('expect state.missing == true'), 'E1308', 'missing')
  invalid(testBody('expect state.visible == true'), 'E1308', 'visible')
  invalid(testBody('expect save.running == true'), 'E1308', 'running')
  invalid(testBody('expect fake.error == "err"'), 'E1308', 'fake')
  invalid(testBody('expect save.pending == none'), 'E1310', 'none')
  invalid(testBody('expect save.error == false'), 'E1310', 'false')
})

test('fixtures construct typed nested lists, records, generic variants, colors and signed integers', () => {
  const value = (literal) =>
    checkTests(testBody('let x=take api.list(-2147483648) resolve x with ' + literal), program).cases[0]
      .steps[2].value
  assert.deepEqual(value('Pair([Item(-1,ink:#AAbbCC,label:"A")],[])'), {
    tag: 'Pair',
    values: [[{ id: -1, label: 'A', ink: '#aabbcc' }], []]
  })
  assert.deepEqual(value('Data([])'), { tag: 'Data', values: [[]] })
  assert.deepEqual(value('Empty'), { tag: 'Empty', values: [] })
  for (const text of [
    'Data(["A"])',
    'Data([Item(1,0,#ffffff)])',
    'Data([Item(1,"A","#ffffff")])',
    'Data(1)',
    'Unknown',
    'Empty(1)',
    'Data',
    'Pair([],[]) + Empty'
  ])
    assert.throws(() => value(text), FrameError)
  // A list past the old limit of 2,048 is data like any other. A test file's
  // own size limit is reached long before the list limit.
  assert.equal(value('Data([' + 'Item(1,"A",#ffffff),'.repeat(2049) + '])').values[0].length, 2049)
  invalid(testBody('expect state.number == -2147483649'), 'E1310')
  invalid(testBody('expect state.number == 1px'), 'E1310')
  invalid(testBody('expect state.number == 1+2'), 'E1300')
  invalid(testBody('expect state.number == min(1,2)'), 'E1310')
})

test('mounted models resolve owned states and actions by their scoped names', () => {
  const ir = compile(
    'model Item(){state total=0 action add(){edit{total+=1}}} component Main(){own cart=Item() view{}}'
  )
  const steps = checked('mount Main() expect state.cart.total == 1 expect cart.add.pending == false', ir)
  assert.deepEqual(
    steps.map((s) => s.name),
    ['Main', 'cart$total', 'cart$add']
  )
})

test('linked components, private declarations, provider aliases and result constructors use linked names', () => {
  const ir = compileProject(
    {
      'App.frame':
        'import {Card as Panel, lookup as fetch, RowData as Data} from "./Lib" component App(){view{Panel(Data(1))}}',
      'Lib.frame':
        'export record RowData { id:Int } export source lookup(id:Int)->RowData component Local(){view{}} export component Card(item: RowData){view{Text("ok")}}'
    },
    'App.frame'
  )
  const steps = checked(
    'mount Panel(Data(2)) let x=take fetch(2) resolve x with Data(4) expect calls fetch == 1',
    ir
  )
  assert.equal(steps[0].name, ir.components.at(-1).views[0].name)
  assert.deepEqual(steps[0].args, { item: { id: 2 } })
  assert.equal(steps[1].name, 'lookup')
  assert.deepEqual(steps[2].value, { id: 4 })
  assert.equal(steps[3].name, 'lookup')
  assert.equal(checked('mount Local() expect absent Title()', ir)[0].name, ir.components[0].name)
})

test('scan errors, malformed strings and incomplete cases are located test diagnostics', () => {
  for (const src of [
    '',
    'x',
    header + 'test',
    header + 'test "x" {mount Plain() expect',
    header + 'test "x" {mount Plain() expect Title("x")',
    testBody('enter "\\q" into "A"'),
    testBody('@@@')
  ]) {
    assert.throws(
      () => parseTests(src),
      (e) => e instanceof FrameError && /^E13/.test(e.code) && e.at >= 0 && e.at <= src.length
    )
  }
})
