import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  compile,
  compileProject,
  complete,
  createDebugSession,
  mount,
  emitDeclarations,
  splitProgram
} from '../src/index.mjs'
import { emitHTML, emitReact } from '../src/web.mjs'
import { emitC } from '../src/native.mjs'
import { auditEffects } from '../tools/effects.mjs'
const source = readFileSync('examples/Dice.frame', 'utf8')
const dice = compile(source)
const app = (op) =>
  'component App(){ state n = 0 action take(){let next = perform ' + op + ' edit { n = next }} view{} }'

test('action effects are inferred, enforced and visible to a strict audit', () => {
  const ir = compile(source.replace(' !{Random, Time, State}', ''))
  assert.deepEqual(ir.components[0].actions[0].effects, ['Random', 'Time', 'State'])
  for (const name of ['Time', 'Random'])
    assert.throws(() => compile(source.replace(name + ', ', '')), { code: 'E0413' })
  const rows = auditEffects(ir, 'Dice.frame')
  assert.deepEqual(
    rows.map((r) => r.effects),
    [['Random'], ['Time']]
  )
  assert.ok(
    rows.every(
      (r) => r.evidence === 'builtin' && !r.requiresTrust && r.paths[0][0] === 'Dice.frame#Dice.roll'
    )
  )
  assert.match(emitDeclarations(ir), /capabilities\?:/)
  assert.match(emitReact(ir), /clock.now/)
  assert.match(emitHTML(ir), /random.int/)
  assert.throws(() => emitC(ir), { code: 'N0101' })
})
test('a host read can only bind an action local. Arity, names, bounds and argument types are checked', () => {
  for (const invalid of [
    'component A(){let x = perform clock.now() view{}}',
    'component A(){state x = perform clock.now() view{}}',
    'component A(){state x="" action go(){edit{x=perform clock.now()}} view{}}',
    'component A(){view{Text(perform clock.now())}}',
    'fn a() -> String = perform clock.now() component A(){view{}}',
    app('clock.now()'),
    app('random.int(1,"a")'),
    app('random.int(1)'),
    app('random.int(1,2)+1'),
    app('random.int(1,perform random.int(1,4))'),
    app('random.int(low:1,max:4)')
  ])
    assert.throws(() => compile(invalid), undefined, invalid)
  assert.throws(() => compile(app('network.send()')), { code: 'E2001' })
  assert.throws(() => compile(app('random.int(6,1)')), { code: 'E2002' })
  assert.doesNotThrow(() =>
    compile('fn perform(x:Int) -> Int=x component A(){ action go(){let x=perform(3)} view{} }')
  )
})
test('mount, render, seek and fork preserve captured data without re-running reads', async () => {
  let timeCalls = 0,
    rolls = 0
  const d = createDebugSession({}, dice, {
    capabilities: { time: () => 1000 * ++timeCalls, random: () => [0, 0.999, 0.5][rolls++] }
  })
  const state = () => d.session.m.getSnapshot().state
  assert.equal(state().face, 0)
  assert.deepEqual([timeCalls, rolls], [0, 0])
  await d.session.m.dispatch('roll')
  assert.deepEqual(state(), { face: 1, lastRoll: '1970-01-01T00:00:01.000Z' })
  await d.session.m.dispatch('roll')
  assert.equal(state().face, 6)
  d.seek(0)
  assert.equal(state().face, 0)
  d.seek(2)
  assert.equal(state().lastRoll, '1970-01-01T00:00:02.000Z')
  d.seek(1)
  assert.deepEqual([timeCalls, rolls], [2, 2])
  await d.session.m.dispatch('roll')
  assert.equal(state().face, 4)
  assert.equal(d.history.branches.length, 2)
  assert.deepEqual([timeCalls, rolls], [3, 3])
  d.dispose()
})
test('hosts can disable either operation before events. Invalid samples stop before the edit', async () => {
  for (const capabilities of [{ time: false }, { random: false }])
    assert.throws(() => mount(dice, { capabilities }), { code: 'R2001' })
  for (const capabilities of [
    { time: () => NaN },
    { time: () => Promise.resolve(1) },
    { random: () => -1 },
    { random: () => 1 },
    { random: () => undefined }
  ]) {
    const m = mount(dice, { capabilities })
    await assert.rejects(m.dispatch('roll'), { code: 'R2002' })
    assert.equal(m.getSnapshot().state.face, 0)
    m.dispose()
  }
  const m = mount(compile(app('random.int(max:6,min:n+7)')), {
    capabilities: { random: () => assert.fail() }
  })
  await assert.rejects(m.dispatch('take'), { code: 'R2002' })
})
test('model sampling survives module linking, named argument order and client partitioning', async () => {
  const ir = compileProject(
    {
      'Face.frame':
        'export model Face(){state val=0 action roll(){let draw=perform random.int(max:val+6,min:val+1) edit{val=draw}}}',
      'App.frame':
        'import { Face } from "./Face"\nclient component Roller(){own face = Face() view{Button("Roll",onPress:face.roll)}} server component Page(){view{Roller()}}'
    },
    'App.frame'
  )
  const pair = splitProgram(ir)
  assert.doesNotMatch(JSON.stringify(pair.server), /random.int/)
  const m = mount(pair.client, {
    name: pair.client.components[0].name,
    capabilities: { random: () => 0.999 }
  })
  await m.dispatch('face$roll')
  await m.dispatch('face$roll')
  assert.equal(m.getSnapshot().state.face$val, 12)
  m.dispose()
})
test('editor suggests operations inside action captures and knows sampled locals', () => {
  function choices(body) {
    const s = 'component App(){state n=0 action roll(){' + body
    return complete(s, s.length, { explicit: true }).items
  }
  assert.ok(choices('let a = per').some((x) => x.name === 'perform'))
  assert.deepEqual(
    choices('let a = perform ').map((x) => x.name),
    ['clock.instant', 'clock.now', 'random.int']
  )
  assert.equal(choices('let a = perform random.i')[0].name, 'int')
  assert.match(
    choices('let a = perform random.int(1,6) edit { n = a').find((x) => x.name === 'a').detail,
    /Int/
  )
  assert.ok(!choices('edit { n = perform ').some((x) => x.name === 'clock.now'))
})
