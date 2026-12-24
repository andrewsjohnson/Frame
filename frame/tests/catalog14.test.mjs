import test from 'node:test'
import assert from 'node:assert/strict'
import { compile, compileProject, formatFrame, mount, parse } from '../src/index.mjs'
import { emitReact } from '../src/web.mjs'

const cards = `record Card { id: Int }
component Sample(items: List<Card>, limit: Int) {
  let top = items.take(limit)
  let saved = top.includes(Card(2))
  view { Text("{count(top)} / {saved}") }
}`
test('bounded catalog slices preserve order and membership uses value equality', (t) => {
  const ir = compile(cards)
  const items = [{ id: 1 }, { id: 2 }, { id: 3 }]
  for (const [limit, text] of [
    [-1, '0 / false'],
    [0, '0 / false'],
    [1, '1 / false'],
    [2, '2 / true'],
    [20, '3 / true']
  ]) {
    const app = mount(ir, { props: { items, limit } })
    t.after(() => app.dispose())
    assert.equal(app.getSnapshot().view[0].args.text, text)
  }
  assert.equal(items.length, 3)
  assert.throws(() => compile(cards.replace('take(limit)', 'take(true)')), /Int/)
  assert.throws(() => compile(cards.replace('includes(Card(2))', 'includes(2)')), /Card/)
})
test('explicit aliases from std/collections are checked and emitted', (t) => {
  const text = `import { take as first, includes as has } from "std/collections"
component App() { view { Text("{has(first([1,2,3],2),2)}") } }`
  const ir = compileProject({ 'App.frame': text }, 'App.frame')
  const app = mount(ir)
  t.after(() => app.dispose())
  assert.equal(app.getSnapshot().view[0].args.text, 'true')
  assert.match(emitReact(ir), /includes/)
})
test('images require alt text and are safe to nest inside a named button', (t) => {
  const source = `component Cover() {
   state open = false
   action show() { edit { open = true } }
   view {
     Button(onPress: show) { Image("art.png", "", width: 48px) Text("Open artwork") }
     Image("scene.png", "A mountain")
   }
 }`
  const app = mount(compile(formatFrame(source)))
  t.after(() => app.dispose())
  const [button, image] = app.getSnapshot().view
  assert.equal(button.children[0].args.alt, '')
  assert.equal(image.args.alt, 'A mountain')
  assert.equal(image.args.src, 'scene.png')
  assert.throws(() => compile(source.replace(', "A mountain"', '')), /alt|argument/i)
  assert.throws(() => compile(source.replace('"art.png"', 'true')), /String/)
})
test('linked catalogs may be large while standalone, module and total project limits remain bounded', () => {
  const entry =
    'import { countItems } from "./Data"\ncomponent App() { view { Text("{countItems()}") } }'
  const data = 'export fn countItems() -> Int = 7'
  const linked = { 'App.frame': entry, 'Data.frame': data.padEnd(150000) }
  assert.doesNotThrow(() => compileProject(linked, 'App.frame'))
  assert.throws(() => parse(' '.repeat(100001)), { code: 'E0102' })
  assert.throws(() => parse(' '.repeat(2000001), { module: true }), { code: 'E0102' })
  linked['Data.frame'] = data.padEnd(2000000)
  assert.throws(() => compileProject(linked, 'App.frame'), { code: 'E0102' })
})
