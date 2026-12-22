import test from 'node:test'
import assert from 'node:assert/strict'
import {
  compile,
  compileProject,
  createProjectCompiler,
  formatFrame,
  sameBehavior
} from '../src/index.mjs'
import { runTests } from '../src/testing.mjs'

const card =
  'component Card(header:View, children:View, footer:View?) { view { slot header slot children slot footer } }'
const app = (body, defs = card) => defs + '\ncomponent App() { view { ' + body + ' } }'
const root = (ir) => ir.components.find((c) => c.name === ir.entry).views[0]
const block = (call, name) => call.slots.find((s) => s.name === name).children

test('short and explicit blocks have identical semantics, including positions and mixed calls', () => {
  const short = app('Card("Welcome") { header { "Title" } slot footer { "Done" } }')
  const long = short.replace('header {', 'slot header {')
  const ir = compile(short)
  assert.ok(sameBehavior(ir, compile(long)))
  const call = root(ir)
  assert.equal(call.slots[0].at, short.indexOf('header {'))
  assert.equal(block(call, 'children')[0].args[0].value.parts[0], 'Welcome')
  const formatted = formatFrame(short)
  assert.match(formatted, /\n +header \{/)
  assert.match(formatted, /\n +slot footer \{/)
  assert.equal(formatFrame(formatted), formatted)
  assert.ok(sameBehavior(ir, compile(formatted)))
})

test('nested slots keep the caller action and reactive text across forwarding', async () => {
  const source =
    card +
    `
 component Shell(children:View, title:View, controls:View) {
   view { Card { header { slot title } slot children footer { slot controls } } }
 }
 component App() {
   state n = 0
   action increment() { edit { n += 1 } }
   view { Shell { title { Title("Value {n}") } "Body" controls { Button("Add", onPress:increment) } } }
 }`
  const result = await runTests(
    'import "./App.frame"\ntest "forwarding" { mount App() expect Title("Value 0") expect Text("Body") press "Add" expect Title("Value 1") }',
    compile(source)
  )
  assert.equal(result.passed, 1, JSON.stringify(result.results))
})

test('slot mistakes remain compile errors in both spellings', () => {
  for (const [call, code] of [
    ['Card("A") { headre { "B" } }', 'E1001'],
    ['Card { header {} "A" slot header {} }', 'E1002'],
    ['Card { header {} children { "A" } "B" }', 'E1002'],
    ['Card("A") { header {} children {} }', 'E1002'],
    ['Card { "A" }', 'E1003'],
    ['Card { header {} }', 'E1003'],
    ['Card { "A" Header { "B" } }', 'E1003']
  ])
    assert.throws(() => compile(app(call)), { code }, call)
  assert.throws(() => compile(app('Card { header {} Row { footer {} } }')), { code: 'E0210' })
})

test('a matching label wins and parentheses or keys force existing lowercase components', () => {
  const defs =
    card +
    ' component header(children:View){view{slot children}} component badge(children:View){view{slot children}}'
  const call = root(
    compile(app('Card { header { "T" } header() { "A" } header key 1 { "B" } badge { "C" } }', defs))
  )
  assert.equal(block(call, 'header')[0].args[0].value.parts[0], 'T')
  assert.deepEqual(
    block(call, 'children').map((c) => c.name),
    ['header', 'header', 'badge']
  )
  assert.ok(block(call, 'children').every((c) => c.component))
})

test('key as a slot name after a widget does not consume its sibling', () => {
  const source = app(
    'Box { Text("A") key { "B" } }',
    'component Box(key:View, children:View){view{slot key slot children}}'
  )
  const call = root(compile(formatFrame(source)))
  assert.equal(block(call, 'key')[0].args[0].value.parts[0], 'B')
  assert.equal(block(call, 'children')[0].name, 'Text')
})

test('module labels stay lexical, report aliased errors and recheck cached callers', () => {
  const files = {
    'Layout.frame': 'export ' + card + ' fn header() -> Int = 2',
    'App.frame':
      'import { Card as Section } from "./Layout" component App(){view{Section("Body"){header{"Title"}}}}'
  }
  const build = createProjectCompiler()
  assert.equal(block(root(build(files, 'App.frame')), 'header')[0].name, 'Text')
  files['Layout.frame'] = files['Layout.frame'].replaceAll('header', 'banner')
  assert.throws(
    () => build(files, 'App.frame'),
    (e) => {
      assert.equal(e.code, 'E1001')
      assert.equal(e.at, files['App.frame'].indexOf('header'))
      assert.equal(e.file, 'App.frame')
      assert.equal(e.related.file, 'Layout.frame')
      return true
    }
  )
  files['App.frame'] = files['App.frame'].replace('header', 'banner')
  assert.equal(block(root(compileProject(files, 'App.frame')), 'banner')[0].name, 'Text')
})

test('slot blocks target React views while respecting server boundaries', () => {
  const body = 'Card { header { "A" } "B" }'
  const host = app(body, 'react component Card(header:View, children:View)')
  assert.equal(root(compile(host)).react, true)
  const page = app(body).replace('component App', 'server component App')
  assert.throws(() => compile(page), { code: 'E1106' })
  assert.throws(() => compile('server ' + page), { code: 'E1103' })
})
