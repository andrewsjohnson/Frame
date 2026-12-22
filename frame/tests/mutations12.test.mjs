import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  compile,
  splitProgram,
  mount,
  createServerActions,
  createLivePreview,
  createDebugSession
} from '../src/index.mjs'
import { emitRSC, emitHTML, emitReactClient } from '../src/web.mjs'
import { mutationLab } from '../playground/mutation-lab.mjs'

const source = readFileSync(new URL('../examples/Rename.frame', import.meta.url), 'utf8')
const ir = compile(source)
const { client } = splitProgram(ir)
const quick = splitProgram(compile(source.replace(/Plot\(trace[^]*?radius: 2px\)/, ''))).client
const initial = 'Tidal glass',
  key = 'catalog.rename'
const props = { initial }
const tick = () => new Promise((r) => setImmediate(r))
const ok = (value) => ({ ok: true, value })
const fail = (error) => ({ ok: false, error })
function fixture(t, edit, overrides = {}, mode = 'mount') {
  let title = initial,
    reads = 0
  const calls = [],
    events = [],
    timers = new Set()
  const options = {
    props,
    sources: {
      'api.title': () => {
        reads++
        return title
      }
    },
    resourceClock: {
      setTimeout(f, ms) {
        timers.add(f)
        if (!ms)
          queueMicrotask(() => {
            if (timers.delete(f)) f()
          })
        return f
      },
      clearTimeout(f) {
        timers.delete(f)
      }
    },
    actions: {
      [key]: (args, ctx) => new Promise((resolve, reject) => calls.push({ args, ctx, resolve, reject }))
    },
    onMutation: (event) => events.push(event),
    ...overrides
  }
  const program = mode === 'quick' ? quick : edit ? splitProgram(compile(edit(source))).client : client
  const owner =
    mode === 'debug'
      ? createDebugSession({}, program, options)
      : mode === 'live'
        ? createLivePreview({}, program, options)
        : mount(program, options)
  const m = owner.session?.m ?? owner.m ?? owner
  t.after(() => owner.dispose())
  const save = (draft) => {
    m.bind('draft', draft)
    return m.dispatch('save')
  }
  const snap = () => m.getSnapshot()
  return {
    owner,
    m,
    options,
    calls,
    events,
    save,
    snap,
    get reads() {
      return reads
    },
    persist(v) {
      title = v
    }
  }
}

test('an earlier rejection cannot undo a newer success or trigger a second refresh', async (t) => {
  const f = fixture(t),
    { save, snap, calls, events } = f
  await tick()
  assert.equal(f.reads, 1)
  const first = save('  Harbor lights '),
    second = save('Moonlit bay')
  assert.deepEqual(calls[0].args, { id: 2, title: 'Harbor lights' })
  assert.equal(calls[1].ctx.action, 'save')
  assert.equal(calls[1].ctx.name, key)
  assert.equal(snap().state.title, 'Moonlit bay')
  assert.deepEqual(f.m.getConfirmedState(), { title: initial, draft: 'Moonlit bay' })
  assert.equal(snap().resources.saved.value.values[0], initial)
  f.m.bind('draft', 'Next draft')
  f.persist('Moonlit Bay')
  calls[1].resolve(ok('Moonlit Bay'))
  assert.equal(await second, true)
  await tick()
  assert.equal(snap().resources.saved.value.values[0], 'Moonlit Bay')
  assert.equal(snap().status.save.pending, true)
  calls[0].resolve(fail('late failure'))
  assert.equal(await first, false)
  await tick()
  assert.deepEqual(snap().status.save, { pending: false, error: null })
  assert.deepEqual(snap().state, { title: 'Moonlit Bay', draft: 'Next draft' })
  assert.equal(f.reads, 2)
  assert.deepEqual(
    events.map((e) => [e.id, e.phase]),
    [
      [1, 'optimistic'],
      [2, 'optimistic'],
      [2, 'confirmed'],
      [1, 'ignored']
    ]
  )
  assert.deepEqual(events[2].invalidates, ['api.title'])
  assert.equal(events[3].error, 'late failure')
  assert.equal(events[3].ok, false)
  assert.ok(events.every((e) => Object.isFrozen(e) && !('args' in e)))
})

test('three writes preserve invocation order for all 48 combinations of reply order and outcome', async (t) => {
  const orders = [
    [0, 1, 2],
    [0, 2, 1],
    [1, 0, 2],
    [1, 2, 0],
    [2, 0, 1],
    [2, 1, 0]
  ]
  for (const order of orders)
    for (let bits = 0; bits < 8; bits++) {
      const { save, calls, snap, m } = fixture(t, null, {}, 'quick')
      const drafts = ['A', 'B', 'C'],
        done = new Set(),
        tasks = drafts.map(save)
      const wins = (i) => !!(bits & (1 << i))
      for (const i of order) {
        done.add(i)
        calls[i].resolve(wins(i) ? ok('stored ' + drafts[i]) : fail('declined ' + drafts[i]))
        assert.equal(await tasks[i], wins(i))
        let expected = initial,
          committed = initial
        for (let j = 0; j < 3; j++) {
          if (!done.has(j)) expected = drafts[j]
          else if (wins(j)) expected = committed = 'stored ' + drafts[j]
        }
        const detail = JSON.stringify({ order, bits, i })
        assert.equal(snap().state.title, expected, detail)
        assert.equal(m.getConfirmedState().title, committed, detail)
        assert.deepEqual(
          snap().status.save,
          { pending: done.size < 3, error: done.has(2) && !wins(2) ? 'declined C' : null },
          detail
        )
      }
      m.dispose()
    }
})

test('a newer failed write restores the previous confirmed value even if confirmation arrived underneath it', async (t) => {
  const { save, calls, snap } = fixture(t)
  const a = save('One'),
    b = save('Two')
  calls[0].resolve(ok('ONE'))
  await a
  assert.equal(snap().state.title, 'Two')
  calls[1].resolve(fail('No'))
  await b
  assert.deepEqual(snap().state, { title: 'ONE', draft: 'Two' })
  assert.deepEqual(snap().status.save, { pending: false, error: 'No' })
})

test('confirmation-only and optimistic-only server actions do not require paired blocks', async (t) => {
  const late = fixture(t, (s) => s.replace('optimistic { title = next }', ''))
  const one = late.save('One'),
    two = late.save('Two')
  assert.equal(late.snap().state.title, initial)
  assert.equal(late.events[0].phase, 'pending')
  late.calls[1].resolve(ok('Confirmed'))
  await two
  late.calls[0].resolve(ok('Obsolete'))
  await one
  assert.equal(late.snap().state.title, 'Confirmed')
  assert.equal(late.events.at(-1).phase, 'ignored')
  const early = fixture(t, (s) =>
    s.replace('let accepted = ', '').replace('edit { title = accepted }', '')
  )
  const save = early.save('Early')
  early.calls[0].resolve(ok('No final patch'))
  await save
  assert.equal(early.m.getConfirmedState().title, 'Early')
})

test('a write with no local edits still invalidates after success, and single filters repeats', async (t) => {
  const f = fixture(t, (s) =>
    s
      .replace('action save', 'single action save')
      .replace('optimistic { title = next }', '')
      .replace('let accepted = ', '')
      .replace('edit { title = accepted }', '')
  )
  await tick()
  const first = f.save('New')
  assert.equal(await f.save('Duplicate'), false)
  assert.equal(f.calls.length, 1)
  f.calls[0].resolve(ok('New'))
  await first
  await tick()
  assert.equal(f.reads, 2)
  assert.equal(f.snap().state.title, initial)
  const second = f.save('Next')
  f.calls[1].resolve(fail('No'))
  await second
  assert.equal(f.events.at(-1).phase, 'rejected')
  assert.equal(f.snap().status.save.error, 'No')
})

test('local edits take ownership even when a late success or failure arrives', async (t) => {
  for (const via of ['bind', 'edit'])
    for (const reply of [ok('Saved'), fail('No')]) {
      const { save, calls, snap, m, events } = fixture(t, (s) =>
        s.replace('action save()', 'action revert(){edit {title = "Manual"}} action save()')
      )
      const task = save('Tentative')
      if (via === 'bind') m.bind('title', 'Manual')
      else await m.dispatch('revert')
      calls[0].resolve(reply)
      await task
      assert.equal(snap().state.title, 'Manual')
      assert.equal(snap().status.save.error, null)
      assert.equal(events.at(-1).phase, 'ignored')
    }
})

test('each field has its own rollback boundary and the accepted edit uses invocation-time locals', async (t) => {
  const { save, calls, snap, m } = fixture(t, (s) =>
    s
      .replace('state draft = initial', 'state draft = initial state label = initial')
      .replace('title = next }', 'title = next label = next }')
      .replace('title = accepted }', 'title = accepted label = draft }')
  )
  const first = save('One')
  m.bind('draft', 'Still typing')
  m.bind('title', 'Manual')
  calls[0].resolve(ok('Server'))
  await first
  assert.deepEqual(snap().state, { title: 'Manual', draft: 'Still typing', label: 'One' })
  const second = save('Two')
  m.bind('label', 'Override')
  calls[1].resolve(fail('Retry'))
  await second
  assert.deepEqual(snap().state, { title: 'Manual', draft: 'Two', label: 'Override' })
})

test('unexpected transport errors and invalid replies are private and never invalidate', async (t) => {
  for (const transport of [
    () => {
      throw new Error('secret')
    },
    async () => {
      throw Error('secret')
    },
    () => ok(3),
    () => fail(''),
    () => null,
    () => ({ ok: 'yes', value: 'secret' })
  ]) {
    const f = fixture(t, null, { actions: { [key]: transport } })
    await tick()
    assert.equal(await f.save('Draft'), false)
    assert.equal(f.snap().status.save.error, 'Action failed')
    assert.equal(f.snap().state.title, initial)
    assert.equal(f.events.at(-1).phase, 'rolledBack')
    assert.equal(f.reads, 1)
    assert.doesNotMatch(JSON.stringify(f.events), /secret/)
  }
  const missing = fixture(t, null, { actions: {} })
  assert.equal(await missing.save('Draft'), false)
  assert.match(missing.snap().status.save.error, /No handler for catalog.rename/)
})

test('hot reload retains an unsent draft, drops tentative values, and cancels abandoned work', async (t) => {
  const { owner, save, calls, options, events } = fixture(t, null, {}, 'live')
  const task = save('Unconfirmed')
  const replacement = createLivePreview({}, client, options, owner)
  t.after(() => replacement.dispose())
  owner.dispose()
  assert.equal(calls[0].ctx.signal.aborted, true)
  assert.equal(await task, false)
  calls[0].resolve(ok('Late'))
  await tick()
  assert.deepEqual(replacement.m.getSnapshot().state, { title: initial, draft: 'Unconfirmed' })
  assert.deepEqual(replacement.m.getSnapshot().status.save, { pending: false, error: null })
  assert.equal(events.length, 1)
})

test('history restores displayed edits and public errors with no read or write replay', async (t) => {
  const f = fixture(t, null, {}, 'debug'),
    { owner: d, calls, save } = f
  await tick()
  const a = save('One'),
    b = save('Two')
  assert.equal(d.history.busy, true)
  assert.throws(() => d.seek(0), /pending writes/)
  f.persist('Second')
  calls[1].resolve(ok('Second'))
  await b
  await tick()
  assert.throws(() => d.seek(0), /pending writes/)
  calls[0].resolve(fail('Too late'))
  await a
  const c = save('x')
  calls[2].resolve(fail('Enter a title'))
  await c
  await tick()
  const checkpoints = d.history.steps.filter((x) => x.mutation)
  assert.deepEqual(
    checkpoints.map((x) => x.mutation.phase),
    ['optimistic', 'optimistic', 'confirmed', 'ignored', 'optimistic', 'rolledBack']
  )
  const reads = f.reads
  const rewind = (id) => d.seek(checkpoints[id].id).m.getSnapshot()
  const first = rewind(0)
  assert.equal(first.state.title, 'One')
  assert.equal(first.resources.saved.value.values[0], initial)
  assert.equal(first.status.save.pending, false)
  assert.equal(rewind(2).state.title, 'Second')
  const latest = rewind(5)
  assert.equal(latest.state.title, 'Second')
  assert.equal(latest.status.save.error, 'Enter a title')
  await tick()
  assert.equal(f.reads, reads)
  assert.equal(calls.length, 3)
  rewind(1)
  d.session.m.bind('draft', 'Fork')
  const fork = d.session.m.dispatch('save')
  assert.equal(calls[3].ctx.id, 4)
  calls[3].resolve(ok('Fork'))
  await fork
  assert.equal(d.history.branches.length, 2)
})

test('the server validates arguments before policy and only accepts explicit authorization', async () => {
  const seen = [],
    writes = [],
    args = { id: 2, title: '  Drift  ' },
    allowed = { canEdit: true }
  const actions = {
    [key]: (input, { context }) => {
      writes.push([input, context])
      return input.title.trim()
    }
  }
  const execute = createServerActions(ir, {
    authorize: async (request, context) => {
      seen.push([request, context])
      return context?.canEdit
    },
    actions
  })
  assert.deepEqual(await execute('api.title', { id: 2 }, allowed), fail('Unknown action'))
  assert.deepEqual(await execute('toString', {}, allowed), fail('Unknown action'))
  for (const invalid of [
    undefined,
    [],
    4,
    null,
    {},
    { ...args, id: '2' },
    { ...args, id: 2.2 },
    { ...args, extra: true },
    { ...args, canEdit: true },
    Object.create(args),
    { title: 3, id: 2 }
  ]) {
    assert.deepEqual(await execute(key, invalid, allowed), fail('Invalid action input'))
  }
  assert.deepEqual(seen, [])
  for (const permission of [undefined, false, 1, 'true', {}]) {
    assert.deepEqual(await execute(key, args, { canEdit: permission }), fail('Not authorized'))
  }
  assert.deepEqual(
    await createServerActions(ir, { actions })(key, args, allowed),
    fail('Not authorized')
  )
  assert.deepEqual(
    await createServerActions(ir, { authorize: () => true })(key, args, allowed),
    fail('Unknown action')
  )
  assert.deepEqual(writes, [])
  assert.deepEqual(await execute(key, args, allowed), ok('Drift'))
  assert.equal(writes.length, 1)
  const [request, context] = seen.at(-1)
  assert.equal(context, allowed)
  assert.equal(writes[0][1], context)
  assert.equal(request.args, writes[0][0])
  assert.notEqual(request.args, args)
  assert.ok(Object.isFrozen(request.args))
  assert.deepEqual(request, { name: key, args })
})

test('only an explicit public rejection crosses the server boundary', async () => {
  const invoke = async (fn, authorize = () => true) => {
    let logs = []
    const execute = createServerActions(client, {
      authorize,
      actions: { [key]: fn },
      onError: (e, meta) => {
        logs.push(meta)
        throw Error('private logging error')
      }
    })
    const reply = await execute(key, { id: 2, title: 'title' })
    return { logs, reply }
  }
  const crash = () => {
    throw Error('private')
  }
  for (const r of [
    await invoke(crash),
    await invoke(() => 3),
    await invoke(() => null),
    await invoke(() => '', crash),
    await invoke(() => {
      throw { message: 'private' }
    })
  ]) {
    assert.deepEqual(r, { reply: fail('Action failed'), logs: [{ name: key }] })
  }
  const long = await invoke(async (args, { reject }) => reject('x'.repeat(300)))
  assert.deepEqual(long, { reply: fail('x'.repeat(256)), logs: [] })
})

test('generated RSC files separate read, transport and host capabilities', () => {
  const files = emitRSC(ir)
  const manifest = JSON.parse(files['frame-manifest.json'])
  assert.deepEqual(manifest.client.actions, [key])
  assert.deepEqual(manifest.client.sources, ['api.title'])
  assert.match(files['Frame.server.mjs'], /export function bindActions/)
  assert.match(files['Frame.client.mjs'], /catalog\.rename/)
  assert.doesNotMatch(files['Frame.client.mjs'], /bindActions|authorize|createServerActions/)
  assert.match(files['Frame.server.d.mts'], /ActionHost<Context>/)
  assert.doesNotMatch(files['Frame.client.d.mts'], /ActionHost|authorize/)
  assert.match(files['Frame.client.d.mts'], /onMutation\?\(event: MutationEvent\)/)
  assert.match(
    files['Frame.client.d.mts'],
    /"catalog\.rename": \{ readonly id: number, readonly title: string \}/
  )
})

test('the playground runs the real Frame dispatcher with a controllable local host', async (t) => {
  const lab = mutationLab(ir, createServerActions, () => {})
  t.after(() => lab.close())
  const { m, snap, save } = fixture(t, null, {
    sources: { 'api.title': () => lab.title },
    actions: { [key]: lab.rename },
    onMutation: lab.track
  })
  await tick()
  const observed = []
  await lab.race(m, async () => {
    observed.push([snap().state.title, lab.title])
  })
  assert.deepEqual(observed, [
    ['Harbor lights', initial],
    ['Moonlit bay', initial],
    ['Moonlit bay', 'Moonlit bay']
  ])
  assert.deepEqual(
    lab.rows.map((r) => r.phase),
    ['confirmed', 'ignored']
  )
  await tick()
  assert.equal(snap().resources.saved.value.values[0], lab.title)
  assert.equal(snap().state.title, 'Moonlit bay')
  lab.change('hold', true)
  const first = save('One'),
    second = save('Two   words')
  await lab.rows[0].finish(true)
  await second
  await lab.rows[1].finish(true)
  await first
  assert.equal(lab.title, 'Two words')
  assert.equal(snap().state.title, lab.title)
  assert.equal(lab.rows[1].phase, 'ignored')
  for (const [draft, reason] of [
    ['x', 'Use 2 to 40 characters.'],
    ['Readonly', 'Not authorized']
  ]) {
    lab.change('readOnly', draft === 'Readonly')
    const task = save(draft)
    await lab.rows[0].finish(true)
    await task
    assert.equal(lab.rows[0].phase, 'rolledBack')
    assert.equal(snap().status.save.error, reason)
    assert.equal(snap().state.title, 'Two words')
  }
})

test('a standalone build diagnoses a missing host while React accepts the same write contract', () => {
  const app = compile(
    source.split('server component Page')[0].replace('initial: String)', 'initial: String = "Start")')
  )
  assert.throws(() => emitHTML(app), { code: 'E1207' })
  assert.match(emitReactClient(app), /catalog\.rename/)
  const noWrites = compile('server action unused(v:String)->String component Main(){view{Title("Hi")}}')
  assert.doesNotMatch(emitHTML(noWrites), /"name":"unused"/)
})
