import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import {
  compile,
  mount,
  complete,
  diagnostics,
  createDebugSession,
  createLivePreview,
  jsonSource,
  findPresets
} from '../src/index.mjs'
import { emitC } from '../src/native.mjs'
import { emitHTML, emitReact } from '../src/web.mjs'
const catalog = readFileSync(new URL('../examples/Search.frame', import.meta.url), 'utf8')
const sample = `
  source api.search(query: String) -> List<String>
  component Search(){
    state q = "a"
    state unrelated = 1
    let key = lower(trim(q))
    resource hits = api.search(key).debounce(300ms).latest()
    let total = match hits {
      Loading => -1
      Failed(message) => -2
      Ready(items) => count(items)
    }
    view {
      TextField("Search",bind q)
      match hits {
        Loading => Spinner()
        Failed(message) => { ErrorText(message) Button("Retry",onPress:hits.retry) }
        Ready(items) => { for item in items key item { Text(item) } }
      }
    }
  }
`
const ir = compile(sample)
const flush = () => new Promise((resolve) => setImmediate(resolve))
function fixture() {
  const pending = [],
    events = [],
    timers = new Map()
  let now = 0,
    id = 0
  const resourceClock = {
    setTimeout(fn, ms) {
      timers.set(++id, { fn, at: now + ms })
      return id
    },
    clearTimeout(id) {
      timers.delete(id)
    }
  }
  function tick(ms) {
    now += ms
    for (const [id, t] of [...timers]) if (t.at <= now && timers.delete(id)) t.fn()
  }
  const read = (args, ctx) =>
    new Promise((resolve, reject) => pending.push({ args, ...ctx, resolve, reject }))
  const options = { resourceClock, sources: { 'api.search': read }, onResource: (e) => events.push(e) }
  return { tick, options, pending, timers, events }
}
const result = (m) => m.getSnapshot().derived.hits
test('a resource has checked payload type, time units, policy and JSON-safe IR', () => {
  const d = JSON.parse(JSON.stringify(ir)).components[0].fields.find((x) => x.k === 'resource')
  assert.equal(d.type, 'Resource<List<String>>')
  assert.equal(d.policy, 'latest')
  assert.equal(d.debounce, 300)
  assert.equal(d.value.args[0].name, 'query')
  assert.equal(ir.version, 4)
  assert.throws(() => emitC(ir), { code: 'N0101' })
})
test('debouncing, unchanged normalized inputs and unrelated edits', async () => {
  const h = fixture(),
    m = mount(ir, h.options)
  assert.equal(result(m).tag, 'Loading')
  assert.deepEqual(m.getSnapshot().metrics.hits.reads, ['key'])
  h.tick(270)
  m.bind('q', 'b')
  h.tick(200)
  m.bind('q', ' B ')
  m.bind('unrelated', 5)
  h.tick(99)
  assert.equal(h.pending.length, 0)
  h.tick(1)
  assert.equal(h.pending.length, 1)
  const [r] = h.pending
  assert.deepEqual(r.args, { query: 'b' })
  r.resolve(['ok'])
  await flush()
  assert.equal(m.getSnapshot().derived.total, 1)
  m.bind('q', 'B')
  h.tick(1000)
  assert.equal(h.pending.length, 1)
  assert.equal(result(m).tag, 'Ready')
  assert.equal(r.signal.aborted, false)
  m.dispose()
})
test('A → B → A skips stale successful replies and failures even when abort is ignored', async () => {
  const h = fixture(),
    m = mount(ir, h.options)
  h.tick(300)
  m.bind('q', 'b')
  assert.equal(h.pending[0].signal.aborted, true)
  h.tick(300)
  m.bind('q', 'a')
  h.tick(300)
  const [a, b, fresh] = h.pending
  assert.equal(b.signal.aborted, true)
  assert.notEqual(a.id, fresh.id)
  fresh.resolve(['fresh'])
  await flush()
  const last = m.getSnapshot()
  a.resolve(['old'])
  b.reject(Error('late failure'))
  await flush()
  assert.deepEqual(result(m).values, [['fresh']])
  assert.equal(m.getSnapshot(), last)
  assert.equal(h.events.filter((e) => e.phase === 'ignored').length, 2)
  m.dispose()
})
test('retry from the view bypasses debounce and only an active generation can complete', async () => {
  const h = fixture(),
    m = mount(ir, h.options)
  h.tick(300)
  h.pending[0].reject(Error('offline'))
  await flush()
  assert.deepEqual(result(m), { tag: 'Failed', values: ['offline'] })
  assert.equal(m.getSnapshot().derived.total, -2)
  const action = m.getSnapshot().view.at(-1).args.onPress
  action()
  assert.equal(m.getSnapshot().derived.total, -1)
  h.tick(0)
  m.retry('hits')
  h.tick(0)
  assert.equal(h.pending[1].signal.aborted, true)
  h.pending[2].resolve([])
  await flush()
  assert.equal(m.getSnapshot().derived.total, 0)
  m.dispose()
})
test('no adapter, malformed data and synchronous provider throws take the failure arm', async () => {
  for (const [read, pattern] of [
    [null, /No host/],
    [() => [false], /invalid data.*List<String>/],
    [
      () => {
        throw Error('lost connection')
      },
      /lost connection/
    ]
  ]) {
    const h = fixture(),
      m = mount(ir, { ...h.options, sources: { 'api.search': read } })
    h.tick(300)
    await flush()
    assert.equal(result(m).tag, 'Failed')
    assert.match(result(m).values[0], pattern)
    m.dispose()
  }
})
test('invalid keys returned by a source enter Failed without installing the invalid view', async () => {
  const h = fixture(),
    m = mount(ir, h.options)
  h.tick(300)
  h.pending[0].resolve(['duplicate', 'duplicate'])
  await flush()
  assert.equal(result(m).tag, 'Failed')
  assert.match(result(m).values[0], /Duplicate list key/)
  assert.ok(m.getSnapshot().view.some((x) => x.kind === 'ErrorText'))
  m.dispose()
})
test('typed replies are normalized and isolated from later mutation', async () => {
  const h = fixture(),
    m = mount(compile(catalog), h.options)
  h.tick(300)
  const rows = findPresets({ query: 'OCEAN' })
  h.pending[0].resolve(rows)
  await flush()
  rows[0].title = 'mutated'
  const got = m.getSnapshot().derived.results.values[0]
  assert.equal(got[0].title, 'Tidal glass')
  assert.equal(got.length, 2)
  assert.ok(Object.isFrozen(got[0]))
  assert.ok(m.getSnapshot().view.some((x) => x.kind === 'Column'))
  m.retry('results')
  h.tick(0)
  h.pending[1].resolve([{ ...rows[1], ink: 'red' }])
  await flush()
  assert.equal(m.getSnapshot().derived.results.tag, 'Failed')
  m.dispose()
})
test('disposal cancels timers and in-flight work, late replies cannot notify the disposed view', async () => {
  const h = fixture()
  const a = mount(ir, h.options)
  a.dispose()
  h.tick(400)
  assert.equal(h.pending.length, 0)
  const b = mount(ir, h.options)
  h.tick(300)
  const old = b.getSnapshot()
  b.dispose()
  assert.ok(h.pending[0].signal.aborted)
  h.pending[0].resolve(['late'])
  await flush()
  assert.equal(b.getSnapshot(), old)
  assert.equal(h.timers.size, 0)
})
test('failed state commit leaves an already valid request in flight', async () => {
  const h = fixture(),
    m = mount(
      compile(
        sample
          .replace('view {', 'view { Text("{5 / unrelated}")')
          .replace('state q =', 'action breakView(){edit{ q = "b" unrelated = 0 }} state q =')
      ),
      h.options
    )
  h.tick(300)
  await assert.rejects(m.dispatch('breakView'), /Division by zero/)
  assert.equal(h.pending[0].signal.aborted, false)
  h.pending[0].resolve(['unchanged'])
  await flush()
  assert.equal(m.getSnapshot().state.q, 'a')
  assert.equal(result(m).tag, 'Ready')
  m.dispose()
})
test('candidate previews do not start requests before every child validates', () => {
  const h = fixture()
  const program = compile(
    'component Crash(){state n=0 view{Text("{1/n}")}}\n' + sample.replace('view {', 'view { Crash()')
  )
  assert.throws(() => createLivePreview({}, program, h.options), /Division by zero/)
  assert.equal(h.timers.size, 0)
})
test('new build preserves compatible input, refetches once and retires the old callback', async () => {
  const h = fixture(),
    old = createLivePreview({}, ir, h.options)
  old.m.bind('q', 'new')
  h.tick(300)
  const newer = createLivePreview({}, compile(sample.replace('300ms', '120ms')), h.options, old)
  old.dispose()
  assert.equal(h.pending[0].signal.aborted, true)
  h.tick(120)
  assert.equal(h.pending[1].args.query, 'new')
  h.pending[0].resolve(['old'])
  h.pending[1].resolve(['current'])
  await flush()
  assert.deepEqual(result(newer.m).values, [['current']])
  newer.dispose()
})
test('independent sources use named arguments, props and computed keys, with no unnecessary refetch', async () => {
  const src = `source api.search(query:String,page:Int)->List<String>
  component A(prefix:String="hi"){
    state page=0
    resource first=api.search(page:page,query:prefix)
    resource second=api.search("fixed",1)
    view{}
  }`
  const h = fixture(),
    m = mount(compile(src), h.options)
  h.tick(0)
  assert.deepEqual(
    h.pending.map((p) => p.args),
    [
      { query: 'hi', page: 0 },
      { query: 'fixed', page: 1 }
    ]
  )
  m.setProps({ prefix: 'hello' })
  h.tick(0)
  assert.equal(h.pending.length, 3)
  assert.equal(h.pending[1].signal.aborted, false)
  h.pending[1].resolve(['two'])
  h.pending[2].resolve(['one'])
  await flush()
  assert.equal(m.getSnapshot().derived.second.values[0][0], 'two')
  assert.equal(m.getSnapshot().derived.first.values[0][0], 'one')
  m.dispose()
})
test('snapshots rewind to Loading or Ready without I/O, allow explicit retry and retain both branches', async () => {
  const h = fixture(),
    d = createDebugSession({}, ir, h.options)
  h.tick(300)
  h.pending[0].resolve(['first'])
  await flush()
  const original = d.history.steps.at(-1).id
  d.session.m.bind('q', 'b')
  h.tick(300)
  assert.equal(d.history.busy, false)
  const pendingStep = d.history.steps.at(-1).id
  d.seek(original)
  assert.equal(h.pending[1].signal.aborted, true)
  assert.deepEqual(result(d.session.m).values, [['first']])
  d.seek(pendingStep)
  assert.equal(d.session.m.getSnapshot().resources.hits.paused, true)
  h.tick(5000)
  assert.equal(h.pending.length, 2)
  d.seek(0)
  d.session.m.retry('hits')
  h.tick(0)
  h.pending[2].resolve(['branch'])
  h.pending[1].resolve(['stale'])
  await flush()
  assert.equal(d.history.branch, 1)
  assert.equal(d.history.steps.at(-1).kind, 'resource')
  const tip = d.history.steps.at(-1).id
  assert.deepEqual(result(d.session.m).values, [['branch']])
  d.seek(original, 0)
  assert.deepEqual(result(d.session.m).values, [['first']])
  d.seek(tip, 1)
  h.tick(500)
  assert.equal(h.pending.length, 3)
  assert.deepEqual(result(d.session.m).values, [['branch']])
  d.dispose()
})
test('resource-only children participate in checkpoints without any state fields', async () => {
  const h = fixture()
  const code = `source api.search(query:String)->String
    component Detail(){ resource title = api.search("detail") view{ match title {
      Ready(t)=>Title(t) Loading=>Spinner() Failed(e)=>ErrorText(e) } } }
    component Root(){view{ Detail() }}`
  const d = createDebugSession({}, compile(code), h.options)
  h.tick(0)
  h.pending[0].resolve('Chapter one')
  await flush()
  d.seek(0)
  d.seek(1)
  h.tick(1000)
  assert.equal([...d.session.active.values()][1].getSnapshot().view[0].args.text, 'Chapter one')
  assert.equal(h.pending.length, 1)
  d.dispose()
})

test('a real loopback HTTP read encodes a query, preserves existing arguments, and reaches the checked view', async (t) => {
  const calls = []
  const server = createServer((req, res) => {
    calls.push({ url: req.url, method: req.method, accept: req.headers.accept })
    const q = new URL(req.url, 'http://localhost').searchParams.get('query')
    if (q === 'fail') {
      res.writeHead(503)
      return res.end('Unavailable')
    }
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify([q]))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    server.closeAllConnections()
    server.close()
  })
  const endpoint = 'http://127.0.0.1:' + server.address().port + '/items?app=frame'
  const h = fixture(),
    m = mount(ir, { ...h.options, sources: { 'api.search': jsonSource(endpoint) } })
  t.after(() => m.dispose())
  const settled = () =>
    new Promise((resolve) => {
      const off = m.subscribe(() => {
        if (result(m).tag !== 'Loading') {
          off()
          resolve()
        }
      })
    })
  m.bind('q', ' Blue & Green 🎨 ')
  let done = settled()
  h.tick(300)
  await done
  assert.equal(result(m).tag, 'Ready')
  assert.equal(m.getSnapshot().view[1].args.text, 'blue & green 🎨')
  assert.deepEqual(calls[0], {
    url: '/items?app=frame&query=blue+%26+green+%F0%9F%8E%A8',
    method: 'GET',
    accept: 'application/json'
  })
  m.bind('q', 'fail')
  done = settled()
  h.tick(300)
  await done
  assert.equal(result(m).tag, 'Failed')
  assert.match(result(m).values[0], /HTTP 503/)
})
test('the HTTP adapter passes the signal and refuses non-HTTP endpoints or nested GET parameters', async () => {
  const { signal } = new AbortController()
  const read = jsonSource('https://example.invalid/search', {
    fetch: (_, init) => {
      assert.equal(init.signal, signal)
      return { ok: true, json: async () => ['result'] }
    }
  })
  assert.deepEqual(await read({ query: 'ok' }, { signal }), ['result'])
  await assert.rejects(read({ items: [] }, { signal }), /scalar/)
  await assert.rejects(jsonSource('file:///demo')({}, { signal }), /HTTP/)
})
test('the compiler suggests qualified providers, retry, match arms, nested payload fields and modifiers', () => {
  const typed = compile(catalog)
  for (const [old, part, want] of [
    ['api.search(trim', 'api.^(trim', 'search'],
    ['results.retry', 'results.^', 'retry'],
    ['item.title', 'item.^', 'title'],
    ['.latest()', '.^', 'latest'],
    ['Ready(items) => {', 'Rea^', 'Ready'],
    ['resource results', 'res^ results', 'resource'],
    ['Spinner("Searching', 'Spin^("Searching', 'Spinner']
  ]) {
    const s = catalog.replace(old, part)
    const c = complete(s.replace('^', ''), s.indexOf('^'), { ir: typed, explicit: true })
    assert.ok(
      c.items.some((x) => x.name === want),
      want
    )
  }
})
test('search builds as self-contained HTML and a host-configurable React module', () => {
  const ir = compile(catalog)
  const html = emitHTML(ir),
    react = emitReact(ir)
  assert.match(html, /searchPresets/)
  assert.match(html, /Trail library/)
  assert.match(react, /export \{jsonSource\}/)
  assert.match(react, /export function configure/)
  assert.doesNotMatch(html, /<script src=/)
})
for (const [description, code, make] of [
  ['missing failure arm', 'E0604', () => sample.replace('Failed(message) => -2', '')],
  ['extra loading payload', 'E0603', () => sample.replace('Loading => -1', 'Loading(x) => -1')],
  ['using a result as text', 'E0301', () => sample.replace('Text(item)', 'Text(items)')],
  ['incorrect parameter type', 'E0301', () => sample.replace('api.search(key)', 'api.search(1)')],
  ['missing parameter', 'E0302', () => sample.replace('api.search(key)', 'api.search()')],
  ['unknown provider', 'E0703', () => sample.replace('api.search(key)', 'api.other(key)')],
  [
    'undeclared source call in a let',
    'E0703',
    () => sample.replace('let total =', 'let unexpected = api.search(q) let total =')
  ],
  ['using a bare duration', 'E0701', () => sample.replace('300ms', '300')],
  ['negative duration', 'E0701', () => sample.replace('300ms', '-3ms')],
  ['unbounded duration', 'E0701', () => sample.replace('300ms', '2147483648ms')],
  ['duplicate modifiers', 'E0701', () => sample.replace('.latest()', '.latest().latest()')],
  ['unsupported policies', 'E0701', () => sample.replace('.latest()', '.first()')],
  ['invalid access', 'E0704', () => sample.replace('onPress:hits.retry', 'onPress:hits.reload')],
  [
    'retaining a retry as a value',
    'E0704',
    () => sample.replace('let total =', 'let f=hits.retry let total =')
  ],
  ['non-data result', 'E0311', () => sample.replace('-> List<String>', '-> (Int) -> Int')],
  ['non-data source input', 'E0203', () => sample.replace('query: String', 'query: Action')],
  ['duplicate provider', 'E0201', () => 'source api.search(query:String) -> Int ' + sample],
  ['resource inside a model', 'E0702', () => 'model M(){ resource r=api.search("a") } ' + sample],
  [
    'using a resource in edit',
    'E0410',
    () =>
      sample.replace(
        'let total =',
        'action go(){edit{ unrelated=match hits { Loading=>1 Ready(xs)=>2 Failed(e)=>3 } }} let total ='
      )
  ],
  [
    'ambiguous reads after await',
    'E0521',
    () =>
      sample.replace(
        'let total =',
        'single action go(){ try await store.write(q) let late=hits } let total ='
      )
  ]
]) {
  test('checker rejects ' + description, () => {
    const src = make()
    assert.throws(() => compile(src), { code })
    assert.equal(diagnostics(src)[0].code, code)
  })
}
