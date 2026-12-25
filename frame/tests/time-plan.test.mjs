import test from 'node:test'
import assert from 'node:assert/strict'
import { compile, createServerPage, mount, splitProgram } from '../src/index.mjs'
import { emitReact } from '../src/web.mjs'
import { relativeFormat, timeFormat } from '../src/time-format.mjs'
import { withClocks } from '../src/time-plan.mjs'

const feed = (rows) => `component Stamp(at: Instant) {
    view { Time(at, relative: true) }
}
component Feed(sent: Instant, due: Date) {
    view {
${Array.from(
  { length: rows },
  () => `        Time(sent, relative: true)
        Time(due, date: "long")
        Time(sent, zone: "UTC", pattern: "EEE d MMM yyyy, HH:mm")
        Stamp(at: sent)`
).join('\n')}
    }
}`
const times = (node, found = []) => {
  if (!node || typeof node !== 'object') return found
  if (node.k === 'widget' && node.name === 'Time') found.push(node)
  for (const child of Object.values(node)) times(child, found)
  return found
}
const props = { sent: '2026-03-08T07:30:00Z', due: '2026-03-09' }

test('a program keeps each wording once, however many times it is used', () => {
  const ir = compile(feed(6))
  // Three styles in Feed. Stamp uses the relative one again.
  assert.equal(ir.clocks.length, 3)
  const nodes = times(ir.components)
  assert.equal(nodes.length, 19)
  assert.ok(nodes.every((node) => Number.isInteger(node.clock) && node.clock < 3))
  // Stamp comes first in the file. Its Time and Feed's first one share a place.
  assert.deepEqual(ir.clocks[nodes[0].clock], relativeFormat('en-US'))
  assert.equal(nodes[1].clock, nodes[0].clock)
  assert.deepEqual(ir.clocks[nodes[2].clock], timeFormat('en-US', 'long', 'none'))
  assert.equal(nodes[4].clock, nodes[1].clock)

  const m = mount(ir, { props })
  const view = m.getSnapshot().view
  assert.deepEqual(view[0].args.format, relativeFormat('en-US'))
  assert.equal(view[0].args.text, null)
  assert.equal(view[1].args.text, 'March 9, 2026')
  assert.equal(view[2].args.text, 'Sun 8 Mar 2026, 07:30')
  m.dispose()

  // The words are in the generated module once. Each use is a small number.
  const module = emitReact(ir)
  assert.equal(module.split(' minutes ago').length - 1, 1)
  assert.equal(module.split('"December"').length - 1, 1)
})

test('one Time costs the same as before, and each further one a fraction', () => {
  const size = (rows) => JSON.stringify(compile(feed(rows)).components).length
  const each = (size(21) - size(1)) / 20
  // Four controls a row. Before, a row carried about 3,000 characters of wording.
  assert.ok(each < 1900, 'A row of four adds ' + each + ' characters')
})

test('a program with no Time carries no list', () => {
  const ir = compile('component A() { view { Text("Hi") } }')
  assert.equal('clocks' in ir, false)
  assert.equal(emitReact(ir).includes('"clocks"'), false)
})

const h = (type, props, ...children) => ({ type, props: props ?? {}, children: children.flat(9) })
test('the server and the browser each get only the wording they use', () => {
  const ir = compile(`client component Ago(at: Instant) {
    view { Time(at, relative: true, locale: "fr-FR") }
}
server component Page(at: Instant) {
    view {
        Time(at, zone: "UTC", date: "long", locale: "de-DE")
        Time(at, zone: "UTC", time: "medium")
        Ago(at: at)
    }
}`)
  assert.equal(ir.clocks.length, 3)
  const parts = splitProgram(ir)
  assert.equal(parts.client.clocks.length, 1)
  assert.deepEqual(parts.client.clocks[0], relativeFormat('fr-FR'))
  assert.equal(parts.server.clocks.length, 2)
  assert.equal(JSON.stringify(parts.client).includes('Dezember'), false)
  assert.equal(JSON.stringify(parts.server).includes('il y a'), false)
  // Splitting copies the program. The whole program still reads correctly.
  assert.equal(ir.clocks.length, 3)

  const page = createServerPage({ createElement: h, Fragment: 'f', Suspense: 's' }, parts, 'island', {})
  const written = []
  const walk = (node) => {
    if (!node || typeof node !== 'object') return
    if (node.type === 'time') written.push(node.children.join('').replace(/\u202f/g, ' '))
    node.children.forEach(walk)
  }
  walk(page({ at: '2026-03-08T07:30:05Z' }))
  assert.deepEqual(written.slice(0, 2), ['8. März 2026 um 07:30', 'Mar 8, 2026, 7:30:05 AM'])

  const m = mount(parts.client, { name: 'Ago', props: { at: '2026-03-08T07:30:05Z' } })
  assert.deepEqual(m.getSnapshot().view[0].args.format, relativeFormat('fr-FR'))
  m.dispose()
})

test('sharing again changes nothing, and a program that holds its own wording still runs', () => {
  const ir = compile(feed(2))
  const once = JSON.stringify(ir)
  assert.equal(JSON.stringify(withClocks(ir)), once)

  // The shape before this change, as an older tool might still hold it.
  const old = structuredClone(ir)
  for (const node of times(old.components)) node.clock = old.clocks[node.clock]
  delete old.clocks
  const m = mount(old, { props })
  assert.equal(m.getSnapshot().view[1].args.text, 'March 9, 2026')
  m.dispose()
  assert.equal(JSON.stringify(withClocks(old)), once)
})
