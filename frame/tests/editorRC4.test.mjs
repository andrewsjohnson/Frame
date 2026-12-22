import test from 'node:test'
import assert from 'node:assert/strict'
import { compile, complete, diagnostics, compileProject, projectFileIR } from '../src/index.mjs'

const card =
  'component Card(header:View?, children:View?, footer:View?) { view {slot header slot children slot footer} }'
const app = (body) => card + ' component App(){view{Card' + body + '}}'
function at(marked, ir) {
  const source = marked.replace('^', '')
  const c = complete(source, marked.indexOf('^'), { explicit: true, ir })
  const items = c.items.filter((x) => x.kind === 'slot')
  const get = (name) => items.find((x) => x.name === name)
  return {
    names: items.map((x) => x.name).sort(),
    get,
    apply: (name) => source.slice(0, c.from) + get(name).text + source.slice(c.to)
  }
}

test('a direct completion inserts one block or edits just the existing label', () => {
  const c = at(app('{he^}'))
  assert.deepEqual(c.names, ['header'])
  assert.match(c.get('header').text, /^header \{/)
  compile(c.apply('header'))
  const edit = at(app('{fo^oter {"Save"}}'))
  assert.equal(edit.get('footer').text, 'footer')
  compile(edit.apply('footer'))
  const [issue] = diagnostics(app('{haeder {"Hi"}}'))
  assert.equal(issue.fix?.text, 'header')
})

test('direct and explicit blocks share the same used names and skip nested blocks', () => {
  assert.deepEqual(at(app('{header{} ^ slot footer{}}')).names, ['children'])
  assert.deepEqual(at(app('{header{} slot ^ footer{}}')).names, ['children'])
  assert.deepEqual(at(app('{"Ready" ^}')).names, ['footer', 'header'])
  assert.deepEqual(at(app('("Ready"){^}')).names, ['footer', 'header'])
  assert.deepEqual(at(app('{header{Text("footer")} ^}')).names, ['children', 'footer'])
  assert.deepEqual(at(app('{Row {^}}')).names, [])
  assert.deepEqual(at(app('{header {^}}')).names, [])
  assert.deepEqual(at(app('{// header {}\n ^}')).names, ['children', 'footer', 'header'])
})
test('lowercase named slots can forward an owner placeholder', () => {
  const c = at(card + ' component App(header:View){view{Card{hea^}}}')
  assert.equal(c.get('header').text, 'header { slot header }')
  compile(c.apply('header'))
})
test('slot hints follow imported aliases even during an incomplete edit', () => {
  const text = 'import {Card as Panel} from "./Card"\ncomponent App(){view{Panel{footer{"End"}}}}'
  const files = { 'App.frame': text, 'Card.frame': 'export ' + card }
  const previous = projectFileIR(compileProject(files, 'App.frame'), 'App.frame')
  const c = at(text.replace('footer', 'he^ footer'), previous)
  assert.deepEqual(c.names, ['header'])
  compileProject({ ...files, 'App.frame': c.apply('header') }, 'App.frame')
})

test('a prefix shared with slot still suggests a direct label, and uppercase labels stay explicit', () => {
  const s =
    'component Item(sidebar:View, Badge:View){view{slot sidebar slot Badge}} component App(){view{Item{s^}}}'
  assert.equal(at(s).get('sidebar').text.trimStart().startsWith('sidebar {'), true)
  const marked = s.replace('Item{s^}', 'It^')
  const out = complete(marked.replace('^', ''), marked.indexOf('^'), { explicit: true })
  const item = out.items.find((x) => x.name === 'Item')
  assert.match(item.text, /sidebar \{/)
  assert.match(item.text, /slot Badge \{/)
  compile(marked.slice(0, out.from) + item.text + marked.slice(out.to + 1))
})
