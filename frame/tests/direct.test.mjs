import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { compile } from '../src/check.mjs'
import { mount } from '../src/index.mjs'
import { emitReact, emitReactClient } from '../src/web.mjs'
const src = `component Score(start:Int=9) {
 state score = start
 action minus(){ edit { score -= 2 } }
 view { Title("Points {score}") Button("Subtract",onPress:minus) }
}`
test('Direct uses slot names and preserves client exports', () => {
  const ir = compile(src)
  const js = emitReact(ir, { direct: true })
  assert.match(js, /s0=\(s0-\(2\)\)\|0/)
  assert.doesNotMatch(js, /const program|localEngine/)
  for (const name of ['configure', 'jsonSource', 'querySource', 'createResourceCache'])
    assert.ok(js.includes('export function ' + name))
  assert.ok(emitReactClient(ir, { direct: true }).startsWith("'use client'"))
  assert.ok(emitReact(ir).includes('const program'))
})
test('Unsupported expressions use original output', () => {
  for (const input of [
    src.replace('score -= 2', 'score = score / 2'),
    src.replace('score -= 2', 'score = max(score, 2)')
  ]) {
    const ir = compile(input)
    assert.equal(emitReact(ir, { direct: true }), emitReact(ir))
  }
})

test('nested layouts, boolean bindings and transitive lets specialize together', () => {
  const ir = compile(`component Score(start:Int=9, ready:Bool=false) {
   state score = start
   state active = ready
   let doubled = score * 2
   let valid = doubled >= 2 && !active
   action flip() { edit { active = !active } }
   view { Column { Title("{doubled} {valid}") Row { Toggle("On",bind active) Button("Flip",onPress:flip) } } }
 }`)
  const js = emitReact(ir, { direct: true })
  assert.match(js, /function DirectFrame/)
  assert.match(js, /Math.imul/)
  assert.match(js, /defaultChecked/)
  assert.equal(emitReact(ir, { direct: true, local: false }), emitReact(ir, { local: false }))
})
test('direct refuses live prop dependencies, unsafe arithmetic and unsupported trees', () => {
  for (const text of [
    src.replace('Points {score}', 'Points {start}'),
    src.replace('score -= 2', 'score = score % 2'),
    src.replace('Title("Points {score}")', 'if score > 0 { Text("OK") }')
  ]) {
    const ir = compile(text)
    assert.equal(emitReact(ir, { direct: true }), emitReact(ir))
  }
})

test('build reports Direct selection and preserves maps and unsupported output', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'frame-direct-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'Score.frame'),
    out = join(dir, 'Score.mjs')
  const cli = fileURLToPath(new URL('../bin/frame.mjs', import.meta.url))
  function build(target, ...flags) {
    const log = execFileSync(
      process.execPath,
      [cli, 'build', file, '--target', target, '--force', '-o', out, ...flags],
      { encoding: 'utf8' }
    )
    return { log, js: readFileSync(out, 'utf8') }
  }
  writeFileSync(file, src)
  const client = build('react-client', '--direct')
  assert.match(client.log, /specialized React/)
  assert.match(client.js, /^'use client'/)
  assert.match(client.js, /function DirectFrame/)
  const mapped = build('react', '--direct', '--source-map')
  assert.match(mapped.log, /fallback .*source maps/)
  assert.equal(mapped.js, build('react', '--source-map').js)
  const other = spawnSync(process.execPath, [cli, 'build', file, '--target', 'html', '--direct'], {
    encoding: 'utf8',
    cwd: dir
  })
  assert.equal(other.status, 1)
  assert.match(other.stderr, /React target/)
  writeFileSync(file, src.replace('Points {score}', 'Points {start}'))
  const fallback = build('react', '--direct')
  assert.match(fallback.log, /fallback .*live binding/)
  assert.equal(fallback.js, build('react').js)
})

test('invalid slider ranges preserve the regular runtime error path', () => {
  const slider = (range) =>
    compile(`component Step() {
     state value = 5
     view { Slider("Step", bind value, range: ${range}) }
  }`)
  const regular = slider('7..1')
  assert.equal(emitReact(regular, { direct: true }), emitReact(regular))
  for (const limits of ['1..7', '1..1']) {
    assert.match(emitReact(slider(limits), { direct: true }), /function DirectFrame/)
  }
})

// Run a Direct module against stand-ins for React and the page, beside the
// ordinary runtime, and compare what a person would see after each press.
function directApp(source, props = {}) {
  const js = emitReact(compile(source), { direct: true })
  assert.match(js, /function DirectFrame/)
  const body = js.slice(
    js.indexOf('export function configure'),
    js.indexOf('export default configure()')
  )
  const nodes = []
  const h = (type, attrs, ...children) => {
    if (typeof type !== 'string') return { type, children }
    const text = children.filter((c) => typeof c !== 'object').join('')
    const node = {
      type,
      attrs: attrs ?? {},
      disabled: attrs?.disabled ?? false,
      firstChild: text === '' ? null : { data: text }
    }
    Object.defineProperty(node, 'textContent', {
      get: () => node.firstChild?.data ?? '',
      set: (value) => (node.firstChild = { data: value })
    })
    nodes.push(node)
    return node
  }
  const configure = new Function(
    'h',
    'useState',
    'Fragment',
    'cssText',
    body.replace('export function configure', 'return function configure')
  )(h, (start) => [start()], 'fragment', '')
  configure()(props)
  for (const node of nodes) node.attrs.ref?.(node)
  const buttons = nodes.filter((n) => n.type === 'button')
  return {
    js,
    configure,
    shown: () =>
      nodes
        .filter((n) => ['h2', 'span', 'button'].includes(n.type))
        .map((n) => n.textContent + (n.type === 'button' && n.disabled ? ' (off)' : '')),
    press(i) {
      // React ignores a button whose first props said disabled. The browser
      // ignores one that is disabled now.
      if (buttons[i].attrs.onClick)
        return buttons[i].attrs.disabled ? false : (buttons[i].attrs.onClick(), true)
      if (buttons[i].disabled) return false
      buttons[i].onclick()
      return true
    },
    force: (i) => buttons[i].onclick?.()
  }
}
function regularApp(source, props = {}) {
  const m = mount(compile(source), { props })
  const flat = (list, out = []) => {
    for (const v of list) {
      if (['Title', 'Text', 'Button'].includes(v.kind)) out.push(v)
      flat(v.children ?? [], out)
    }
    return out
  }
  const buttons = () => flat(m.getSnapshot().view).filter((v) => v.kind === 'Button')
  return {
    shown: () =>
      flat(m.getSnapshot().view).map(
        (v) =>
          (v.args.text ?? v.args.label) +
          (v.kind === 'Button' && v.args.enabled === false ? ' (off)' : '')
      ),
    press(i) {
      const button = buttons()[i]
      if (button.args.enabled === false) return false
      m.dispatch(button.args.onPress)
      return true
    }
  }
}
const gate = `component Gate(start: Int = 1, locked: Bool = false) {
    state stock = start
    state sold = 0
    state closed = locked
    let left = stock - sold
    let value = left * 3
    action sell() { edit { sold += 1 closed = stock - sold == 0 } }
    action restock() { edit { stock += 2 closed = false } }
    action close() { edit { closed = true } }
    action swap() { edit { stock = sold sold = stock stock *= 3 } }
    view {
        Column {
            Title("{left} left, {sold} sold, worth {value}")
            Text("fixed")
            Row {
                Button("Sell", onPress: sell, enabled: left > 0 && !closed)
                Button("Restock {stock}", onPress: restock, enabled: closed || left == 0)
                Button("Close", onPress: close)
                Button("Swap", onPress: swap, enabled: !closed)
            }
        }
    }
}`

test('buttons that enable and disable, and edits of several fields, match the regular runtime', () => {
  for (const props of [{}, { start: 0 }, { start: 3, locked: true }, { start: 2147483647 }]) {
    const direct = directApp(gate, props)
    const regular = regularApp(gate, props)
    assert.deepEqual(direct.shown(), regular.shown())
    const seen = new Set()
    let seed = 5 + ((props.start ?? 0) % 1000)
    for (let step = 0; step < 500; step++) {
      seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff
      const button = (seed >> 8) % 4
      assert.equal(direct.press(button), regular.press(button), 'press ' + step)
      assert.deepEqual(direct.shown(), regular.shown(), 'after press ' + step)
      seen.add(direct.shown().slice(2).join())
    }
    // The walk reaches buttons in both states.
    assert.ok(seen.size > 3, [...seen].join(' | '))
  }
  const direct = directApp(gate, { start: 0 })
  // A button that starts disabled listens in the browser, not through React,
  // and a press sent to it by a script while disabled does nothing.
  assert.match(direct.js, /disabled:\(!/)
  const before = direct.shown()
  direct.force(0)
  assert.deepEqual(direct.shown(), before)
  assert.equal(direct.press(1), true)
  assert.equal(direct.press(0), true)
  assert.deepEqual(direct.shown().slice(0, 1), ['1 left, 1 sold, worth 3'])
})

test('a fallback says what in the component needs the regular renderer', () => {
  const why = (source) => {
    let reason = 'direct'
    emitReact(compile(source), { direct: true, onDirectFallback: (text) => (reason = text) })
    return reason
  }
  const cases = [
    [src, 'direct'],
    [src.replace('score -= 2', 'score = score / 2'), 'division, which can fail'],
    [src.replace('Points {score}', 'Points {start}'), 'a live binding reads a prop'],
    [
      src.replace('Title("Points {score}")', 'if score > 0 { Text("OK") }'),
      'a view that appears or repeats, such as if or for'
    ],
    [
      src
        .replace('state score = start', 'state score = start state name = "a"')
        .replace('Points {score}', '{name} {score}'),
      'a value that is not an Int or a Bool, here String'
    ],
    [
      src.replace('start:Int=9', 'start:Int=9, name:String="a"'),
      'the input name is not an Int or a Bool with a written default'
    ],
    [
      src.replace('score -= 2', 'score = max(score, 2)'),
      'an expression Direct does not write, such as a call'
    ],
    [
      src.replace('Button("Subtract",onPress:minus)', 'Slider("S", bind score, 9..1)'),
      'the slider range must ascend'
    ],
    [src + ' component App() { view { Score() } }', 'the component needs the general renderer']
  ]
  for (const [source, reason] of cases) assert.equal(why(source), reason)
})

test('a Direct module refuses profiling', () => {
  // A trace that silently recorded nothing would read as no work at all. The
  // build test above covers source maps, which select the regular renderer.
  const { configure } = directApp(gate)
  assert.throws(() => configure({ onProfile() {} }), /Build without --direct to enable update profiling/)
  assert.equal(typeof configure({}), 'function')
})
