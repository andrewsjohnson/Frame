import test from 'node:test'
import assert from 'node:assert/strict'
import { compile, mount, semanticProgram, sameBehavior } from '../src/index.mjs'
const source = (expr, defs = '') => `${defs}
component Demo(){ state s=" HI " let value=${expr} view {} }`
const run = (expr, defs) =>
  mount(JSON.parse(JSON.stringify(compile(source(expr, defs))))).getSnapshot().derived.value

test('typed chains lower to the ordinary checked call in all expression contexts', () => {
  const a = compile(source('s.trim().lower()'))
  const b = compile(source('lower(trim(s))'))
  assert.equal(semanticProgram(a), semanticProgram(b))
  assert.ok(sameBehavior(a, b))
  assert.notEqual(semanticProgram(a), semanticProgram(compile(source('s.trim()'))))
  assert.equal(run('(" " + s).trim().lower() + "!"'), 'hi!')
  assert.equal(run('"#{s.trim().lower()}"'), '#hi')
})
test('nested generic calls infer each collection element, closure and return type', () => {
  const defs = 'fn transform<T,U>(xs:List<T>,f:(T)->U)->List<U> = xs.map(f)'
  const expr =
    '[" BLUE "," green "," red "].transform(x => x.trim().lower()).filter(v => v.contains("e")).sortBy(x => x).reverse().reduce("", (acc, name) => acc + name)'
  assert.equal(run(expr, defs), 'redgreenblue')
  assert.equal(run('[3, 1, 2].map(n => n + 1).reduce(10, (a,b)=>a+b)'), 19)
})
test('records project through call results and ordinary fields keep their meaning', () => {
  const defs =
    'record Entry { text: String } fn box(x:String, suffix:String) -> Entry = Entry(x + suffix)'
  assert.equal(run('s.trim().box(suffix:"!").text.lower()', defs), 'hi!')
  assert.equal(run('Entry(s).text.trim().lower()', defs), 'hi')
})
test('typed function values are callable through the first parameter and capture state', () => {
  const m = mount(
    compile(`component Demo(){
    state suffix = "!"
    let appendText: (String)->String = text => text + suffix
    let full = " Hi ".trim().appendText().lower()
    view {}
  }`)
  )
  assert.equal(m.getSnapshot().derived.full, 'hi!')
  m.bind('suffix', '?')
  assert.equal(m.getSnapshot().derived.full, 'hi?')
})
test('ambiguous, effectful, arity and unknown targets report the failing link', () => {
  const defs = 'record Entry { text:String } fn text(x:Entry)->String=x.text'
  assert.throws(() => compile(source('Entry(s).text()', defs)), { code: 'E0314' })
  assert.equal(run('text(Entry(s))', defs), ' HI ')
  assert.throws(() => compile(source('s.zero()', 'fn zero()->Int = 0')), { code: 'E0313' })
  const bad = source('s.trmi().lowre()')
  assert.throws(() => compile(bad), { code: 'E0313', at: bad.indexOf('trmi') })
  assert.throws(() => compile(source('s.trim().count()')), /List/)
  assert.throws(() => compile(source('api.fetch(s).lower()', 'source api.fetch(x:String)->String')), {
    code: 'E0703'
  })
})
test('chains inside a scalar helper keep the normal compiled and interpreter semantics', () => {
  const text = source('5.twice().twice()', 'fn twice(n:Int)->Int=n*2')
  for (const wasm of [true, false]) {
    const ir = compile(text, { wasm })
    assert.equal(mount(ir).getSnapshot().derived.value, 20)
  }
})
