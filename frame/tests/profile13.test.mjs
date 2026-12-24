import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { compile, mount } from '../src/index.mjs'
import { localPlan } from '../src/local-plan.mjs'
import { localStore } from '../src/local-react.mjs'
import { localRows } from '../src/local-rows.mjs'
import { localWrites } from '../src/local-writes.mjs'
import { clientProgram } from '../src/target.mjs'
import { emitReact } from '../src/web.mjs'
import { emitDeclarations } from '../src/declarations.mjs'

const form = `component Panel() {
  state secret = ""
  state count = 2
  let twice = count * 2
  let echo = secret.trim()
  action inc() { edit { count += 1 } }
  view { TextField("Edit",bind secret) Title("{twice}") Text(echo) Button("Add",onPress:inc) }
}`
const instance = (ir, opts = {}) => localStore(ir, ir.components.at(-1), localPlan(ir), {}, opts)

test('local and general profilers report successful evaluations without capturing values', async () => {
  for (const mode of ['local', 'general']) {
    const ir = compile(form)
    const events = []
    const opts = { onProfile: (e) => events.push(e) }
    const app = mode === 'local' ? instance(ir, opts) : mount(ir, opts)
    assert.equal(events.length, 0)
    if (app.tree) app.tree[0].bind('private note')
    else app.bind('secret', 'private note')
    if (app.tree) app.tree[3].value.onPress()
    else await app.dispatch('inc')
    assert.deepEqual(
      events.map((e) => e.recomputed),
      [['echo'], ['twice']]
    )
    assert.deepEqual(
      events.map((e) => e.revision),
      [1, 2]
    )
    const site = ir.components[0].fields.find((f) => f.name === 'twice').value
    const e = events[1]
    assert.ok(e.expressions.some((x) => x.at === site.at && x.kind === 'binary' && x.count === 1))
    assert.equal(e.renderer, mode)
    assert.equal(e.component, 'Panel')
    assert.ok(Object.isFrozen(e.expressions[0]))
    assert.doesNotMatch(JSON.stringify(events), /private note/)
    if (app.tree) assert.deepEqual(e.published, [app.tree[1].v.at])
    else app.dispose()
  }
  const normal = mount(compile(form))
  assert.equal(normal.getSnapshot().expressions, undefined)
  normal.dispose()
})

test('observer failures cannot corrupt writes or their rollback', async () => {
  const src = readFileSync(new URL('../docs/Save.frame', import.meta.url), 'utf8')
  const ir = clientProgram(compile(src))
  const opts = {
    onProfile() {
      throw Error('broken observer')
    },
    onError() {
      throw Error('broken logger')
    },
    actions: { 'titles.save': async () => ({ ok: false, failure: { tag: 'Conflict', values: [] } }) }
  }
  const app = localStore(ir, ir.components.at(-1), localPlan(ir), {}, opts, localWrites)
  assert.equal(await app.tree[2].read().onPress(), false)
  assert.equal(app.tree[0].value, 'High tide')
  assert.match(app.tree[4].value, /changed elsewhere/)
  app.dispose()
  assert.ok(localPlan(ir).labels)
  assert.match(emitReact(ir), /function localLabels/)
  assert.match(emitReact(ir, { vite: { dev: false } }), /runtime\/local-labels.mjs/)
  assert.doesNotMatch(emitReact(compile(form)), /function localLabels/)
})

test('failed updates do not leak source counts into the next event', async () => {
  const ir = compile(
    'component P(){state n=2 action zero(){edit{n=0}} action add(){edit{n+=1}} view { Text("{12 / n}") Button("Zero",onPress:zero) Button("Add",onPress:add) }}'
  )
  const events = []
  const app = instance(ir, { onProfile: (e) => events.push(e), onError: () => {} })
  app.tree[1].value.onPress()
  assert.equal(events.length, 0)
  app.tree[2].value.onPress()
  assert.equal(events.length, 1)
  assert.equal(events[0].expressions.find((e) => e.kind === 'binary').count, 1)
})

test('fixed row count measures both tests and skips the other 999 rows', () => {
  const ir = compile(`record Item { keyId: Int, visible: Bool }
component Board(initial: List<Item>) {
  state items = initial
  let n = count(filter(items,x=>x.visible))
  view {Title("{n}") for item in items key item.keyId {Toggle("Show", bind item.visible)}}
}`)
  const initial = Array.from({ length: 1000 }, (_, keyId) => ({ keyId, visible: true }))
  const events = []
  const app = localStore(
    ir,
    ir.components.at(-1),
    localPlan(ir),
    { initial },
    { onProfile: (e) => events.push(e) },
    undefined,
    localRows
  )
  app.tree[1].rows[777].children[0].change({ target: { checked: false } })
  const [c] = events[0].collections
  assert.deepEqual(
    [c.operation, c.mode, c.evaluated, c.reused, c.output],
    ['count', 'delta', 2, 999, 999]
  )
  assert.equal(events[0].published.length, 2)
  assert.ok(events[0].expressions.every((x) => x.count <= 2))
})

test('standalone declarations include the profile schema without a package dependency', () => {
  const text = emitDeclarations(compile(form))
  const shape = readFileSync(new URL('../src/profile.d.mts', import.meta.url), 'utf8')
    .split('export interface FrameUpdate ')[1]
    .split('\n\n')[0]
    .replace(/\s/g, '')
  assert.ok(text.replace(/\s/g, '').includes('onProfile?(update:' + shape + '):void'))
})
