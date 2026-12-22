import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  compile,
  compileProject,
  createProjectCompiler,
  mount,
  createDebugSession,
  complete,
  splitProgram
} from '../src/index.mjs'
import { emitJS, emitHTML, emitReact } from '../src/web.mjs'
import { auditEffects } from '../tools/effects.mjs'
const source = readFileSync('examples/Pool.frame', 'utf8')
const draw = 'fn draw(n:Int) -> Int !{Random} = perform random.int(1,n)\n'
const stamp = 'fn stamp(n:Int) -> String !{Time} = perform clock.now()\n'
const helpers = `
fn relay(x:Int, f:(Int)->Int) -> Int = invoke(x,f)
fn invoke(x:Int, callback:(Int)->Int) -> Int = callback(x)
fn ignore(x:Int, unused:(Int)->Int) -> Int = x
`
function program(expr, more = '', decl = '') {
  return (
    draw +
    stamp +
    helpers +
    more +
    '\ncomponent App(){state n=0 action go() ' +
    decl +
    ' {let a = perform ' +
    expr +
    ' edit{ n=a }} view{}}'
  )
}
const effects = (ir) => ir.components[0].actions[0].effects
test('a single helper accepts both pure and effectful callbacks without changing the preview', async () => {
  const ir = compile(source)
  assert.deepEqual(ir.functions[0].callbackEffects, ['value'])
  assert.deepEqual(effects(ir), ['Random', 'State'])
  const [row] = auditEffects(ir, 'Pool.frame')
  assert.deepEqual(row.paths, [['Pool.frame#Pool.roll', 'score', 'draw', 'random.int']])
  let calls = 0
  const d = createDebugSession({}, ir, {
    capabilities: {
      time: false,
      random: () => {
        calls++
        return 0.5
      }
    }
  })
  const snap = () => d.session.m.getSnapshot()
  assert.equal(snap().derived.maximum, 18)
  assert.equal(calls, 0)
  await d.session.m.dispatch('roll')
  assert.equal(snap().state.total, 12)
  d.seek(0)
  assert.equal(snap().state.total, 0)
  d.seek(1)
  assert.equal(snap().state.total, 12)
  assert.equal(calls, 3)
  d.dispose()
  assert.throws(() => mount(ir, { capabilities: { random: false } }), { code: 'R2001' })
  assert.match(emitHTML(ir), /random.int/)
  assert.match(emitReact(ir), /hostReads/)
})
test('effects follow named arguments and forward declarations, excluding unused parameters', async () => {
  const ir = compile(program('relay(f:draw,x:6)'))
  assert.deepEqual(effects(ir), ['Random', 'State'])
  const m = mount(ir, { capabilities: { random: () => 0 } })
  await m.dispatch('go')
  assert.equal(m.getSnapshot().state.n, 1)
  for (const expr of [
    'relay(6,n=>n+1)',
    'ignore(6,draw)',
    'ignore(6,n=>perform random.int(1,n))',
    'discard(6,draw)'
  ]) {
    const p = compile(program(expr, 'fn discard(x:Int,f:(Int)->Int)->Int=ignore(x,f)', '!{State}'))
    assert.deepEqual(effects(p), ['State'])
    assert.deepEqual(auditEffects(p, 'App.frame'), [])
    const x = mount(p, { capabilities: { random: false, time: false } })
    assert.equal(await x.dispatch('go'), true)
    assert.equal(x.getSnapshot().state.n, expr.startsWith('relay') ? 7 : 6)
    x.dispose()
  }
})
test('two callback slots contribute independently and missing annotations fail', async () => {
  const both =
    'fn both(n:Int,roll:(Int)->Int,label:(Int)->String)->Int = keep(roll(n),label(n)) fn keep(n:Int,text:String)->Int=n'
  const expr = 'both(6,draw,stamp)'
  const ir = compile(program(expr, both))
  assert.deepEqual(effects(ir), ['Random', 'Time', 'State'])
  assert.throws(() => compile(program(expr, both, '!{Random,State}')), { code: 'E0413' })
  assert.deepEqual(effects(compile(program('both(6, n=>n, stamp)', both))), ['Time', 'State'])
  const log = []
  const m = mount(ir, {
    capabilities: {
      time: () => {
        log.push('clock')
        return 0
      },
      random: () => {
        log.push('roll')
        return 0.5
      }
    }
  })
  await m.dispatch('go')
  assert.deepEqual(log, ['roll', 'clock'])
})
test('generic wrappers and inline callbacks work on map, filter, sortBy and reduce', async () => {
  const ops = [
    ['map([2,4,6],draw)', [2, 3, 4]],
    ['filter([2,4,6], n=> draw(n)>2)', [4, 6]],
    ['sortBy([6,2,4],draw)', [2, 4, 6]],
    ['transform([2,4,6],n=>perform random.int(1,n))', [2, 3, 4]],
    ['reduce([2,4,6],0,(total,n)=>total+draw(n))', 9]
  ]
  for (const [expr, expected] of ops) {
    const init = Array.isArray(expected) ? '[0]' : '0'
    const ir = compile(
      draw +
        'fn transform<T,U>(xs:List<T>,f:(T)->U)->List<U>=map(xs,f) component A(){state answer=' +
        init +
        ' action go(){let a=perform ' +
        expr +
        ' edit{answer=a}} view{}}'
    )
    let reads = 0
    const m = mount(ir, {
      capabilities: {
        random: () => {
          reads++
          return 0.5
        }
      }
    })
    await m.dispatch('go')
    assert.deepEqual(m.getSnapshot().state.answer, expected)
    assert.equal(reads, 3)
    assert.deepEqual(effects(ir), ['Random', 'State'])
  }
})
test('declarations bound intrinsic effects, and passing a callback through a generic identity preserves them', async () => {
  for (const fn of [
    draw.replace('Random', 'Time'),
    draw.replace('Random', 'Random,Random'),
    draw.replace('Random', 'Async'),
    draw.replace('Random', ''),
    draw + 'fn other(n:Int)->Int !{Time}=draw(n)'
  ])
    assert.throws(() => compile(fn + 'component A(){view{}}'), { code: 'E2102' })
  const ir = compile(
    program('wrap(6, draw)', 'fn id<T>(x:T)->T=x fn wrap(n:Int,f:(Int)->Int)->Int=id(f)(n)')
  )
  assert.deepEqual(effects(ir), ['Random', 'State'])
  const m = mount(ir, { capabilities: { random: () => 0.5 } })
  await m.dispatch('go')
  assert.equal(m.getSnapshot().state.n, 4)
})
test('effectful values never leak into pure uses, returned closures, JS libraries or edits', () => {
  for (const bad of [
    'fn bad(x:Int)->Int=draw(x) component A(){view{}}',
    'component A(){let xs=map([1],draw) view{}}',
    'component A(){action go(){let f=draw} view{}}',
    'component A(){state n=2 action go(){edit{n=relay(n,draw)}} view{}}',
    'component A(){view{Text("{draw(2)}")}}',
    'component A(){action go(){let n=relay(2,draw)} view{}}',
    'component A(){let x=map([1],n=>perform random.int(1,n)) view{}}'
  ])
    assert.throws(() => compile(draw + helpers + bad), { code: 'E2101' }, bad)
  assert.throws(() => compile(program('save(draw)', 'fn save(f:(Int)->Int)->(Int)->Int=x=>f(x)')), {
    code: 'E2103'
  })
  const library = compileProject({ 'Lib.frame': 'export ' + draw }, 'Lib.frame', { library: true })
  assert.throws(() => emitJS(library), { code: 'E2103' })
  assert.throws(() => compile(program('relay(6,host)', 'js fn host(n:Int)->Int from "opaque"')), {
    code: 'E1901'
  })
})
test('module aliases, model expansion, server split and incremental interface changes preserve effect information', async () => {
  const files = {
    'Lib.frame': 'export ' + draw + 'export fn run(n:Int,f:(Int)->Int)->Int=f(n)',
    'App.frame':
      'import {draw as die, run as use} from "./Lib"\nmodel Game(){state n=0 action roll(){let x=perform use(6,die) edit{n=x}}} client component GameView(){own game=Game() view{Button("Roll",onPress:game.roll)}} server component Page(){view{GameView()}}'
  }
  const build = createProjectCompiler()
  const ir = build(files, 'App.frame')
  const { client, server } = splitProgram(ir)
  assert.doesNotMatch(JSON.stringify(server), /random.int/)
  const m = mount(client, { capabilities: { random: () => 0.5 } })
  await m.dispatch('game$roll')
  assert.equal(m.getSnapshot().state.game$n, 4)
  files['Lib.frame'] = files['Lib.frame'].replace('=f(n)', '=n')
  const next = build(files, 'App.frame')
  assert.ok(build.stats.interfacesChanged.includes('Lib.frame'))
  assert.deepEqual(effects(next), ['State'])
})
test('completion offers the declared effect and avoids suggesting draw in pure computations', () => {
  const ir = compile(source)
  function items(needle, part) {
    const text = source.replace(needle, part)
    const caret = text.indexOf(part) + part.length
    return complete(text, caret, { ir, explicit: true }).items
  }
  assert.ok(items('perform score(dice, draw)', 'perform sc').some((x) => x.name === 'score'))
  assert.ok(
    items('perform score(dice, draw)', 'perform score(dice, dr').some(
      (x) => x.name === 'draw' && x.detail.includes('Random')
    )
  )
  assert.ok(!items('score(dice, n => n)', 'score(dice, dr').some((x) => x.name === 'draw'))
})
test('a callback retained by a host override cannot draw after the performed call returns', async () => {
  let retained
  let calls = 0
  const ir = compile(
    draw + 'component A(){state xs=[1] action go(){let result=perform map([6],draw) edit{xs=result}} view{}}'
  )
  const m = mount(ir, {
    builtins: {
      map(xs, callback) {
        retained = callback
        return xs.map(callback)
      }
    },
    capabilities: {
      random: () => {
        calls++
        return 0.5
      }
    }
  })
  await m.dispatch('go')
  assert.deepEqual(m.getSnapshot().state.xs, [4])
  assert.throws(() => retained(6), { code: 'R2001' })
  assert.equal(calls, 1)
  m.dispose()
})
