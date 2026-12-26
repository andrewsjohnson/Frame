import test from 'node:test'
import assert from 'node:assert/strict'
import { complete, compile, diagnostics } from '../src/index.mjs'

const textFunctions =
  'contains endsWith length lower replace split startsWith toDate toDateTime toFloat toInstant toInt toTimeOfDay trim upper'.split(
    ' '
  )

function at(marked, options = {}) {
  const offset = marked.indexOf('^')
  assert.ok(offset >= 0)
  const source = marked.replace('^', '')
  const result = complete(source, offset, { explicit: true, ...options })
  const item = (name) => result.items.find((d) => d.name === name)
  return {
    ...result,
    item,
    names: result.items.map((d) => d.name),
    apply: (name) => source.slice(0, result.from) + item(name).text + source.slice(result.to)
  }
}
const items = 'record Item{id:Int, title:String} component Demo(){state rows=[Item(1,"one")] let result='
const search =
  'source api.search(query:String)->List<String> component App(){state query="" resource hits=api.search('

test('dot completion follows the current result, including literals and incomplete programs', () => {
  assert.deepEqual(at('component App(){let t="Title".^', { explicit: false }).names, textFunctions)
  assert.deepEqual(at(items + 'rows.reverse().count().^ view{}}').names, [
    'clamp',
    'currencyText',
    'date',
    'duration',
    'float',
    'max',
    'min',
    'numberText',
    'percentText',
    'timeOfDay',
    'trace'
  ])
  assert.deepEqual(at(items + 'rows.map(it=>it.title).map(name=>name.^').names, textFunctions)
  const list = at('component App(){let t=[1,2].\n  ^')
  assert.ok(list.item('filter'))
  assert.equal(list.item('append').detail, 'append(value: Int) → List<Int>')
  assert.equal(list.item('count').text, 'count()')
  assert.equal(list.item('trim'), undefined)
  assert.equal(list.item('cacheFor'), undefined)
})

test('completion follows a record through ordinary calls, chained calls and projections', () => {
  const header =
    'record Item{id:Int,title:String} fn wrap(x:Int)->Item=Item(x,"name") component App(){let t='
  for (const expression of ['wrap(1).', '1.wrap().', '(1 + 2).wrap().']) {
    assert.deepEqual(at(header + expression + '^ view{}}').names, ['id', 'title'])
    assert.deepEqual(at(header + expression + 'title.^').names, textFunctions)
  }
  const choice = at(header + '1.wrap().title.tr^mi() view{}}')
  assert.equal(choice.item('trim').text, 'trim')
  compile(choice.apply('trim'))
})

test('incomplete interpolations and callbacks use the edited source ahead of a stale checked tree', () => {
  const ir = compile('component App(){state values=[1] view{Text("{values.count()}")}}')
  const draft = 'component App(){state values=["one"] view{Text("{values.map(v=>v.'
  assert.deepEqual(at(draft + '^', { ir }).names, textFunctions)
  assert.deepEqual(at(draft + 'trim()).count().^', { ir }).names, [
    'clamp',
    'currencyText',
    'date',
    'duration',
    'float',
    'max',
    'min',
    'numberText',
    'percentText',
    'timeOfDay',
    'trace'
  ])
  const source = draft + 'trim()).count()}")}}'
  for (let i = 0; i <= source.length; i++) complete(source.slice(0, i), i, { ir, explicit: true })
  compile(source)
})

test('pure functions, generic receivers and callable locals show only their explicit parameters', () => {
  const header =
    'fn swap<T>(self:T, next:T)->T=next fn label(n:Int, prefix:String)->String=prefix+"{n}" ' +
    'fn empty()->String="" fn keep(title:String)->Bool=true component App(){let t='
  const c = at(header + '1.^')
  assert.equal(c.item('swap').detail, 'swap(next: Int) → Int')
  assert.equal(c.item('label').detail, 'label(prefix: String) → String')
  assert.deepEqual(c.item('label').select, [6, 6])
  assert.equal(c.item('empty'), undefined)
  assert.equal(c.item('keep'), undefined)
  const local = at('fn apply(n:Int, op:(Int,Int)->Int)->Int=n.^')
  assert.equal(local.item('op').detail, 'op(arg1: Int) → Int')
  const named = at(header + '1.swap(2).label(^) view{}}')
  assert.equal(named.parameter, 'prefix')
  assert.equal(named.signature, 'label(prefix: String) → String')
  assert.deepEqual(
    named.items.filter((d) => d.kind === 'argument').map((d) => d.name),
    ['prefix']
  )
  assert.equal(at(header + '1.swap(2).clamp(1, ^').parameter, 'high')
})

test('callback snippets and names use the chained input, even before the closing parentheses', () => {
  const choice = at(items + 'rows.reverse().filter(^')
  assert.equal(choice.signature, 'filter(keep: (Item) -> Bool) → List<Item>')
  assert.equal(choice.item('lambda').text, 'item => ')
  assert.equal(at(items + 'rows.reverse().filter(row=>ro^').item('row').detail, 'Item')
  assert.deepEqual(at(items + 'rows.reverse().filter(row=>row.^').names, ['id', 'title'])
  assert.deepEqual(at(items + 'rows.reduce(0,(sum,row)=>row.^').names, ['id', 'title'])
  const reducer = at(items + 'rows.reduce(0,^')
  assert.equal(reducer.parameter, 'combine')
  assert.equal(reducer.item('lambda').text, '(sum, item) => ')
  const predicate = at('fn kept(x:Int)->Bool=x>0 component App(){let result=[1].filter(ke^) view{}}')
  assert.equal(predicate.item('kept').text, 'kept')
  compile(predicate.apply('kept'))
})

test('record fields win completion over a colliding chain name, with no unsafe typo fix', () => {
  const header = 'record Thing{show:Int} fn show(t:Thing)->Int=t.show component App(t:Thing){let n=t.'
  assert.equal(at(header + '^ view{}}').item('show').kind, 'field')
  const [issue] = diagnostics(header + 'show() view{}}')
  assert.equal(issue.code, 'E0314')
  assert.equal(issue.fix, undefined)
})

test('qualified providers, nested chains and policies have separate completion contexts', () => {
  assert.deepEqual(at(search.replace('=api.search(', '=api.^')).names, ['search'])
  const nested = at(search + 'query.trim().^) view{}}')
  assert.equal(nested.parameter, 'query')
  assert.deepEqual(nested.names, textFunctions)
  const duration = at(search + 'query).cacheFor(^) view{}}')
  assert.equal(duration.parameter, 'duration')
  assert.deepEqual(duration.names, ['5min'])
  compile(duration.apply('5min'))
  assert.deepEqual(at(search + 'query).refreshOnFocus(^) view{}}').names, [])
  const result = at(search + 'query.trim()).^ view{}}')
  assert.deepEqual(result.names, ['cacheFor', 'debounce', 'latest', 'refreshOnFocus', 'staleAfter'])
  for (const [name, text] of Object.entries({
    cacheFor: 'cacheFor(5min)',
    debounce: 'debounce(300ms)',
    latest: 'latest()',
    refreshOnFocus: 'refreshOnFocus()',
    staleAfter: 'staleAfter(30s)'
  })) {
    assert.equal(result.item(name).text, text)
    compile(result.apply(name))
  }
  assert.deepEqual(at(search + 'query).cacheFor(5min).latest().^').names, [
    'debounce',
    'refreshOnFocus',
    'staleAfter'
  ])
  assert.deepEqual(at(search + 'query).cacheFor(5min) let t=query.trim().^').names, textFunctions)
  assert.deepEqual(at(search + 'query) view{Button("Retry",onPress:hits.^)}}').names, ['retry'])
})

test('inline spelling fixes replace only the incorrect name and preserve the original offsets', () => {
  const source = items + 'rows.filtre(it=>it.id>0).map(it=>it.title.trmi()).count() view{}}'
  const issues = diagnostics(source)
  assert.deepEqual(
    issues.map((d) => [source.slice(d.at, d.end), d.code, d.fix?.text]),
    [
      ['filtre', 'E0313', 'filter'],
      ['trmi', 'E0313', 'trim']
    ]
  )
  for (const [src, word, fix] of [
    [search + 'query).cachFor(5min) view{}}', 'cachFor', 'cacheFor'],
    [items + 'rows.map(row=>row.titel) view{}}', 'titel', 'title'],
    [items + 'rows.count().clamp(lwo:0, high:10) view{}}', 'lwo', 'low']
  ]) {
    const [d] = diagnostics(src)
    assert.equal(src.slice(d.at, d.end), word)
    assert.equal(d.fix?.text, fix)
    compile(src.slice(0, d.at) + fix + src.slice(d.end))
  }
  assert.equal(diagnostics(items + 'rows.trmi() view{}}')[0].fix, undefined)
})
