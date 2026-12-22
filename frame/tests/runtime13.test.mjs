import test from 'node:test'
import assert from 'node:assert/strict'
import { compile } from '../src/check.mjs'
import { runTests } from '../src/testing.mjs'

const run = (program, steps, opts) =>
  runTests('import "./App.frame"\ntest "demo" {\n' + steps + '\n}', compile(program), opts)
async function pass(...args) {
  const result = await run(...args)
  assert.equal(result.failed, 0, result.results[0]?.error?.message)
  return result.results[0]
}
const counter = `component Count(n:Int=2) {
  state count=n
  action inc(){ edit {count+=1} }
  view { Title("Count {count}") Button("Add",onPress:inc,enabled:count<4) }
}`
const read = `source api.find(q:String)->String
component Search(){
 state query="a"
 resource hits=api.find(query).debounce(200ms).latest()
 view { TextField("Query",bind query)
   match hits { Loading=>Spinner() Ready(v)=>Title(v) Failed(reason)=>ErrorText(reason) } }
}`
const write = `server action send(name:String)->String
component Editor(){
 state title="Start"
 state draft=""
 action save(){ optimistic{title=draft}
 let saved=try await send(draft)
 edit{title=saved} }
 view {Title(title) TextField("Title",bind draft) Button("Save",onPress:save)
 if let message=save.error{ErrorText(message)}}
}`
test('failed assertions report expected and actual, then the next case starts clean', async () => {
  const source = `import "./App.frame"
 test "first" {
   mount Count()
   press "Add"
   expect Title("Count 8")
 }
 test "other" { mount Count() expect Title("Count 2") expect state.count == 2 }`
  const out = await runTests(source, compile(counter))
  assert.equal(out.passed, 1)
  assert.equal(out.failed, 1)
  const [bad, ok] = out.results
  assert.equal(bad.error.location(source).line, 5)
  assert.equal(bad.error.at, source.indexOf('expect'))
  assert.match(bad.error.message, /Expected Title\("Count 8"\), found Title\("Count 3"\)/)
  assert.equal(ok.assertions, 2)
  assert.ok(!ok.steps)
})
test('the component test host checks widget state and blocks disabled presses', async () => {
  await pass(
    counter,
    'mount Count(3) expect enabled Button("Add") press "Add" expect state.count == 4 expect disabled Button("Add")'
  )
  const f = await run(counter, 'mount Count(4) press "Add" expect Title()')
  assert.equal(f.failed, 1)
  assert.match(f.results[0].error.message, /disabled Button/)
})
test('ambiguous controls never silently choose a target', async () => {
  const multi = counter.replace('Title("Count {count}")', 'Button("Add",onPress:inc)')
  const f = await run(multi, 'mount Count() press "Add" expect Button()')
  assert.match(f.results[0].error.message, /found 2/)
})
test('virtual time steps through debounce cancellation and a late provider result', async () => {
  const one = await pass(
    read,
    `mount Search()
   expect Spinner("Loading…")
   advance 199ms
   expect calls api.find == 0
   enter "b" into "Query"
   advance 1ms
   expect calls api.find == 0
   advance 199ms
   let old = take api.find("b")
   enter "c" into "Query"
   advance 200ms
   let latest = take api.find("c")
   resolve latest with "New"
   resolve old with "Stale"
   expect Title("New")
   expect absent Title("Stale")
   expect calls api.find == 2`,
    { trace: true }
  )
  assert.equal(one.elapsed, 599)
  assert.equal(one.steps.at(-1).widgets.find((x) => x.kind === 'Title').label, 'New')
})
test('virtual time advances cache freshness without sleeping or sharing a prior test cache', async () => {
  const cached = read.replace('.debounce(200ms)', '.cacheFor(2h).staleAfter(1h)')
  const suite = `import "./App.frame"
 test "first" {
 mount Search()
 let a=take api.find("a") resolve a with "A"
 enter "b" into "Query"
 let b=take api.find("b") resolve b with "B"
 advance 3599999ms
 enter "a" into "Query"
 expect Title("A")
 expect calls api.find == 2
 advance 1ms
 enter "b" into "Query"
 expect Title("B")
 let refresh=take api.find("b")
 resolve refresh with "B2"
 expect Title("B2")
 }
 test "fresh" {mount Search() expect Spinner() let a=take api.find("a") reject a with "Oops" expect ErrorText("Oops")}`
  const out = await runTests(suite, compile(cached))
  assert.equal(out.failed, 0, out.results.find((r) => r.error)?.error?.message)
  assert.deepEqual(
    out.results.map((t) => t.elapsed),
    [3600000, 0]
  )
})
test('a pending request fails a test, including a captured but unreleased call', async () => {
  for (const suffix of ['', 'let job=take api.find("a")']) {
    const r = await run(read, 'mount Search() advance 1s expect Spinner() ' + suffix)
    assert.equal(r.results[0].error.code, 'R1304')
  }
  const f = await run(read, 'mount Search() advance 200ms let h=take api.find("bad") expect Title()')
  assert.equal(f.results[0].error.code, 'R1303')
  assert.match(f.results[0].error.message, /"bad".*"a"/)
})
test('concurrent writes preserve public state and traces report ignored replies', async () => {
  const details = await pass(
    write,
    `mount Editor()
 enter "A" into "Title" press "Save" let first=take send("A")
 enter "B" into "Title" press "Save" let second=take send("B")
 resolve second with "New B" expect save.pending == true
 advance 5s reject first with "Old"
 expect Title("New B") expect save.pending == false
 expect save.error == none expect absent ErrorText()`,
    { trace: true }
  )
  assert.deepEqual(
    details.steps.flatMap((x) => x.mutations.map((m) => m.phase)),
    ['optimistic', 'optimistic', 'confirmed', 'ignored']
  )
  assert.equal(details.elapsed, 5000)
})
test('a rejection can restore an earlier proposal without losing the draft', async () => {
  await pass(
    write,
    `mount Editor()
 enter "A" into "Title" press "Save" let a=take send("A")
 enter "B" into "Title" press "Save" let b=take send("B")
 reject b with "No" expect Title("A") expect ErrorText("No")
 reject a with "Also no" expect Title("Start") expect save.error == "No" expect state.draft == "B"`
  )
})
test('nested actions through a slot and a forwarded binding reach the owning component', async () => {
  const code = `component Shell(children:View) {view{Row{slot children}}}
 component Field(text:Binding<String>,save:Action) {view{TextField("Shared",bind text) Button("Copy",onPress:save)}}
 component Main(){
 state draft="one" state title=""
 action submit(){edit{title=draft}}
 view{ Shell(){Field(bind draft,submit)} Title(title)}
 }`
  await pass(
    code,
    'mount Main() enter "two" into "Shared" press "Copy" expect Title("two") expect state.draft == "two"'
  )
})
test('child identity survives unrelated updates and resets after removal', async () => {
  const app =
    counter +
    ` component Page(){
 state visible=true state n=0
 action toggleIt(){edit{visible=!visible}}
 action add(){edit{n+=1}}
 view {Button("Visibility",onPress:toggleIt) Button("Outer",onPress:add) if visible {Count()} Text("{n}")}
 }`
  await pass(
    app,
    `mount Page() press "Add" press "Outer" expect Title("Count 3")
 press "Visibility" expect absent Title() press "Visibility" expect Title("Count 2")`
  )
})
test('unhandled runtime errors go to the triggering instruction, including rejected async dispatch', async () => {
  const code = counter.replace('count+=1', 'count=10 / (count - 2)')
  const f = await run(code, 'mount Count() press "Add" expect Title()')
  assert.equal(f.failed, 1)
  assert.match(f.results[0].error.message, /Division by zero/)
})
test('the runner never mutates the supplied program and allows cancellation', async () => {
  const ir = compile(counter),
    copy = JSON.stringify(ir)
  const source = 'import "./C.frame" test "a" {mount Count() press "Add" expect Title("Count 3")}'
  await runTests(source, ir)
  assert.equal(JSON.stringify(ir), copy)
  const control = new AbortController()
  const task = runTests(source, ir, { signal: control.signal })
  control.abort()
  await assert.rejects(task, /cancelled/)
})

test('a recorded view keeps earlier fields and labels without retaining callbacks, bindings or the live tree', async () => {
  const result = await pass(
    `component Field(value: Binding<String>) {
  view { TextField("Field", bind value) Title(value) }
 }
 component App(){
  state name = "Ink"
  action reset() { edit { name = "Ink" } }
  view { Field(bind name) Button("Reset",onPress:reset) }
 }`,
    'mount App() enter "Stone" into "Field" expect Title("Stone") press "Reset" expect Title("Ink")',
    { trace: true }
  )
  const frames = structuredClone(result.steps)
    .filter((s) => s.view)
    .map((s) => s.view)
  assert.deepEqual(
    frames.map((v) => v[0].children[1].args.text),
    ['Ink', 'Stone', 'Ink']
  )
  assert.deepEqual(frames[1][0].children[0].args.value, { value: 'Stone' })
  assert.equal(frames[1][1].args.onPress, undefined)
})
