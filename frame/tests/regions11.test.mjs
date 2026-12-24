import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { compile, mount, createReactHost } from '../src/index.mjs'
import { renderInsights, impactHover } from '../src/render-insights.mjs'

const source = `record Item { id: Int, name: String, active: Bool }
component Board(start: List<Item>) {
    state items = start
    state heading = "Team"
    state suffix = "!"
    let remaining = count(filter(items, item => !item.active))
    view {
        Row {
            Text(heading)
            Text("{remaining} left")
        }
        for item in items key item.id {
            Row {
                Text("{item.name}{suffix}")
                Toggle("Active", bind item.active)
            }
        }
    }
}`
const ir = compile(source)
const start = Array.from({ length: 500 }, (_, i) => ({ id: i, name: 'Item ' + i, active: false }))
const board = () => mount(ir, { props: { start } })
const toggle = (row) => row.children[1].args.value.path

test('one bound write preserves the other 499 views and the independent caption', () => {
  const app = board()
  const before = app.getSnapshot().view
  const address = toggle(before[402])
  app.bind(address, true)
  const next = app.getSnapshot().view
  assert.equal(next[0].children[1].args.text, '499 left')
  assert.equal(next[0].children[0], before[0].children[0])
  assert.notEqual(next[402], before[402])
  for (let i = 1; i < next.length; ++i) if (i !== 402) assert.equal(next[i], before[i])
  assert.equal(next[402].children[1].args.value.value, true)
  app.bind('heading', 'New')
  const later = app.getSnapshot().view
  for (let i = 1; i < later.length; i++) assert.equal(later[i], next[i])
  app.bind('suffix', '?')
  const changed = app.getSnapshot().view
  assert.equal(changed[0], later[0])
  for (let i = 1; i < changed.length; i++) {
    assert.notEqual(changed[i], later[i])
    assert.equal(changed[i].children[0].args.text, 'Item ' + (i - 1) + '?')
  }
  app.dispose()
})

test('the last good row plan survives stale, invalid and duplicate writes', () => {
  const app = board()
  const before = app.getSnapshot()
  const address = toggle(before.view[1])
  assert.throws(() => app.bind(address, 1), /Bool/)
  assert.throws(() => app.bind('items', [...before.state.items, before.state.items[0]]), {
    code: 'R0602'
  })
  assert.equal(before, app.getSnapshot())
  app.bind(toggle(before.view[2]), true)
  assert.equal(before.view[1], app.getSnapshot().view[1])
  app.bind('items', before.state.items.toReversed())
  app.bind(address, true)
  assert.equal(app.getSnapshot().state.items.at(-1).active, true)
  app.bind('items', [])
  assert.throws(() => app.bind(address, true), /no longer/)
  assert.equal(app.getSnapshot().derived.remaining, 0)
  app.dispose()
})

test('invalidated rows preserve node limits and never keep retired source code', () => {
  const app = board()
  const old = app.getSnapshot()
  const oversized = Array.from({ length: 1450 }, (_, i) => ({ id: i, name: 'Edit', active: false }))
  assert.throws(() => app.bind('items', oversized), { code: 'R0601' })
  assert.equal(app.getSnapshot(), old)
  const changed = compile(source.replace('{item.name}{suffix}', 'Updated {item.name}{suffix}'))
  const install = app.prepareStyles(changed, true)
  install()()
  app.bind('heading', 'Another')
  assert.equal(app.getSnapshot().view[3].children[0].args.text, 'Updated Item 2!')
  app.dispose()
})

test('reused React elements retain local state and refresh on host context changes', () => {
  const app = board()
  const refs = []
  let cursor
  const React = {
    createElement: (type, props, ...children) => ({ type, props, children }),
    useEffect() {},
    useSyncExternalStore: (_, get) => get(),
    useRef: (current) => (refs[cursor++] ??= { current })
  }
  const host = createReactHost(React, ir)
  const draw = (props = {}) => {
    cursor = 0
    return host.Render({ instance: app, host: props }).children.at(-1)
  }
  const before = draw()
  app.bind(toggle(app.getSnapshot().view[3]), true)
  const after = draw()
  assert.equal(after[2], before[2])
  assert.notEqual(after[3], before[3])
  assert.notEqual(draw({ frameMode: 'dark' })[2], after[2])
  assert.notEqual(draw({ partProps: {} })[2], after[2])
  app.dispose()
})

test('sorted and filtered row callbacks retain their addresses across reuse', async () => {
  const tasks = compile(readFileSync(new URL('../examples/Tasks.frame', import.meta.url), 'utf8'))
  const app = mount(tasks)
  const rows = () => app.getSnapshot().view.filter((node) => node.kind === 'TaskRow')
  const original = rows()[2]
  await app.dispatch('sort')
  assert.equal(rows()[0], original)
  app.bind('query', 'keyboard')
  assert.equal(rows()[0], original)
  original.args.title.write('Test the keyboard')
  assert.equal(app.getSnapshot().state.tasks[2].title, 'Test the keyboard')
  await original.args.removeTask()
  assert.equal(rows().length, 0)
  assert.throws(() => original.args.title.write('Too late'), /no longer/)
  app.dispose()
})

test('impact follows chained fields, both branches and independent child invocations', () => {
  const local = compile(`component Label(n: Int) { view { Text("{n}") } }
  component Root() {
    state a = 1
    state b = 3
    let twice = a * 2
    let plus = twice + 1
    view { Label(plus) Label(b) if a > 0 { Title("{twice}") } }
  }`)
  const info = renderInsights(local)
  assert.equal(info.renderer, 'local')
  assert.deepEqual(info.fields[0], {
    name: 'a',
    derived: ['twice', 'plus'],
    texts: 2,
    controls: 0,
    conditions: 1
  })
  assert.equal(info.fields[1].texts, 1)
  assert.match(impactHover(local, 'Root', 'a'), /2 text bindings.*1 condition/)
  assert.equal(impactHover(local, 'Root', 'missing'), null)
  const list = renderInsights(ir)
  assert.equal(list.renderer, 'local')
  assert.equal(list.keyed, 1)
  assert.equal(list.fixedRows, true)
  assert.deepEqual(list.counts, ['remaining'])
  assert.match(impactHover(ir, 'Board', 'items'), /fixed keyed loop/)
  assert.deepEqual(list.fields.find((f) => f.name === 'items').derived, ['remaining'])
  const sorted = renderInsights(
    compile(source.replace('in items key', 'in sortBy(items, x => x.name) key'))
  )
  assert.equal(sorted.renderer, 'general')
  assert.equal(sorted.keyed, 1)
  assert.equal(sorted.reusable, 1)
  assert.equal(sorted.fallback.kind, 'list')
})

test('inspect exposes a stable field list and locates the first general renderer reason', () => {
  const inspect = (...args) =>
    execFileSync(process.execPath, ['bin/frame.mjs', 'inspect', ...args], { encoding: 'utf8' })
  const info = JSON.parse(inspect('Counter', 'examples/Counter.frame', '--json')).components[0].render
  assert.equal(info.fields.find((f) => f.name === 'count').texts, 2)
  const report = inspect('Search', 'examples/library/Search.frame')
  assert.match(report, /general renderer.*1 of 1 keyed loop.*Preset.*Search.frame:6/)
  assert.doesNotMatch(report, /__Fm_/)
})
