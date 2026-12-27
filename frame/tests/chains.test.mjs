import test from 'node:test'
import assert from 'node:assert/strict'
import { compile, mount } from '../src/index.mjs'
import { emitReact } from '../src/web.mjs'
import { localEngine } from '../src/local-eval.mjs'
import { formatFrame } from '../src/format.mjs'

// A run of operators of one strength is kept as a chain, and a single operator
// as a binary node. Writing the same expression with every pair in parentheses
// gives only binary nodes, which is how every expression used to be held. The
// two spellings must agree on the type of each step, on what is refused and
// why, and on the value.
const params =
  'n: Int = 3, m: Int = -2, z: Int = 0, f: Float = 1.5, s: String = "ab", on: Bool = true, off: Bool = false, o: Int? = none, p: Int? = 4, q: String? = none, d: Duration = 90s'
const env = {
  n: 3,
  m: -2,
  z: 0,
  f: 1.5,
  s: 'ab',
  on: true,
  off: false,
  o: null,
  p: 4,
  q: null,
  d: 90000
}
const program = (expression, annotation = '') =>
  `component A(${params}) {\n  let x${annotation} = ${expression}\n  view { Text("x") }\n}`

let seed = 20261227
const random = (n) => {
  seed = (Math.imul(seed, 1103515245) + 12345) >>> 0
  return (seed >>> 8) % n
}
const pick = (xs) => xs[random(xs.length)]
const levels = [['??', '||'], ['&&'], ['==', '!='], ['<', '>', '<=', '>='], ['+', '-'], ['*', '/', '%']]
const atoms = {
  int: ['n', 'm', 'z', '1', '2', '7', '0', '-n', '(n - m)'],
  float: ['f', '1.5', '2', '0.5', 'n', '2.0'],
  text: ['s', '"x"', '"{n}"', '""'],
  bool: ['on', 'off', '!on', 'true'],
  maybe: ['o', 'p', '1', 'n', 'none'],
  span: ['d', '2', 'n', '1s']
}
// One run at a level. An operand is an atom or a run of a stronger level.
function run(level, kind, depth = 0) {
  const count = 2 + random(5)
  const operands = [],
    ops = []
  for (let i = 0; i < count; i++) {
    if (level < levels.length - 1 && depth < 2 && random(4) === 0) {
      const inner = run(level + 1 + random(levels.length - level - 1), kind, depth + 1)
      operands.push(inner)
    } else {
      const atom = pick(atoms[random(40) ? kind : pick(Object.keys(atoms))])
      operands.push({ flat: atom, nested: atom, single: true })
    }
    if (i) ops.push(pick(levels[level]))
  }
  let flat = operands[0].flat,
    nested = operands[0].nested
  for (let i = 1; i < count; i++) {
    flat += ` ${ops[i - 1]} ${operands[i].flat}`
    nested = `(${nested}) ${ops[i - 1]} (${operands[i].nested})`
  }
  return { flat, nested }
}
const strip = (x) =>
  Array.isArray(x)
    ? x.map(strip)
    : x && typeof x === 'object'
      ? Object.fromEntries(
          Object.entries(x)
            .filter(([key]) => key !== 'at')
            .map(([key, value]) => [key, strip(value)])
        )
      : x
// Rewrite every chain as the tower of binary nodes it stands for.
const tower = (x) => {
  if (Array.isArray(x)) return x.map(tower)
  if (!x || typeof x !== 'object') return x
  if (x.k !== 'chain')
    return Object.fromEntries(Object.entries(x).map(([key, value]) => [key, tower(value)]))
  return x.links.reduce((a, link) => {
    const { op, b, type, ...rest } = link
    return { k: 'binary', op, a, b: tower(b), type, ...rest }
  }, tower(x.first))
}
function outcome(source) {
  let ir
  try {
    ir = compile(source)
  } catch (error) {
    return { refused: error.code + ' ' + error.message }
  }
  const value = ir.components[0].fields[0].value
  const result = { shape: strip(tower(value)), chains: JSON.stringify(value).includes('"k":"chain"') }
  try {
    const m = mount(ir)
    result.value = m.getSnapshot().derived.x
    m.dispose()
  } catch (error) {
    result.failed = error.message
  }
  try {
    const engine = localEngine(ir, false)
    engine.reset()
    result.local = engine.run(value, env)
  } catch (error) {
    result.localFailed = error.message
  }
  return result
}

test('a chain agrees with the same expression written one pair at a time', () => {
  const kinds = ['int', 'int', 'float', 'text', 'bool', 'bool', 'maybe', 'span']
  const annotations = {
    int: [': Int', ': Int?', ': Float'],
    float: [': Float'],
    text: [': String'],
    bool: [': Bool'],
    maybe: [': Int?', ': Int'],
    span: [': Duration']
  }
  let chains = 0,
    accepted = 0,
    refused = 0,
    failed = 0
  for (let i = 0; i < 4000; i++) {
    const kind = pick(kinds)
    const level =
      kind === 'bool' ? random(3) : kind === 'maybe' ? 0 : kind === 'text' ? 4 : 4 + random(2)
    const { flat, nested } = run(level, kind)
    const annotation = random(3) ? '' : pick(annotations[random(8) ? kind : pick(kinds)])
    const a = outcome(program(flat, annotation)),
      b = outcome(program(nested, annotation))
    if (a.chains) chains++
    if (a.refused) refused++
    else accepted++
    if (a.failed) failed++
    assert.equal(b.chains ?? false, false, nested)
    delete a.chains
    delete b.chains
    assert.deepEqual(a, b, flat + annotation)
  }
  // The comparison means something only if all three outcomes came up often.
  assert.ok(
    chains > 500 && accepted > 500 && refused > 500 && failed > 20,
    `${chains} ${accepted} ${refused} ${failed}`
  )
})

test('the smaller renderer and the full runtime give a chain the same value', () => {
  for (const [expression, value] of [
    ['n + 1 - m * 2 * 3 + 4', 20],
    ['n - 1 - 1 - 1', 0],
    ['2 * n * m % 5', -2],
    ['on && off || on && n > 2', true],
    ['off || off || n < m', false],
    ['o ?? o ?? p ?? 9', 4],
    ['s + "-" + s + "{n}"', 'ab-ab3'],
    ['1 + f + 2', 4.5],
    ['on == off != on', true]
  ]) {
    const result = outcome(program(expression))
    assert.equal(result.value, value, expression)
    assert.equal(result.local, value, expression)
  }
  // Only what is needed is run, from the left.
  assert.equal(outcome(program('off && 1 / z > 0 && on')).value, false)
  assert.equal(outcome(program('on || 1 / z > 0 || off')).value, true)
  assert.equal(outcome(program('o ?? p ?? 1 / z')).value, 4)
  assert.match(outcome(program('on && 1 / z > 0 && on')).failed, /zero/i)
})

test('a message about a chain points at the operator it is about', () => {
  const at = (expression) => {
    const source = program(expression)
    try {
      compile(source)
    } catch (error) {
      return source.slice(error.at, error.at + 6)
    }
  }
  assert.equal(at('n + 1 + "x" + 2'), '"x" + ')
  assert.equal(at('on && off && n && on'), 'n && o')
  // The left side of an operator is everything before it.
  assert.equal(at('n < m < on'), '< m < ')
})

// One update is allowed two hundred thousand steps of work, and a chain of n
// terms is 2n - 1 of them, so the runs below stay under a hundred thousand
// terms. Nothing but that budget stands between a longer chain and its value.
test('a chain of any length compiles, emits and formats, and runs within the work budget', () => {
  const sum = (count) =>
    program(Array.from({ length: count }, (_, i) => (i % 2 ? 'm' : 'n')).join(' + '))
  const long = sum(250000)
  assert.match(emitReact(compile(long)), /"k":"chain"/)
  assert.equal(formatFrame(formatFrame(long)), formatFrame(long))

  const terms = 60000
  const m = mount(compile(sum(terms)))
  assert.equal(m.getSnapshot().derived.x, (terms / 2) * 3 + (terms / 2) * -2)
  m.dispose()
  const all = compile(program(Array(terms).fill('on').join(' && ')))
  assert.equal(mount(all).getSnapshot().derived.x, true)
  const text = compile(program(Array(20000).fill('"a"').join(' + ')))
  assert.equal(mount(text).getSnapshot().derived.x.length, 20000)
  const mixed = compile(program('n' + ' - 1 + 1'.repeat(terms / 2)))
  assert.equal(mount(mixed, { props: { n: 5 } }).getSnapshot().derived.x, 5)
})

test('a long chain costs the work it always did', () => {
  // Two hundred thousand steps are allowed for one update. Each operator and
  // each operand is one of them, whether or not the chain is one node.
  const over = compile(program(Array(120000).fill('n').join(' + ')))
  assert.throws(() => mount(over), /Work limit reached/)
})

test('Direct writes a short chain and leaves a long one to the general renderer', () => {
  const source = (expression) =>
    `component A(start: Int = 1) { state n: Int = start\n action up() { edit { n = ${expression} } }\n view { Column { Text("{n}") Button("x", onPress: up) } } }`
  let reason = null
  const options = { direct: true, onDirectFallback: (why) => (reason = why) }
  const short = emitReact(compile(source('n * 2 * 3 + 1 - 1')), options)
  assert.equal(reason, null)
  assert.match(short, /Math\.imul\(Math\.imul\(/)
  emitReact(compile(source(Array(200).fill('n').join(' + '))), options)
  assert.match(reason, /a chain of more than 128 operators/)
})
