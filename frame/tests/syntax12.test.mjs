import test from 'node:test'
import assert from 'node:assert/strict'
import { parse, FrameError } from '../src/parser.mjs'
import { compile } from '../src/check.mjs'
import { splitProgram } from '../src/graph.mjs'
import { clientProgram } from '../src/target.mjs'
import {
  compileProject,
  createProjectCompiler,
  projectFileIR,
  projectLocation
} from '../src/project.mjs'

const read = 'source api.search(text:String)->List<String>'
const write = 'server action catalog.rename(id:Int,title:String)->String'
const call = 'try await catalog.rename(id,draft)'
const src = (steps, modifier = '', effects = '') => `
  ${write} invalidates api.search
  ${read}
  client component Editor(id:Int, initial:String) {
    state title=initial
    state draft=initial
    state dirty=false
    ${modifier} action save() ${effects} { ${steps} }
    view {
      Title(title)
      Button("Save",onPress:save)
      if save.pending {Spinner()}
      if let message=save.error {ErrorText(message)}
    }
  }`
const check = (source) => compile(source, { wasm: false })
const reject = (source, code, point) =>
  assert.throws(
    () => check(source),
    (error) =>
      error instanceof FrameError &&
      error.code === code &&
      (point === undefined || error.at === source.indexOf(point)),
    source
  )
const save = (source) => check(source).components.at(-1).actions[0]

test('server actions describe a public write signature and typed optimistic steps', () => {
  const text = src(`let next=draft.trim()
  optimistic {title=next dirty=true}
  let accepted=try await catalog.rename(title:next,id:id)
  edit {title=accepted dirty=false}`)
  const raw = parse(text)
  const ir = check(text)
  assert.equal(ir.version, 9)
  for (const tree of [raw, JSON.parse(JSON.stringify(ir))]) {
    const d = tree.sources[0]
    assert.equal(d.at, text.indexOf('server action'))
    assert.equal(d.mutation, true)
    assert.equal(d.name, 'catalog.rename')
    assert.equal(d.result, 'String')
    assert.deepEqual(d.invalidates, ['api.search'])
    assert.equal(Object.hasOwn(d, 'placement'), false)
    assert.equal(Object.hasOwn(tree.sources[1], 'mutation'), false)
  }
  const action = ir.components[0].actions[0]
  assert.deepEqual(action.effects, ['State', 'Server', 'Async', 'Fail'])
  assert.equal(action.single, false)
  assert.deepEqual(
    action.steps.map((s) => s.k),
    ['let', 'optimistic', 'await', 'edit']
  )
  const [capture, provisional, response, confirmed] = action.steps
  assert.equal(capture.value.target, 'builtin')
  assert.equal(provisional.changes[0].target.origin, 'state')
  assert.equal(provisional.changes[0].value.origin, 'local')
  assert.equal(response.name, 'accepted')
  assert.equal(response.type, 'String')
  assert.equal(response.value.type, 'String')
  assert.equal(response.value.target, 'mutation')
  assert.equal(response.value.at, text.indexOf('catalog.rename(title:'))
  assert.deepEqual(
    response.value.args.map((a) => [a.name, a.value.type]),
    [
      ['id', 'Int'],
      ['title', 'String']
    ]
  )
  assert.equal(confirmed.changes[0].value.origin, 'local')
  assert.equal(confirmed.changes[0].value.type, 'String')
})

test('server writes support single or overlapping dispatch, ignored results and optional edits', () => {
  for (const head of ['', 'single']) {
    const action = save(src(call, head, '!{Server, Async, Fail}'))
    assert.equal(action.single, head === 'single')
    assert.equal(Object.hasOwn(action.steps[0], 'name'), false)
    assert.deepEqual(action.effects, ['Server', 'Async', 'Fail'])
    for (const steps of [
      'optimistic{title=draft} ' + call,
      'let accepted=' + call + ' edit{title=accepted}',
      'optimistic{title=draft} ' + call + ' edit{dirty=true}',
      'let next=draft ' + call + ' edit{title=next}'
    ])
      assert.ok(save(src(steps, head, '!{State,Server,Async,Fail}')).effects.includes('State'))
  }
  assert.deepEqual(check(write + ' component Page(){view{}}').sources[0].invalidates, [])
})

test('mutation keywords are contextual and storage writes keep single dispatch semantics', () => {
  const old = check(`component Example() {
    state optimistic="a"
    let invalidates=optimistic
    single action save(){ let value=invalidates try await store.write(value) edit{optimistic="b"} }
    view{Text(invalidates)}
  }`)
  assert.equal(old.version, 4)
  assert.deepEqual(old.components[0].actions[0].effects, ['Storage', 'Async', 'Fail', 'State'])
  reject(src('try await store.write(title)'), 'E0501')
  reject(src('let response=try await store.write(title)', 'single'), 'E1205')
  reject(src('optimistic{title=draft} try await store.write(title)', 'single'), 'E1205')
  reject('client action wrong()->String component App(){view{}}', 'E1101')
})

test('mutation inputs and results support nested data and nominally checked fields', () => {
  const text = `record Change { id:Int, title:String }
  type Outcome<T> = Saved(T) | Denied(String)
  server action save.batch(rows:List<Change>)->Outcome<List<Change>>
  component Editor(){
    state changes:List<Change>=[]
    action submit(){
      let sent=[Change(1,"a")]
      let reply=try await save.batch(sent)
      edit {changes=match reply {Saved(items)=>items Denied(message)=>[]}}
    }
    view{}
  }`
  assert.equal(save(text).steps[1].type, 'Outcome<List<Change>>')
  reject(text.replace('save.batch(sent)', 'save.batch([1])'), 'E0301')
  reject(text.replace('Saved(items)=>items', 'Saved(items)=>1'), 'E0301')
  for (const type of [
    'Paths',
    'Binding<Int>',
    'Action',
    'Action<Int>',
    'View',
    'View?',
    'Style<Text>',
    '(Int) -> Int'
  ]) {
    reject(`server action send(v:${type})->String component A(){view{}}`, 'E1201', 'v:')
    reject(`server action send()->${type} component A(){view{}}`, 'E1201', 'server action')
  }
  reject('server action send()->List<Paths> component A(){view{}}', 'E0305')
  reject('server action send(v:List<(Int)->String>)->String component A(){view{}}', 'E0311')
})

test('the declaration validates each invalidation, including forward references and spelling offsets', () => {
  const text =
    write +
    ' invalidates api.search, api.names\n' +
    read +
    ' source api.names()->List<String> component A(){view{}}'
  const d = check(text).sources[0]
  assert.deepEqual(d.invalidates, ['api.search', 'api.names'])
  assert.equal(Object.hasOwn(d, 'invalidationSites'), false)
  reject(text.replace('api.names\n', 'api.nemes\n'), 'E1202', 'api.nemes')
  reject(text.replace('api.names\n', 'api.search\n'), 'E1202', 'api.search\n')
  reject(text.replace('api.names\n', 'catalog.rename\n'), 'E1202', 'catalog.rename\n')
  reject(text.replace('source api.names', 'server source api.names'), 'E1202', 'api.names\n')
  reject(text.replace('source api.names', 'server action api.names'), 'E1202', 'api.names\n')
  reject(text.replace('source api.names', 'source catalog.rename'), 'E0201')
})

test('only a direct try await in a client action can invoke the server write', () => {
  for (const expression of [
    'let s=catalog.rename(1,"a")',
    'state s=catalog.rename(1,"a")',
    'resource s=catalog.rename(1,"a").latest()',
    'action go(){let s=catalog.rename(1,"a")}',
    'let rows=map([1], n=>catalog.rename(n,"a"))'
  ])
    reject(`${write} component A(){${expression} view{}}`, 'E1203')
  reject(write + ' fn f()->String=catalog.rename(1,"a") component A(){view{}}', 'E1203')
  reject(write + ' server component A(){action go(){try await catalog.rename(1,"a")} view{}}', 'E1102')
  reject(src('try await api.search(draft)'), 'E1204', 'api.search(draft)')
  reject(src('try await catalog.renem(id,draft)'), 'E1204', 'catalog.renem')
  reject(src('try await catalog.rename(id,draft).trim()'), 'E1204')
  reject(src('try await draft'), 'E1204')
})

test('argument, result, capture and effect diagnostics use existing language checks', () => {
  reject(src('try await catalog.rename(draft,id)'), 'E0301')
  reject(src('try await catalog.rename(id)'), 'E0302')
  reject(src('try await catalog.rename(id,title:draft,title:draft)'), 'E0302')
  reject(src('let accepted=' + call + ' edit{dirty=accepted}'), 'E0301')
  reject(src('let title=' + call), 'E0201')
  reject(src('let accepted=' + call + ' edit{title=accepted.unknown}'), 'E0204')
  reject(src(call, '', '!{Storage,Async,Fail}'), 'E0413')
  reject(src(call, '', '!{Server,Async}'), 'E0413')
  reject(src('optimistic {title=draft} ' + call, '', '!{Server,Async,Fail}'), 'E0413')
  reject(src(call, '', '!{Server,Async,Fail,Server}'), 'E0413')
})

test('an action owns one mutation and at most one optimistic and reconciliation block', () => {
  const opt = 'optimistic {title=draft}',
    edit = 'edit {title=draft}'
  for (const steps of [
    opt,
    opt + ' ' + opt + ' ' + call,
    call + ' ' + opt,
    call + ' ' + call,
    edit + ' ' + call,
    call + ' ' + edit + ' ' + edit,
    opt + ' let x=title ' + call,
    call + ' let x=1',
    call + ' try await store.write(title)',
    'try await store.write(title) ' + call
  ]) {
    reject(src(steps, 'single'), 'E1205')
  }
})

test('both provisional and confirmed updates replace distinct local state fields', () => {
  for (const changes of [
    'title+=draft',
    'title=draft title=initial',
    'initial=title',
    'alias=title',
    'row.title=title',
    'bound=title'
  ]) {
    for (const steps of ['optimistic {' + changes + '} ' + call, call + ' edit {' + changes + '}']) {
      const text =
        'record RowData {title:String}\n' +
        src(steps)
          .replace('initial:String)', 'initial:String,bound:Binding<String>)')
          .replace(
            'state draft=initial',
            'state draft=initial state row=RowData(initial) let alias=draft'
          )
      reject(text, 'E1206')
    }
  }
  reject(src('optimistic{title=true} ' + call), 'E0301')
  reject(
    src('optimistic{title=alias} ' + call).replace(
      'state dirty=false',
      'state dirty=false let alias=draft'
    ),
    'E0410'
  )
})

test('graph retains called mutation contracts and their data, dropping unrelated or private names', () => {
  const text = `record Change { id:Int, title:String }
    type Outcome<T> = Saved(T) | Denied(String)
    server source db.secret()->String
    source api.results()->Int
    server action api.save(change:Change)->Outcome<Change> invalidates api.results
    server action api.unused()->Int
    component Card(label:String){
      state name=label
      action submit(){
        let result=try await api.save(Change(1,label))
        edit {name=match result{Saved(c)=>c.title Denied(reason)=>label}}
      }
      view{Text(name)}
    }
    server component Archive(){resource data=db.secret() view{Card("Example")}}
  `
  const graph = splitProgram(JSON.parse(JSON.stringify(check(text))))
  assert.deepEqual(
    graph.client.sources.map((s) => s.name),
    ['api.save']
  )
  assert.deepEqual(graph.client.sources[0].invalidates, ['api.results'])
  assert.deepEqual(
    graph.client.records.map((r) => r.name),
    ['Change']
  )
  assert.deepEqual(
    graph.client.unions.map((r) => r.name),
    ['Outcome']
  )
  assert.deepEqual(
    graph.server.sources.map((s) => s.name),
    ['db.secret']
  )
  assert.doesNotMatch(JSON.stringify(graph.client), /db\.secret|api\.unused/)
  const plain = clientProgram(
    check(
      write +
        ' server action ignored()->Int component A(){action save(){try await catalog.rename(1,"A")} view{}}'
    )
  )
  assert.deepEqual(
    plain.sources.map((d) => d.name),
    ['catalog.rename']
  )
})

test('server-only helpers remain forbidden in mutation inputs and state updates', () => {
  const privateFn = 'server fn secret(s:String)->String=s.trim() '
  for (const steps of [
    'try await catalog.rename(id,secret(draft))',
    'optimistic{title=secret(draft)} ' + call,
    'let saved=' + call + ' edit{title=secret(saved)}'
  ])
    reject(privateFn + src(steps), 'E1121')
})

test('owned model writes qualify state names while preserving the host operation and local result', () => {
  const text = `${write}
    model Form(id:Int,initial:String){
      state title=initial
      action save(next:String){
        optimistic {title=next}
        let updated=try await catalog.rename(id,next)
        edit{title=updated}
      }
    }
    component Page(){own catalog=Form(1,"A") view{Button(catalog.title,onPress:catalog.save("B"))}}`
  const a = save(text)
  assert.equal(a.name, 'catalog$save')
  const [start, awaited, end] = a.steps
  assert.deepEqual(start.changes[0].target.path, ['catalog$title'])
  assert.deepEqual(awaited.value.args[0].value.path, ['catalog$id'])
  assert.equal(awaited.value.name, 'catalog.rename')
  assert.deepEqual(end.changes[0].value.path, ['updated'])
  assert.deepEqual(
    splitProgram(check(text)).client.sources.map((s) => s.name),
    ['catalog.rename']
  )
})

test('model parameters, captures and server replies stay local when the owner reuses their names', () => {
  const ir = check(`${write}
  model Item(id:Int){
    state title=""
    action save(input:String){
      let next=input.trim()
      optimistic {title=next}
      let accepted=try await catalog.rename(id,next)
      edit {title=accepted}
    }
  }
  component Page(input:Int=1){
    state next=0
    state accepted=false
    own left=Item(input)
    own right=Item(2)
    view{Button("Save",onPress:left.save("Hello"))}
  }`)
  for (const [owner, a] of ir.components[0].actions.entries()) {
    const prefix = owner === 0 ? 'left$' : 'right$'
    assert.equal(a.name, prefix + 'save')
    assert.equal(a.steps[0].value.args[0].value.origin, 'local')
    assert.equal(a.steps[1].changes[0].value.origin, 'local')
    assert.equal(a.steps[2].value.args[0].value.path[0], prefix + 'id')
    assert.equal(a.steps[3].changes[0].value.origin, 'local')
  }
})

const files = {
  'Read.frame': 'export source api.search(q:String)->List<String>',
  'Write.frame': `import {api.search as lookup} from "./Read"
    export record Response { title:String }
    export server action catalog.rename(title:String)->Response invalidates lookup`,
  'Page.frame': `import {catalog.rename as send} from "./Write"
    import {api.search as search} from "./Read"
    component Page(){
      state label="a"
      action save(){
        let answer=try await send(label)
        edit{label=answer.title}
      }
      view{Text(label)}
    }`
}

test('module aliases preserve the external operation and translate invalidation names for editors', () => {
  const ir = compileProject(files, 'Page')
  const call = ir.components[0].actions[0].steps[0].value
  assert.equal(call.name, 'catalog.rename')
  assert.equal(call.target, 'mutation')
  assert.deepEqual(ir.sources.find((d) => d.mutation).invalidates, ['api.search'])
  assert.deepEqual(projectLocation(ir, call.at), {
    file: 'Page.frame',
    at: files['Page.frame'].indexOf('send(label)')
  })
  const local = projectFileIR(ir, 'Page.frame')
  assert.equal(local.sources.find((d) => d.mutation).name, 'send')
  assert.deepEqual(local.sources.find((d) => d.mutation).invalidates, ['search'])
  assert.equal(local.components[0].actions[0].steps[0].value.name, 'send')
  assert.deepEqual(projectFileIR(ir, 'Write.frame').sources.find((d) => d.mutation).invalidates, [
    'lookup'
  ])
})

test('module imports cannot be bypassed by spelling the external action or invalidated source directly', () => {
  const blocked = (file, orig, next) =>
    assert.throws(
      () => compileProject({ ...files, [file]: files[file].replace(orig, next) }, 'Page'),
      (e) =>
        e.code === 'E0905' &&
        e.file === file &&
        e.at === files[file].replace(orig, next).lastIndexOf(next.split(' ').at(-1))
    )
  blocked('Page.frame', 'send(label)', 'catalog.rename(label)')
  blocked('Write.frame', 'invalidates lookup', 'invalidates api.search')
})

test('changing the exported write policy invalidates its module signature', () => {
  const build = createProjectCompiler()
  build(files, 'Page')
  build({ ...files, 'Write.frame': files['Write.frame'].replace(' invalidates lookup', '') }, 'Page')
  assert.deepEqual(build.stats.interfacesChanged, ['Write.frame'])
  assert.deepEqual(build.stats.reused, ['Page.frame', 'Read.frame'])
})

test('repeated host names must agree on operation kind, result and invalidation policy', () => {
  const modules = {
    'A.frame': 'export ' + write,
    'B.frame': 'export ' + write,
    'Page.frame':
      'import { catalog.rename as a } from "./A" import { catalog.rename as b } from "./B" component Page(){view{}}'
  }
  assert.equal(compileProject(modules, 'Page').sources.length, 1)
  for (const declaration of [
    'export source catalog.rename(id:Int,title:String)->String',
    'export server source catalog.rename(id:Int,title:String)->String',
    'export ' + write.replace('->String', '->Int'),
    'export ' + write + ' invalidates api.search ' + read
  ])
    assert.throws(
      () => compileProject({ ...modules, 'B.frame': declaration }, 'Page'),
      (e) => e.code === 'E0907' && e.file === 'B.frame' && e.related.file === 'A.frame'
    )
})
