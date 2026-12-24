import test from 'node:test'
import assert from 'node:assert/strict'
import { compile, mount } from '../src/index.mjs'
import { emitReact } from '../src/web.mjs'
import { formatFrame } from '../src/format.mjs'

const wrap = (action, more = '') =>
  `component A() {\nstate n = 0\nstate pick: Int? = none\n${more}\naction go(x: Int) {\n${action}\n}\nview { Text("{n}") }\n}`
async function run(action, values, more) {
  const m = mount(compile(wrap(action, more)))
  const out = []
  for (const x of values) out.push([await m.dispatch('go', x), m.getSnapshot().state.n])
  m.dispose()
  return out
}
const failure = (action) => {
  try {
    compile(wrap(action))
  } catch (e) {
    return e.code + ' ' + e.message
  }
  return 'ok'
}

test('if, else if and else choose which edits run', async () => {
  const action = 'if x == 1 { edit { n = 1 } } else if x == 2 { edit { n = 2 } } else { edit { n = 3 } }'
  assert.deepEqual(await run(action, [1, 2, 9]), [
    [true, 1],
    [true, 2],
    [true, 3]
  ])
})

test('return stops an action before its later steps', async () => {
  assert.deepEqual(await run('if x == 0 { return }\nlet y = x * 2\nedit { n = y }', [0, 3]), [
    [false, 0],
    [true, 6]
  ])
  const nested = 'if x > 0 { if x > 5 { edit { n = 100 } return } edit { n += 1 } } edit { n += 10 }'
  assert.deepEqual(await run(nested, [6, 1, 0]), [
    [false, 100],
    [true, 111],
    [true, 121]
  ])
})

test('if let names a value inside the branch', async () => {
  const action = 'if let p = pick { edit { n = p pick = none } } else { edit { pick = x } }'
  assert.deepEqual(await run(action, [5, 0]), [
    [true, 0],
    [true, 5]
  ])
})

test('conditions read the values from the start of the action', async () => {
  assert.deepEqual(await run('edit { n += 1 }\nif n == 0 { edit { n += 10 } }', [0, 0]), [
    [true, 11],
    [true, 12]
  ])
})

test('invalid branches explain what to change', () => {
  assert.match(failure('return\nedit { n = 1 }'), /^E0415 .*after return/)
  assert.match(failure('if x { edit { n = 1 } }'), /^E0301 Expected Bool/)
  assert.match(failure('if x == 1 { let q = 1 }\nedit { n = q }'), /^E0202 Unknown name q/)
})

const server = (action, kind = 'single action') => `type Refusal = No
server action api.save(name: String) -> String throws Refusal
source api.find(name: String) -> Int
client component A() {
  state name = ""
  state saved = ""
  state hits = 0
  ${kind} go() {
${action}
  }
  view { Text(saved) TextField("Name", bind name) Button("Go", onPress: go, enabled: !go.pending) }
}`
const save =
  'let reply = try await api.save(name) recover { No => fail "Refused" }\nedit { saved = reply }'
async function call(source) {
  let calls = 0
  const m = mount(compile(source), {
    actions: { 'api.save': async ({ name }) => (calls++, { ok: true, value: name + '!' }) },
    sources: { 'api.find': async () => (calls++, 42) }
  })
  const skipped = await m.dispatch('go')
  assert.equal(m.getSnapshot().status.go.pending, false)
  assert.equal(calls, 0)
  m.bind('name', 'Al')
  const sent = await m.dispatch('go')
  const { state, status } = m.getSnapshot()
  assert.equal(calls, 1)
  assert.deepEqual(status.go, { pending: false, error: null })
  m.dispose()
  return { skipped, sent, state }
}

test('a check can skip a server write', async () => {
  for (const action of [
    `if name == "" { return }\n${save}`,
    `if name != "" { ${save} }`,
    `if name == "" { return } else { ${save} }`
  ])
    for (const kind of ['action', 'single action']) {
      const { skipped, sent, state } = await call(server(action, kind))
      assert.deepEqual([skipped, sent, state.saved], [false, true, 'Al!'])
      assert.match(emitReact(compile(server(action, kind))), /function createReactHost\(/)
    }
})

test('a latest action can return before or after its read', async () => {
  const action =
    'if name == "" { return }\nlet found = try await api.find(name)\nif found < LIMIT { return }\nedit { hits = found }'
  assert.equal((await call(server(action.replace('LIMIT', '10'), 'latest action'))).state.hits, 42)
  const late = await call(server(action.replace('LIMIT', '99'), 'latest action'))
  assert.deepEqual([late.sent, late.state.hits], [false, 0])
})

test('a server call cannot run from the middle of a branch', () => {
  assert.throws(
    () => compile(server(`if name != "" { ${save} }\nedit { hits = 1 }`)),
    /must be the last step/
  )
  assert.throws(
    () => compile(server(`if name == "" { edit { hits = 1 } } else { ${save} }`)),
    /cannot have an else/
  )
})

test('formatting keeps branches flat', () => {
  const source = `component A() {
    state n = 0

    action go() {
        if n > 3 {
            return
        }
        if n == 0 {
            edit {
                n = 1
            }
        } else {
            edit {
                n = 2
            }
        }
    }

    view {
        Text("{n}")
    }
}
`
  assert.equal(formatFrame(source), source)
})
