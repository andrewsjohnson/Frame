import test from 'node:test'
import assert from 'node:assert/strict'
import { compile, mount, diagnostics, complete } from '../src/index.mjs'

const program = (body, prefix = '') => prefix + '\ncomponent Test() { ' + body + ' view {} }'
const machine = (body, prefix) => mount(JSON.parse(JSON.stringify(compile(program(body, prefix)))))

test('higher-order generic transforms and folds infer distinct input and result types', () => {
  const m = machine(
    `
    state nums=[3, 1, 2]
    let keep = filter(nums, n => n > 1)
    let named = transform(keep, n => "N{n}")
    let joined = reduce(named, "", (total, name) => total + name)
    let empty: List<Int> = []
    let zero = reduce(empty, 12, (total, n) => total + n)
  `,
    'fn transform<T,U>(xs:List<T>, f:(T) -> U) -> List<U> = map(xs, f)'
  )
  assert.deepEqual(m.getSnapshot().derived, {
    keep: [3, 2],
    named: ['N3', 'N2'],
    joined: 'N3N2',
    empty: [],
    zero: 12
  })
  assert.ok(Object.isFrozen(m.getSnapshot().derived.named))
  assert.deepEqual(m.getSnapshot().state.nums, [3, 1, 2])
})
test('named, generic and returned functions can be passed, stored in a let and invoked', () => {
  const m = machine(
    `
    let inc: (Int) -> Int = x => x + 1
    let a = apply(4,inc)
    let b = map([2,3], square)
    let c = map([true,false], identity)
    let d = offset(4)(8)
    let e = ((x:Int) => x+2)(1)
    let f = apply(4,offset(2))
    let g = twice(inc)(5)
  `,
    `
    fn apply<T,U>(value:T, f:(T) -> U) -> U = f(value)
    fn square(n:Int) -> Int = n*n
    fn identity<T>(v:T) -> T = v
    fn offset(n:Int) -> (Int) -> Int = x => x+n
    fn twice(f:(Int) -> Int) -> (Int) -> Int = x => f(f(x))
  `
  )
  const { a, b, c, d, e, f, g } = m.getSnapshot().derived
  assert.deepEqual(
    { a, b, c, d, e, f, g },
    { a: 5, b: [4, 9], c: [true, false], d: 12, e: 3, f: 6, g: 7 }
  )
})
test('closure snapshots stay immutable and track precisely the captured field', () => {
  const m = machine(
    `
    state pref = Settings(2, true)
    let scale = (x:Int) => x * pref.factor
    let ys = map([2,4],scale)
    let nested = map([2,4], n => reduce([1,2],0,(total,x)=>total+x*n+pref.factor))
  `,
    'record Settings { factor:Int, enabled:Bool }'
  )
  const first = m.getSnapshot()
  assert.deepEqual(first.metrics.scale.reads, ['pref.factor'])
  assert.deepEqual(first.metrics.nested.reads, ['pref.factor'])
  assert.deepEqual(first.derived.nested, [10, 16])
  m.bind('pref.enabled', false)
  assert.equal(m.getSnapshot().derived.ys, first.derived.ys)
  m.bind('pref.factor', 3)
  assert.equal(first.derived.scale(10), 20)
  assert.deepEqual(m.getSnapshot().derived.ys, [6, 12])
  assert.deepEqual(m.getSnapshot().derived.nested, [12, 18])
})
test('lexical shadowing, empty captures and callback parameters do not create spurious subscriptions', () => {
  const m = machine(`
    state x=2
    state limit=3
    state xs: List<Int> = []
    let f = (x:Int) => x+1
    let ys=filter(xs, x=>x>limit)
    let zs=map([3],x=>f(x))
  `)
  assert.deepEqual(m.getSnapshot().metrics.f.reads, [])
  assert.deepEqual(m.getSnapshot().metrics.ys.reads, ['xs', 'limit'])
  assert.deepEqual(m.getSnapshot().metrics.zs.reads, ['f'])
  m.bind('xs', [8, 2])
  assert.deepEqual(m.getSnapshot().derived.ys, [8])
})
test('stable key sorting is immutable, supports negative numbers, and search supports Unicode', () => {
  const m = machine(
    `
    state rows = [Item(1,"Zoo"),Item(-1,"AA"),Item(1,"aaa")]
    let sorted = sortBy(rows,r=>r.rank)
    let names = map(sortBy(rows,r=>lower(r.name)),r=>r.name)
    let search = contains(lower(trim("  Übung 🎨  ")), "übung 🎨")
  `,
    'record Item { rank:Int, name:String }'
  )
  const { state, derived } = m.getSnapshot()
  assert.deepEqual(
    derived.sorted.map((x) => x.name),
    ['AA', 'Zoo', 'aaa']
  )
  assert.deepEqual(derived.names, ['AA', 'aaa', 'Zoo'])
  assert.equal(derived.search, true)
  assert.equal(state.rows[0].rank, 1)
})
test('field and callback captures respect owned model scopes', () => {
  const m = machine(
    `
    own a=Bag()
    own b=Bag()
    let both = map([1,2], a => a+1)
  `,
    `
    fn twice(n:Int)->Int=n*2
    model Bag(){
      state n=2
      let inc = (n:Int)=>n+1
      let items=map([n],inc)
      let more=map(items,twice)
    }
  `
  )
  m.bind('a$n', 5)
  assert.deepEqual(m.getSnapshot().derived['a$more'], [12])
  assert.deepEqual(m.getSnapshot().derived['b$more'], [6])
  assert.deepEqual(m.getSnapshot().derived.both, [2, 3])
})
test('a pure callback can run inside an edit and failed evaluations roll back atomically', async () => {
  const m = machine(`
    state xs=[1,0,2]
    state changed=false
    action invert(){edit{changed=true xs=map(xs,n=>12/n)}}
    action removeZeros(){edit{xs=filter(xs,n=>n!=0)}}
  `)
  await assert.rejects(m.dispatch('invert'), /Division by zero/)
  assert.equal(m.getSnapshot().state.changed, false)
  await m.dispatch('removeZeros')
  await m.dispatch('invert')
  assert.deepEqual(m.getSnapshot().state.xs, [12, 6])
})
test('callback argument members complete in an unfinished expression', () => {
  const s = program(
    'state xs=[Item(1, true)] let z=filter(xs, it=>it.^)',
    'record Item{id:Int, done:Bool}'
  )
  const result = complete(s.replace('^', ''), s.indexOf('^'), { explicit: true })
  assert.deepEqual(result.items.map((x) => x.name).sort(), ['done', 'id'])
})
for (const [description, code, body, prefix] of [
  ['untyped standalone lambda', 'E0310', 'let y=x=>x+2'],
  ['bad callback arity', 'E0310', 'let y=filter([1],(x,y)=>x>y)'],
  ['too many map parameters', 'E0310', 'let y=map([1],(x,y,z)=>x+y+z)'],
  ['non-boolean predicate', 'E0301', 'let y=filter([1], x=>x+1)'],
  ['wrong reducer type', 'E0301', 'let y=reduce([1],0,(a,x)=>true)'],
  ['non-sortable key', 'E0312', 'let y=sortBy([1],x=>x>0)'],
  ['wrong declared input', 'E0301', 'let y=map([1],(x:String)=>x)'],
  ['duplicate argument', 'E0201', 'let y=reduce([1],0,(x,x)=>x)'],
  ['duplicate type variable', 'E0201', '', 'fn nope<T,T>(x:T)->T=x'],
  ['storage inside callback', 'E0412', 'let y=map([1],x=>store.write(x))'],
  ['action as callback', 'E0414', 'action save(n:Int){} let y=map([1],save)'],
  ['action inside callback', 'E0414', 'action save(){} let y=map([1],x=>save())'],
  ['function in stored record', 'E0311', '', 'record Bad{f:(Int)->Int}'],
  ['function in collection', 'E0311', 'let y=map([1],x=>(n:Int)=>n+x)'],
  ['function as state', 'E0100', 'state y=(x:Int)=>x'],
  ['function in storage', 'E0311', 'single action save(){try await store.write((x:Int)=>x)}'],
  [
    'recursive function reference',
    'E0211',
    '',
    'fn cycle(x:Int)->Int=apply(cycle,x) fn apply(f:(Int)->Int,x:Int)->Int=f(x)'
  ],
  [
    'post-await state capture',
    'E0521',
    'state n=2 single action save(){try await store.write(n) let y=map([1],x=>n+x)}'
  ]
]) {
  test('rejects ' + description, () => {
    const src = program(body, prefix)
    assert.throws(() => compile(src), { code })
    assert.equal(diagnostics(src)[0].code, code)
  })
}
