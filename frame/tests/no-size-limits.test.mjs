// The compiler has no limit on the size of what it is given. Each test here
// passes a size that an earlier fixed limit refused.
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { compile, compileProject, mount } from '../src/index.mjs'
import { openProject } from '../src/project-node.mjs'
import { createProjectCompiler, projectFileIR } from '../src/project.mjs'
import { formatFrame } from '../src/format.mjs'
import { complete } from '../src/editor.mjs'
import { checkTests } from '../src/test-syntax.mjs'
import { completeTests } from '../src/test-editor.mjs'
import { emitCSS } from '../src/design.mjs'

const seq = (n, make) => Array.from({ length: n }, (_, i) => make(i))
const card = (i) => `component Card${i}(n: Int) {
    state taps = 0
    action tap() { edit { taps += 1 } }
    view { Column { Text("Card ${i}: {n + taps}") Button("Tap", onPress: tap) } }
}
`

test('one source file can be longer than 100,000 characters', () => {
  const source = seq(900, card).join('') + 'component App() { view { Card0(n: 1) Card899(n: 2) } }\n'
  assert.ok(source.length > 100000)
  const ir = compile(source)
  assert.equal(ir.components.length, 901)
  const m = mount(ir)
  assert.equal(m.getSnapshot().view.length, 2)
  m.dispose()
  // The formatter and the editor read it too.
  const formatted = formatFrame(source)
  assert.ok(formatted.length > 100000)
  assert.equal(formatFrame(formatted), formatted)
  const at = source.lastIndexOf('Card899(n: 2)') + 'Card899'.length
  assert.deepEqual(
    complete(source, at, { ir }).items.map((item) => item.name),
    ['Card899']
  )
})

test('a project can have more than 256 files and more than 1,000,000 characters', () => {
  const files = {}
  const pad = '// ' + 'x'.repeat(3000) + '\n'
  for (let i = 0; i < 400; i++) files[`Card${i}.frame`] = pad + 'export ' + card(i)
  files['App.frame'] =
    seq(400, (i) => `import { Card${i} } from "./Card${i}"`).join('\n') +
    '\ncomponent App() { view { Card0(n: 1) Card399(n: 2) } }\n'
  assert.ok(Object.values(files).reduce((sum, text) => sum + text.length, 0) > 1000000)
  const ir = compileProject(files, 'App.frame', { wasm: false })
  assert.equal(ir.components.length, 401)
})

test('a module path can be longer than 512 characters', () => {
  const deep = seq(60, () => 'a-long-folder').join('/')
  assert.ok(deep.length > 512)
  const ir = compileProject(
    {
      [deep + '/Greeting.frame']: 'export fn hello(name: String) -> String = "Hello {name}"',
      'App.frame': `import { hello } from "./${deep}/Greeting"\ncomponent App() { view { Text(hello("Ada")) } }`
    },
    'App.frame',
    { wasm: false }
  )
  const m = mount(ir)
  assert.equal(m.getSnapshot().view[0].args.text, 'Hello Ada')
  m.dispose()
})

test('a list written in source can have more than 2,048 items', () => {
  const ir = compile(`component App() {
    let xs = [${seq(5000, (i) => i).join(', ')}]
    view { Text("{count(xs)} {sum(xs)}") }
}`)
  const m = mount(ir)
  assert.equal(m.getSnapshot().view[0].args.text, '5000 12497500')
  m.dispose()
})

test('one component tree can have more than 512 instances written out', () => {
  const ir = compile(
    card(0) + `component App() { view { ${seq(700, (i) => `Card0(n: ${i})`).join(' ')} } }`
  )
  const m = mount(ir)
  assert.equal(m.getSnapshot().view.length, 700)
  m.dispose()
})

test('a model can have more than 512 members', () => {
  const ir = compile(`model Big() {
${seq(400, (i) => `    state s${i} = ${i}`).join('\n')}
${seq(400, (i) => `    action a${i}() !{State} { edit { s${i} += 1 } }`).join('\n')}
}
component App() {
    own big = Big()
    view { Text("{big.s399}") Button("Add", onPress: big.a399()) }
}`)
  const m = mount(ir)
  assert.equal(m.getSnapshot().view[0].args.text, '399')
  m.dispose()
})

test('style conditions nest more than four deep, and a repeated one is still refused', () => {
  const nest = (conditions) =>
    `theme Paper { colors { ink = #111111 } }
style deep: Text {
    color: colors.ink
${conditions.map((c, i) => ' '.repeat(4 * (i + 1)) + `when ${c} {`).join('\n')}
${' '.repeat(4 * (conditions.length + 1))}opacity: 0.5
${conditions.map((_, i) => ' '.repeat(4 * (conditions.length - i)) + '}').join('\n')}
}
component App() { view { Text("x", style: deep) } }`
  const five = ['hover', 'focus', 'pressed', 'focusWithin', 'focusVisible']
  const ir = compile(nest(five))
  assert.match(emitCSS(ir), /opacity:\s*0?\.5/)
  assert.throws(() => compile(nest(['hover', 'focus', 'hover'])), { code: 'E0803' })
})

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'frame-sizes-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const put = (file, contents) => {
    mkdirSync(dirname(join(root, file)), { recursive: true })
    writeFileSync(join(root, file), contents)
  }
  const project = openProject(join(root, 'App.frame'), createProjectCompiler())
  return { put, check: () => project.compile({ library: true, wasm: false }) }
}

test('a checked host function can be longer than 64 KiB and deeper than the old bounds', (t) => {
  const { put, check } = fixture(t)
  // 400 terms is past the old bound of 128 parts, and the comment is past 64 KiB.
  const terms = seq(400, (i) => `(n + ${i})`).join(' + ')
  put('host.mjs', `// ${'x'.repeat(70000)}\nexport function total(n) { return ${terms} }\n`)
  put(
    'App.frame',
    'js fn total(n: Int) -> Int pure from "./host.mjs"\nexport fn read(n: Int) -> Int = total(n)'
  )
  assert.ok(check())
  const nested = '('.repeat(60) + 'n' + ' + 1)'.repeat(60)
  put('host.mjs', `export function total(n) { return ${nested} }\n`)
  assert.ok(check())
})

test('an imported type can nest lists more than eight deep, and one that holds itself is refused', (t) => {
  const { put, check } = fixture(t)
  put(
    'Shapes.d.mts',
    `export function deep(): number${'[]'.repeat(10)}
export type Tree = Tree[]
export function tree(): Tree
`
  )
  put('App.frame', 'import { deep } from "./Shapes.mjs"\ncomponent App(){view{}}')
  const ir = projectFileIR(check(), 'App.frame')
  assert.equal(
    ir.functions.find((f) => f.name === 'deep').result,
    'List<'.repeat(10) + 'Int' + '>'.repeat(10)
  )
  put('App.frame', 'import { tree } from "./Shapes.mjs"\ncomponent App(){view{}}')
  assert.throws(check, { code: 'E1803', message: /holds itself/ })
})

test('a test file can be longer than 100,000 characters', () => {
  const ir = compile('component App(n: Int) { view { Text("n {n}") } }')
  const text =
    'import "./App.frame"\n' +
    seq(2500, (i) => `test "case ${i}" {\n    mount App(n: ${i})\n    expect Text("n ${i}")\n}\n`).join(
      ''
    )
  assert.ok(text.length > 100000)
  assert.equal(checkTests(text, ir).cases.length, 2500)
  const at = text.lastIndexOf('mount App') + 'mount Ap'.length
  assert.ok(completeTests(text, at, { ir }).items.length > 0)
})

test('the editor completes in a file of thousands of declarations', () => {
  const source = seq(3000, card).join('') + 'component App() { view { Car } }\n'
  const ir = compile(source.replace(' Car }', ' }'))
  const result = complete(source, source.lastIndexOf('Car') + 3, { ir })
  assert.equal(result.items.length, 3000)
  assert.equal(result.prefix, 'Car')
  // A mistake on one very long line is still found and reported.
  const long =
    'component A() { view { Text(' + '"x" '.repeat(40000) + ') } }\ncomponent B() { view { } }'
  assert.throws(() => compile(long), { code: 'E0100' })
})
