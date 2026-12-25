import test from 'node:test'
import assert from 'node:assert/strict'
import { complete, compile, diagnostics, compileProject, projectFileIR } from '../src/index.mjs'

const textFunctions =
  'contains endsWith length lower replace split startsWith toDate toDateTime toFloat toInstant toInt toTimeOfDay trim upper'.split(
    ' '
  )

function at(marked, ir) {
  const pos = marked.indexOf('^')
  assert.ok(pos >= 0)
  const source = marked.replace('^', '')
  const result = complete(source, pos, { explicit: true, ir })
  const item = (name) => result.items.find((x) => x.name === name)
  return {
    ...result,
    item,
    names: result.items.map((x) => x.name),
    apply: (name) => source.slice(0, result.from) + item(name).text + source.slice(result.to)
  }
}

const reads = `source api.search(query:String)->List<String>
source api.summary()->Int
server source api.internal()->Int
`
const contract = 'server action api.rename(id:Int,title:String)->String invalidates api.search\n'
const body = `client component RowEditor(id:Int, parent:Binding<String>){
  state title="Old"
  state draft="New"
  let display=title.trim()
  resource rows=api.search(title)
  action save(){`
const head = reads + contract + body
const optimistic = 'let next=draft.trim() optimistic {title=next} '
const write = 'let accepted=try await api.rename(id,next) '
const end = '} view{Button("Save",onPress:save)}}'
const program = head + optimistic + write + 'edit{title=accepted}' + end

test('server action snippets create data-only contracts and preserve existing declarations', () => {
  const c = at('export server ac^')
  assert.equal(c.item('action').text.slice(...c.item('action').select), 'rename')
  const ir = compileProject({ 'App.frame': c.apply('action') + '\ncomponent App(){view{}}' }, 'App')
  assert.equal(ir.sources[0].mutation, true)
  assert.equal(ir.sources[0].name, 'catalog.rename')
  for (const marked of [contract.replace('action', 'act^ion'), contract.replace('server', 'se^rver')])
    assert.equal(at(marked).apply(marked.startsWith('se^') ? 'server' : 'action'), contract)
  for (const context of ['server action db.update(item:^', 'server action db.update()->^'])
    assert.deepEqual(at('record Item{id:Int} ' + context).names, [
      'Bool',
      'Color',
      'Date',
      'DateTime',
      'Duration',
      'Float',
      'Instant',
      'Int',
      'Item',
      'Length',
      'List',
      'String',
      'TimeOfDay'
    ])
  assert.equal(at('client ^').item('action'), undefined)
  assert.deepEqual(at(head.replace('save(){', 'save() !{Se^')).names, ['Server'])
})

test('invalidations offer bare public names, omitting duplicate targets on both sides of an edit', () => {
  const prefix = reads + contract.split(' invalidates')[0] + ' '
  const suggestion = at(prefix + 'inv^')
  assert.equal(suggestion.item('invalidates').text, 'invalidates ')
  const start = suggestion.apply('invalidates')
  assert.deepEqual(at(start + '^').names, ['api.search', 'api.summary'])
  assert.deepEqual(at(start + 'api.search, api.^').names, ['summary'])
  assert.deepEqual(at(start + 'api.^, api.summary').names, ['search'])
  const forward = at(contract.replace('api.search', 'api.se^arch') + reads + 'component App(){view{}}')
  assert.equal(forward.item('search').text, 'search')
  assert.deepEqual(compile(forward.apply('search')).sources[0].invalidates, ['api.search'])
})

test('only an awaiting handler sees a mutation, separate from storage, reads and pure expressions', () => {
  assert.deepEqual(at(head + 'try await ^').names, ['api.rename'])
  assert.deepEqual(at(head + 'let accepted = try await api.^').names, ['rename'])
  assert.deepEqual(at(head + 'try ^').names, ['await'])
  assert.deepEqual(at(head + 'let accepted=tr^').item('try').text, 'try await ')
  assert.deepEqual(at(head.replace('action save', 'single action save') + 'try await ^').names, [
    'api.rename',
    'store.write'
  ])
  assert.deepEqual(
    at(head.replace('action save', 'single action save') + optimistic + 'try await ^').names,
    ['api.rename']
  )
  assert.deepEqual(at(reads + contract + 'component C(){resource n=api.^').names, ['search', 'summary'])
  assert.deepEqual(at(contract + reads + 'server component C(){resource n=api.^').names, [
    'internal',
    'search',
    'summary'
  ])
  for (const suffix of [
    'component App(){let bad=api.^',
    'component App(){action go(){let bad=api.^',
    'server component Page(){action go(){try await api.^',
    'fn pure()->String=api.^',
    'component App(){view{Button("Save",onPress:api.^'
  ])
    assert.equal(at(reads + contract + suffix).item('rename'), undefined)
  assert.equal(at(head + 'let bad=api.rename(^').signature, null)
  assert.equal(at(head + 'try await api.search(^').signature, null)
  assert.equal(
    at(reads + contract + 'component App(){resource x=api.rename(1,"x").^').item('latest'),
    undefined
  )
  const onlyWrite = 'server action api.search()->Int component App(){res^'
  assert.doesNotMatch(at(onlyWrite).item('resource').text, /api\.search/)
  assert.deepEqual(
    at('component App(server:String){state title=server action save(){edit{title=server}} view{Text(ti^')
      .names,
    ['title', 'timeBetween', 'timeOf', 'timeOfDay', 'timeOfDayText']
  )
})

test('server call completion preserves arguments, gives signatures and hides the result until completion', () => {
  const c = at(program.replace('api.rename(id,next)', 'api.re^name(id,next)'))
  assert.equal(c.item('rename').kind, 'mutation')
  assert.equal(c.item('rename').text, 'rename')
  assert.equal(c.apply('rename'), program)
  compile(c.apply('rename'))
  const arg = at(head + optimistic + 'let accepted=try await api.rename(id, ^')
  assert.equal(arg.signature, 'api.rename(id: Int, title: String) → String')
  assert.equal(arg.parameter, 'title')
  assert.equal(arg.item('next').detail, 'String')
  assert.equal(arg.item('accepted'), undefined)
  const named = at(head + optimistic + 'let accepted=try await api.rename(id: id, ti^tle:next)' + end)
  assert.equal(named.item('title').kind, 'argument')
  compile(named.apply('title'))
  const inner = at(head + 'try await api.rename(id,draft.^')
  assert.equal(inner.parameter, 'title')
  assert.deepEqual(inner.names, textFunctions)
})

test('optimistic and reconciliation blocks offer distinct local assignments and in-scope values', () => {
  const start = at(head + 'let next=draft.trim() op^')
  assert.equal(start.item('optimistic').text, 'optimistic {  }')
  assert.deepEqual(at(head + 'let next=draft op^').names, ['optimistic'])
  assert.deepEqual(at(head + 'optimistic{^').names, ['draft', 'title'])
  assert.deepEqual(at(head + 'optimistic{title=draft\n ^').names, ['draft'])
  const right = at(head + 'let next=draft.trim() optimistic { title=^')
  assert.equal(right.item('next').detail, 'String')
  for (const name of ['save', 'display', 'rows']) assert.equal(right.item(name), undefined)
  assert.deepEqual(at(head + optimistic + '^').names, ['let', 'try'])
  assert.deepEqual(at(head + optimistic + 'let accepted=^').names, ['try'])
  assert.deepEqual(at(head + optimistic + write + '^').names, ['edit'])
  assert.deepEqual(at(head + optimistic + write + 'edit{^').names, ['draft', 'title'])
  const result = at(program.replace('title=accepted', 'title=acce^'))
  assert.equal(result.item('accepted').detail, 'String')
  compile(result.apply('accepted'))
  assert.equal(at(head + optimistic + write + 'edit{title=accepted} ^').item('try'), undefined)
  assert.equal(
    at(head + optimistic + write + '} action another(){let n=acce^').item('accepted'),
    undefined
  )
  assert.equal(at(head + 'edit{} try await api.^').item('rename'), undefined)
})

test('models and module aliases recover checked server result fields during incomplete edits', () => {
  const imported = 'import {api.rename as send, api.search as find, Item as Result} from "./Catalog"\n'
  const source =
    imported +
    'model Draft(id:Int){state title="Old" action save(){let accepted=try await send(id,title) edit{title=accepted.title}}}\ncomponent App(){own row=Draft(1) view{Text(row.title)}}'
  const files = {
    'Catalog.frame':
      'export record Item{id:Int,title:String} export source api.search()->List<Item> export server action api.rename(id:Int,title:String)->Item invalidates api.search',
    'App.frame': source
  }
  const ir = projectFileIR(compileProject(files, 'App'), 'App.frame')
  const stem = source.split('send(id,title)')[0]
  assert.deepEqual(at(stem + '^', ir).names, ['send'])
  assert.equal(at(stem + 'send(id,^', ir).signature, 'send(id: Int, title: String) → Result')
  assert.deepEqual(at(stem + 'send(id,title) edit{title=accepted.^', ir).names, ['id', 'title'])
  assert.deepEqual(at(imported + 'server action save()->Int invalidates ^', ir).names, ['find'])
  for (let i = 0; i <= source.length; i++) complete(source.slice(0, i), i, { ir, explicit: true })
})

test('contract spelling repairs are scoped to the editable identifier and preserve original source offsets', () => {
  const bad = program
    .replace('invalidates api.search', 'invalidates api.seach')
    .replace('api.rename(id,next)', 'api.renmae(id,titl:next)')
    .replace('title=accepted', 'title=accepte')
  const errors = diagnostics(bad)
  assert.deepEqual(
    errors.map((d) => [d.code, bad.slice(d.at, d.end), d.fix?.text]),
    [
      ['E1202', 'seach', 'search'],
      ['E1204', 'renmae', 'rename'],
      ['E0302', 'titl', 'title'],
      ['E0202', 'accepte', 'accepted']
    ]
  )
  let fixed = bad
  for (const issue of errors.reverse())
    fixed = fixed.slice(0, issue.at) + issue.fix.text + fixed.slice(issue.end)
  compile(fixed)
  for (const invalid of [
    'source api.read()->String server action api.red()->String component App(){action save(){try await api.read()}view{}}',
    'server source api.read()->String source api.red()->String server action api.save()->String invalidates api.read component App(){view{}}',
    program.replace('invalidates api.search', 'invalidates api.search, api.search'),
    program.replace('invalidates api.search', 'invalidates api.internal'),
    program.replace('api.search(title)', 'api.rename(id,title)'),
    program.replace('title=next', 'title+=next')
  ])
    assert.equal(diagnostics(invalid)[0].fix, undefined)
})

test('an unfinished read-to-write conversion prefers the edited declaration to stale IR', () => {
  const old = compile('source api.rename(id:Int,title:String)->String component App(){view{}}')
  assert.deepEqual(at(head + 'try await api.^', old).names, ['rename'])
  assert.deepEqual(at(head.split('resource rows=')[0] + 'resource rows=api.^', old).names, [
    'search',
    'summary'
  ])
  const ir = compile(program)
  for (let i = 0; i <= program.length; i++) {
    complete(program.slice(0, i), i, { ir, explicit: true })
    diagnostics(program.slice(0, i), { ir })
  }
})
