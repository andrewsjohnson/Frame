import test from 'node:test'
import assert from 'node:assert/strict'
import { compile, mount } from '../src/index.mjs'
import { scan } from '../src/parser.mjs'
import { complete } from '../src/editor.mjs'
import { formatFrame } from '../src/format.mjs'
import { emitReact } from '../src/web.mjs'
import { indexLocals } from '../tools/local-symbols.mjs'

const wrap = (body) =>
  `component A(name: String = "Ada", on: Bool = true) {\nstate s = "a"\nstate xs = ["a", "b"]\n${body}\n}`
const text = (value, props) => {
  const m = mount(compile(wrap(`view { Text(${value}) }`)), { props })
  try {
    return m.getSnapshot().view[0].args.text
  } finally {
    m.dispose()
  }
}
const error = (body) => {
  try {
    compile(wrap(body))
  } catch (e) {
    return e.code + ' ' + e.message
  }
  return 'ok'
}

test('interpolations can contain quoted text', () => {
  assert.equal(text('"[{if on { "yes" } else { "no" }}]"'), '[yes]')
  assert.equal(text('"[{if on { "yes" } else { "no" }}]"', { on: false }), '[no]')
  assert.equal(text('"{s == "a"} {s.contains("z")} {name + "!"}"'), 'true false Ada!')
  assert.equal(text('"{xs.reduce("", (all, x) => all + x)}"'), 'ab')
  assert.equal(
    text('"{if on { "hi {name}, {if s == "a" { "A" } else { "B" }}" } else { "no" }}"'),
    'hi Ada, A'
  )
})

test('braces that are only text keep their meaning', () => {
  assert.equal(text('"{" + name + "}"'), '{Ada}')
  assert.equal(text('"open {" + "x}"'), 'open {x}')
  assert.equal(text('"b {(" + ")} c"'), 'b {()} c')
  assert.equal(text('"\\{name\\} is {name}"'), '{name} is Ada')
  assert.equal(text('"a\\\\{name}"'), 'a\\Ada')
  assert.deepEqual(
    scan('f("{a", b, "c}")')
      .filter((t) => t.k === 'string')
      .map((t) => t.v),
    ['"{a"', '"c}"']
  )
})

test('an interpolation can start with a quote', () => {
  assert.equal(text('"{"hi " + name}"'), 'hi Ada')
  assert.equal(text('"{"[" + name + "]"} {"a" == s} {" b ".trim()}"'), '[Ada] true b')
  assert.equal(text('"{", " + name + ", "}"'), ', Ada, ')
  assert.equal(text('"{"{name}!" + s}"'), 'Ada!a')
  assert.equal(text('"{"hi"}"'), 'hi')
})

test('strings joined around a brace stay separate', () => {
  assert.equal(text('"{" + name + " + " + s + "}"'), '{Ada + a}')
  assert.equal(text('"{" + name + " + x}"'), '{Ada + x}')
  assert.equal(text('"{x == " + name + "}"'), '{x == Ada}')
  assert.equal(text('"{".trim() + " + " + s + "}"'), '{ + a}')
  const strings = (code) => scan(code).filter((t) => t.k === 'string').length
  assert.equal(strings('["{", "}"]'), 2)
  assert.equal(strings('["{", " + ", "}"]'), 3)
  assert.equal(strings('f("{", a, " + ", b, "}")'), 3)
  assert.equal(strings('f(g("{") + g(" + ") + "}")'), 3)
  assert.equal(strings('{ "{" Text(x) "}" }'), 2)
})

test('errors inside quoted interpolations point at the code', () => {
  assert.match(error('view { Text("{if on { "a" }}") }'), /^E0605 .*needs an else/)
  const source = wrap('view { Text("{missing + "x"}") }')
  assert.throws(
    () => compile(source),
    (e) => e.message === 'Unknown name missing' && e.at === source.indexOf('missing')
  )
  assert.match(error('view { Text("abc) }'), /^E0100 Unclosed string/)
})

test('deep and unbalanced text is read in time that grows with its length', () => {
  const nest = (open, middle, close) => (n) => open.repeat(n) + middle + close.repeat(n)
  const hostile = {
    'unclosed quotes': (n) => '{a"'.repeat(n),
    'only opening braces': (n) => '{'.repeat(n),
    'opening if braces': (n) => '{if{'.repeat(n),
    'calls nested in strings': nest('{a("', 'x', '")}'),
    'braces round a string': nest('{', '"x"', '}'),
    'braces after a name': nest('{x', '"s"', '}'),
    'parentheses round a string': (n) => '{' + '('.repeat(n) + '"s"' + ')'.repeat(n) + '}',
    'ifs that each fail late': nest('{if a ', '{ "s" }', ' else }'),
    'ifs that each lack an else': nest('{if a ', '{ "s" }', ' }'),
    'strings to keep separate': nest('{" + ', 'x', ' + "}'),
    'many small interpolations': (n) => '{a("x")}'.repeat(n),
    // Every quote escaped, as in a document pasted into a string.
    'a pasted document': (n) =>
      JSON.stringify(Array.from({ length: n / 4 }, (_, id) => ({ id, more: { x: ['a'] } })))
        .replaceAll('\\', '\\\\')
        .replaceAll('"', '\\"')
  }
  // Each of these took seconds or minutes at this size before text was read
  // once per place. A generous bound still catches a return of that growth.
  for (const [name, make] of Object.entries(hostile)) {
    const started = performance.now()
    try {
      scan('"' + make(20000) + '"')
    } catch {}
    const took = performance.now() - started
    assert.ok(took < 4000, name + ' took ' + Math.round(took) + ' ms')
  }
})

test('text inside text has no limit on its length, its quoted parts or its depth', () => {
  // More than 64 quoted parts in one interpolation.
  const arms = Array.from({ length: 200 }, (_, i) => `"${i}" => "v${i}"`).join(' ')
  assert.equal(text(`"{match name { ${arms} else => "other" }}"`, { name: '137' }), 'v137')
  // An interpolation longer than 2,048 characters.
  const long = 'y'.repeat(5000)
  assert.equal(text(`"{if on { "${long}" } else { "n" }}"`, { on: true }), long)
  // Strings nested twenty deep.
  let nested = '"x"'
  for (let i = 0; i < 20; i++) nested = `"${i}{if on { ${nested} } else { "n" }}"`
  assert.equal(text(nested, { on: true }), Array.from({ length: 20 }, (_, i) => 19 - i).join('') + 'x')
})

test('text the scan reads as one string is parsed as that string', () => {
  // The scan and the parser used to work out the parts of a string apart,
  // and could disagree. They now share one answer for each place.
  assert.equal(text('"{"" == "{"}{"}" + ""}{"'), 'false}{')
  assert.equal(text('"{name + "{{("" == "}")}"}{"'), 'Ada{false{')
})

test('match selects on text with a required else', () => {
  const value = 'match name { "Ada" => "first" "Lin" => "second" else => "other" }'
  assert.deepEqual(
    ['Ada', 'Lin', 'Zed'].map((name) => text(value, { name })),
    ['first', 'second', 'other']
  )
  const m = mount(
    compile(wrap('view { match name { "Ada" => Text("1") else => { Text("2") Text("3") } } }')),
    {
      props: { name: 'x' }
    }
  )
  assert.deepEqual(
    m.getSnapshot().view.map((v) => v.args.text),
    ['2', '3']
  )
  m.dispose()
  const failure = (cases, subject = 's') => error(`view { Text(match ${subject} { ${cases} }) }`)
  assert.match(failure('"a" => "x"'), /^E0604 /)
  assert.match(failure('"a" => "x" "a" => "y" else => "z"'), /^E0603 Repeated case/)
  assert.match(failure('"a" => "x" else => "z" "b" => "y"'), /^E0603 Put else last/)
  assert.match(failure('"{name}" => "x" else => "z"'), /^E0603 A text case/)
  assert.match(failure('"a" => "x" else => "z"', 'on'), /^E0301 /)
  assert.doesNotThrow(() => emitReact(compile(wrap(`view { Text(${value}) }`))))
})

test('a renamed match subject is one occurrence', () => {
  const source = wrap('view { Text(match s { "a" => "x" "b" => "y" else => "z" }) }')
  const at = source.indexOf('match s') + 6
  const s = indexLocals(source, compile(source)).get(at)
  assert.equal(new Set(s.binding.refs.map((r) => r.at)).size, s.binding.refs.length)
})

test('text can be appended in an edit', async () => {
  const m = mount(
    compile(wrap('action go() { edit { s += "-{name}" } } view { Text(s) Button("Go", onPress: go) }'))
  )
  await m.dispatch('go')
  assert.equal(m.getSnapshot().state.s, 'a-Ada')
  m.dispose()
  assert.match(error('action go() { edit { s -= "a" } } view { Text(s) }'), /^E0301/)
})

test('formatting and completion follow nested quotes', () => {
  const source =
    'component A(on: Bool = true) {\n    view {\n        Text("{if on { "yes" } else { "no" }}")\n        match "a" {\n            "a" => Text("1")\n            else => Text("2")\n        }\n    }\n}\n'
  assert.equal(formatFrame(source), source)
  const draft = wrap('view { Text("{if on { "yes" } else { na') + '") } }'
  const names = complete(draft, draft.lastIndexOf('na') + 2).items.map((x) => x.label ?? x.name)
  assert.ok(names.includes('name'), names.join())
  const inside = (body) => {
    const s = wrap(body)
    return complete(s.replace('^', ''), s.indexOf('^')).items.map((x) => x.label ?? x.name)
  }
  assert.ok(inside('view { Text(if on { na^ } else { "b" }) }').includes('name'))
  assert.ok(inside('let a = if on { "x" } else { na^ } view { Text("x") }').includes('name'))
  assert.ok(inside('view { if on { Tex^ } }').includes('Text'))
})
