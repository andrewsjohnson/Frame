import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { compile, createReactHost, emitDeclarations, mount } from '../src/index.mjs'
import { openProject } from '../src/project-node.mjs'
import { auditEffects } from '../tools/effects.mjs'

function project(t) {
  const dir = mkdtempSync(join(tmpdir(), 'frame-rc2-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  function put(file, source) {
    const path = join(dir, file)
    writeFileSync(path, source)
    return path
  }
  return { put, entry: openProject(join(dir, 'Editor.frame')) }
}

const editor = `
import { save as persist } from "./index.mjs"
component Editor() {
  state label = "First"
  single action commit() !{Foreign, Async, Fail, State} {
    let saved = try await persist(arg0: "!", arg0_: label)
    edit { label = saved }
  }
  view { Button(label, onPress: commit) }
}`

test('a type-only star re-export cannot supply a runtime action, even with a signature', (t) => {
  const { put, entry } = project(t)
  put('adapter.d.mts', 'export function save(text:string):Promise<string>')
  put('index.d.mts', 'export type * from "./adapter.mjs"')
  put('Editor.frame', editor.replace('arg0: "!", arg0_: label', 'label'))
  assert.throws(() => entry.compile(), {
    code: 'E1803',
    file: 'Editor.frame',
    at: editor.indexOf('save')
  })
  put('index.d.mts', 'export * from "./adapter.mjs"')
  assert.doesNotThrow(() => entry.compile())
})

test('renamed TS parameters retain call order and aliased promises still require Foreign', async (t) => {
  const { put, entry } = project(t)
  put('index.d.mts', 'export function save($text:string, arg0:string, options?:unknown):Promise<string>')
  put('Editor.frame', editor)
  const ir = entry.compile()
  const [row] = auditEffects(ir, 'Editor.frame')
  assert.equal(row.exportName, 'save')
  assert.equal(row.async, true)
  assert.equal(row.evidence, 'unknown')
  assert.equal(row.loading, 'on action')
  assert.deepEqual(row.effects, ['Foreign'])
  assert.deepEqual(row.paths, [['Editor.frame#Editor.commit', 'persist']])
  const calls = []
  ir.functions[0].load = async () => ({
    async save(...args) {
      calls.push(args)
      return args.join('')
    }
  })
  const machine = mount(ir)
  t.after(() => machine.dispose())
  assert.deepEqual(calls, [])
  assert.equal(await machine.dispatch('commit'), true)
  assert.deepEqual(calls, [['First', '!']])
  assert.equal(machine.getSnapshot().state.label, 'First!')
  put('Editor.frame', editor.replace('Foreign, ', ''))
  assert.throws(() => entry.compile(), { code: 'E1904' })
  put('Editor.frame', editor.replace('as persist', 'as persist assume pure'))
  assert.throws(() => entry.compile(), { code: 'E1902' })
})

test('React options never consume same-named data props or forward them to the DOM', () => {
  const ir = compile(`
    component Panel(style: String, className: String, frameTheme: Int, frameMode: Bool, partProps: Int) {
      view { Text(style) Text(className) }
    }`)
  const props = { style: 'List', className: 'Milestone', frameTheme: 4, frameMode: true, partProps: 2 }
  const react = {
    createElement: (type, props, ...children) => ({ type, props, children }),
    useState: (init) => [init()],
    useEffect: () => {},
    useSyncExternalStore: (_, read) => read(),
    useRef: (current) => ({ current })
  }
  function render(ir, props) {
    const { App } = createReactHost(react, ir)
    let node = App(props)
    while (typeof node.type === 'function') node = node.type(node.props)
    return node
  }
  const tree = render(ir, props)
  assert.equal(tree.props.className, 'frame-component')
  assert.equal(tree.props.style, undefined)
  assert.deepEqual(
    tree.children[1].map((span) => span.children[0]),
    ['List', 'Milestone']
  )
  const styled = render(compile('component Panel(){view{}}'), {
    style: { color: 'red' },
    className: 'custom'
  })
  assert.deepEqual(styled.props.style, { color: 'red' })
  assert.equal(styled.props.className, 'frame-component custom')
})

test('undefined selects defaults on mount and update, with matching exact optional TypeScript props', (t) => {
  const { put } = project(t)
  const ir = compile(`
    type Issue = Offline
    source read(id: Int) -> String throws Issue
    react component Badge(name: String, active: Bool = true)
    component Panel(id: Int, style: String = "List") {
      resource label = read(id).latest() recover { Offline => "Unavailable" }
      view { Badge(style) }
    }
  `)
  const machine = mount(ir, { props: { id: 1, style: undefined }, deferResources: true })
  t.after(() => machine.dispose())
  const args = () => machine.getSnapshot().view[0].args
  assert.deepEqual(args(), { name: 'List', active: true })
  machine.setProps({ id: 1, style: 'Grid' })
  assert.equal(args().name, 'Grid')
  machine.setProps({ id: 1, style: undefined })
  assert.equal(args().name, 'List')
  assert.throws(() => machine.setProps({ id: undefined }), { code: 'R0002' })
  assert.throws(() => machine.setProps({ id: 1, style: null }), /Expected a String/)
  put('Panel.d.mts', emitDeclarations(ir))
  const app = put(
    'Host.mts',
    `
    import type { Props, BadgeProps, Options } from "./Panel.mjs"
    const seeded: Options = { initialResources: [{
      source: "read", contract: null, args: { id: 1 }, fallback: true,
      value: { tag: "Ready", values: ["Unavailable"] }
    }] }
    const base: Props["components"] = { Badge: () => null }
    const first: Props = { id: 1, components: base }
    const next: Props = { ...first, style: undefined }
    const third: Props = { ...first, style: "List" }
    // @ts-expect-error A data prop takes precedence over the CSS option.
    const styled: Props = { ...first, style: { color: "red" } }
    // @ts-expect-error A required field still rejects undefined.
    const missing: Props = { ...first, id: undefined }
    // @ts-expect-error The host control always receives the resolved default.
    const badge: BadgeProps = { name: "List" }
  `
  )
  const ts = createRequire(import.meta.url)('../vendor/typescript/lib/typescript.js')
  const program = ts.createProgram([app], {
    strict: true,
    exactOptionalPropertyTypes: true,
    noEmit: true,
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.NodeNext,
    types: [],
    skipLibCheck: true
  })
  assert.deepEqual(
    ts.getPreEmitDiagnostics(program).map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n')),
    []
  )
})
