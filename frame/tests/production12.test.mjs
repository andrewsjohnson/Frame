import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { compile } from '../src/check.mjs'
import { clientProgram } from '../src/target.mjs'
import { renderInsights } from '../src/render-insights.mjs'
import { emitReact } from '../src/web.mjs'
import { localStore } from '../src/local-react.mjs'
import { localWrites } from '../src/local-writes.mjs'
import { localPlan } from '../src/local-plan.mjs'
import { localEngine } from '../src/local-eval.mjs'
import { engine } from '../src/machine.mjs'

const source = readFileSync(new URL('../docs/Save.frame', import.meta.url), 'utf8')
const editor = (text = source) => clientProgram(compile(text))
function fixture(t, text = source) {
  const ir = editor(text)
  const plan = localPlan(ir)
  assert.deepEqual(plan.writes, ['save'])
  const calls = [],
    events = [],
    problems = []
  const store = localStore(
    ir,
    ir.components.find((c) => c.name === ir.entry),
    plan,
    {},
    {
      actions: {
        'titles.save': (args, ctx) =>
          new Promise((reply, reject) => {
            calls.push({ args, ctx, reply, reject })
          })
      },
      onMutation: (event) => events.push(event),
      onError: (e) => problems.push(e)
    },
    localWrites
  )
  t.after(() => store.dispose())
  const [title, draft, save, pending, error] = store.tree
  return { calls, events, problems, store, title, draft, save, pending, error }
}

test('only ship the runtime features the component needs', () => {
  const form = compile('component Form(){state s="" view{TextField("Name",bind s) Text(s)}}')
  const script = emitReact(form)
  assert.doesNotMatch(
    script,
    /function (scan|createTextInput|createMutationManager|createResourceManager|mount|trace)\(/
  )
  assert.match(script, /function localEngine\(/)
  const blur = compile('component Form(){state s="" view{TextField("Name",bind s,commitOnBlur:true)}}')
  assert.match(emitReact(blur), /function createTextInput\(/)
  const ir = editor()
  assert.match(emitReact(ir), /function createMutationManager\(/)
  const info = renderInsights(ir)
  assert.equal(info.renderer, 'local')
  assert.deepEqual(info.writes, ['save'])
  const status = info.fields.find((f) => f.name === 'save')
  assert.equal(status.conditions, 2)
  assert.equal(status.controls, 1)
  assert.equal(status.texts, 1)
  assert.match(emitReact(ir, { local: false }), /function createReactHost\(/)
  assert.equal(localPlan(editor(source.replace('single action', 'action'))), null)
  const invalidation = structuredClone(ir)
  invalidation.sources[0].invalidates = ['titles.load']
  assert.equal(localPlan(invalidation), null)
})

test('optimistic and settled values publish atomically and preserve the next draft', async (t) => {
  const { calls, events, title, draft, save, pending, error } = fixture(t)
  const snapshots = []
  pending.subscribe(() =>
    snapshots.push([title.value, pending.read(), save.read().enabled, error.read()])
  )
  const first = save.read().onPress()
  save.read().onPress()
  assert.equal(calls.length, 1)
  assert.ok(Object.isFrozen(calls[0].args))
  assert.deepEqual(calls[0].args, { value: 'Blue hour' })
  assert.equal(calls[0].ctx.id, 1)
  assert.equal(calls[0].ctx.signal.aborted, false)
  draft.bind('  Next draft ')
  calls[0].reply({ ok: false, failure: { tag: 'Conflict', values: [] } })
  assert.equal(await first, false)
  const conflict = 'The title changed elsewhere. Your draft is still here.'
  assert.equal(error.yes[0].value, conflict)
  const second = save.read().onPress()
  assert.equal(calls[1].args.value, 'Next draft')
  draft.bind('Keep editing')
  calls[1].reply({ ok: true, value: 'Saved!' })
  assert.equal(await second, true)
  assert.equal(draft.read().value, 'Keep editing')
  assert.deepEqual(snapshots, [
    ['Blue hour', true, false, null],
    ['High tide', false, true, conflict],
    ['Next draft', true, false, null],
    ['Saved!', false, true, null]
  ])
  assert.deepEqual(
    events.map((e) => e.phase),
    ['optimistic', 'rolledBack', 'optimistic', 'confirmed']
  )
})

test('a direct local edit supersedes a late success or refusal', async (t) => {
  const text = source
    .replace('single action save', 'action undo(){ edit { title = "Manual" } } single action save')
    .replace(
      'ErrorText(message)\n        }',
      'ErrorText(message)\n        } Button("Undo",onPress:undo)'
    )
  for (const ok of [true, false]) {
    const { calls, events, title, store, save, error } = fixture(t, text)
    const done = save.read().onPress()
    store.tree.at(-1).read().onPress()
    calls[0].reply(ok ? { ok, value: 'Old receipt' } : { ok, error: 'Stale' })
    await done
    assert.equal(title.value, 'Manual')
    assert.equal(error.read(), null)
    assert.equal(events[1].phase, 'ignored')
  }
})

test('cancel in-flight writes without requiring a cooperative host or leaking error details', async (t) => {
  const { calls, store, events, save, error, title } = fixture(t)
  const one = save.read().onPress()
  calls[0].reject(Error('private diagnostic'))
  await one
  assert.equal(error.read(), 'Action failed')
  const two = save.read().onPress()
  calls[1].reply({ ok: true, value: 42 })
  await two
  assert.equal(title.value, 'High tide')
  assert.equal(error.read(), 'Action failed')
  const three = save.read().onPress()
  store.dispose()
  assert.equal(calls[2].ctx.signal.aborted, true)
  assert.equal(await three, false)
  calls[2].reply({ ok: true, value: 'Late' })
  await Promise.resolve()
  assert.equal(events.length, 5)
  assert.equal(title.value, 'Blue hour')
})

test('failing optimistic and confirmed renders leave no half-applied title', async (t) => {
  const view = source.replace(
    'ErrorText(message)\n        }',
    'ErrorText(message)\n        } if title == "Bad" { Text("{1 / 0}") }'
  )
  const { calls, events, title, save, draft, pending, problems, error } = fixture(t, view)
  draft.bind('Bad')
  await save.read().onPress()
  assert.equal(problems[0].code, 'R0001')
  assert.equal(title.value, 'High tide')
  assert.equal(calls.length, 0)
  assert.equal(pending.read(), false)
  draft.bind('Good')
  const done = save.read().onPress()
  calls[0].reply({ ok: true, value: 'Bad' })
  assert.equal(await done, false)
  assert.equal(error.read(), 'Could not apply the result')
  assert.equal(title.value, 'High tide')
  assert.deepEqual(
    events.map((x) => x.phase),
    ['optimistic', 'rolledBack']
  )
})

test('scalar evaluation agrees with the full interpreter on edge cases and failures', () => {
  const ir = compile(`fn twice(n:Int) -> Int = n * 2
  component Form(){
    state a=0 state b=1 state s=""
    let n = twice(a) + b
    let q = a / b
    let r = a % b
    let flag = b == 0 || (a / b < 4 && contains(lower(trim(s)), "a"))
    let cap = clamp(n, -8, max(42,b))
    view { Text("{s}{a}:{n}") }
  }`)
  const c = ir.components.at(-1)
  assert.ok(localPlan(ir))
  const evaluators = [engine(ir), localEngine(ir, false)]
  for (const a of [0, -1, 19, 2147483647, -2147483648]) {
    for (const b of [0, -1, 1, 17]) {
      for (const s of [' a ', 'Ö', 'X'.repeat(65536)]) {
        const results = evaluators.map((api) => {
          api.reset()
          const env = { a, b, s }
          return [...c.fields.filter((f) => f.k === 'let'), c.views[0].args[0]].map((f) => {
            try {
              return (env[f.name] = api.run(f.value, env))
            } catch (e) {
              return [e.code, e.message, e.at]
            }
          })
        })
        assert.deepEqual(results[0], results[1])
      }
    }
  }
})
