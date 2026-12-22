import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { compile } from '../src/check.mjs'
import { compileProject } from '../src/project.mjs'
import { emitDeclarations } from '../src/declarations.mjs'

const studio = `record Item { id: Int, title: String }
type Choice<T> = Missing | Selected(T)
type Modal = Closed | Open(Choice<List<Item>>, Bool)
source api.search(query: String) -> List<Item>

react component Picker(
    label: String, options: List<Item>, value: Choice<Item>,
    onChange: Action<Item>, showNames: Bool = true, icon: View?
)
component Studio(
    options: List<Item>, value: Choice<Item>,
    onChange: Action<Item>, children: View, toolbar: View?,
    label: String = "Select", onClose: Action,
    modal: Modal, amount: Binding<Int>
) {
    view {
        slot toolbar
        Picker(label, options, value, onChange) { slot icon { Text("Go") } }
        slot children
        Button("Close", onPress: onClose)
    }
}`
const types = (text) => emitDeclarations(compile(text))

test('declarations cover entry props, defaults, slot optionality and payload types', () => {
  const ir = compile(studio)
  const before = JSON.stringify(ir)
  const out = emitDeclarations(ir)
  assert.equal(JSON.stringify(ir), before)
  assert.equal(emitDeclarations(JSON.parse(before)), out)
  assert.equal(types('// move declarations\n' + studio), out)
  assert.match(out, /readonly children: React\.ReactNode/)
  assert.match(out, /readonly toolbar\?: React\.ReactNode/)
  assert.match(out, /readonly label\?: string/)
  assert.match(out, /readonly onClose: \(\) => void/)
  assert.match(out, /readonly onChange: \(value: FrameItem\) => void/)
  assert.match(out, /readonly amount: Binding<number>/)
  assert.match(out, /readonly options: ReadonlyArray<FrameItem>/)
  assert.match(
    out,
    /readonly tag: "Open", readonly values: readonly \[FrameChoice<ReadonlyArray<FrameItem>>, boolean\]/
  )
  assert.match(out, /readonly tag: "Selected", readonly values: readonly \[T\]/)
  assert.match(out, /readonly tag: "Missing", readonly values: readonly \[\]/)
  assert.doesNotMatch(out, /:\s*any\b/)
})

test('the default app needs a registry, a configured app accepts a registry override', () => {
  const out = types(studio)
  assert.match(
    out,
    /export type PickerProps = \{[^}]*readonly showNames: boolean[^}]*readonly icon\?: React\.ReactNode/
  )
  assert.match(out, /readonly Picker: React\.ComponentType<PickerProps>/)
  assert.match(out, /readonly components: Components/)
  assert.match(
    out,
    /configure\(options: Options & \{ components: Components \}\): React\.ComponentType<ConfiguredProps>/
  )
  assert.match(out, /configure\(options\?: Options\): React\.ComponentType<Props>/)
  assert.match(out, /export default App/)
})

test('component references inside slot bodies are found and unreachable externs are omitted', () => {
  const out = types(`
    react component Unused(label:String)
    component Container(children:View) { view{slot children} }
    component Sample() {
      view { Container { if true { Label("Hello") } } }
    }
    react component Label(text:String)
  `)
  assert.match(out, /readonly Label: React\.ComponentType<LabelProps>/)
  assert.doesNotMatch(out, /Unused/)
  assert.doesNotMatch(out, /readonly children:/)
})

test('the default palette implementation makes only its exact host signature optional', () => {
  const code = `
    react component PaletteTabs(label:String, value:String, options:List<String>, onChange:Action<String>)
    component Main(pick:Action<String>) {
      view{ PaletteTabs("Select","Iris",["Iris"],pick) }
    }
  `
  const out = types(code)
  assert.match(out, /readonly PaletteTabs\?: React\.ComponentType<PaletteTabsProps>/)
  assert.match(out, /readonly components\?: Components \| undefined/)
  const changed = types(code.replace('onChange:', 'onPick:'))
  assert.match(changed, /readonly PaletteTabs: React\.ComponentType<PaletteTabsProps>/)
  assert.match(changed, /readonly components: Components/)
})

test('linked types use public names, distinguish same-named records and preserve tags', () => {
  const ir = compileProject(
    {
      'A.frame': 'export record Entry { id:Int } export type Maybe<T> = Some(T) | Empty',
      'B.frame': 'export record Entry { caption:String }',
      'App.frame': `import { Entry as Left, Maybe } from "./A"
      import { Entry as Right } from "./B"
      component Main(left: Maybe<Left>, right: Right) { view {} }`
    },
    'App'
  )
  const out = emitDeclarations(ir)
  assert.match(out, /readonly left: FrameMaybe<FrameEntry>/)
  assert.match(out, /readonly right: FrameEntry2/)
  assert.match(out, /readonly tag: "Some", readonly values: readonly \[T\]/)
  assert.doesNotMatch(out, /__Fm_/)
})

test('registries use public host names despite module aliases', () => {
  const out = emitDeclarations(
    compileProject(
      {
        'Host.frame': 'export react component Picker(value:Int)',
        'App.frame': `import { Picker as Control } from "./Host"
          component App(){ view { Control(2) } }`
      },
      'App'
    )
  )
  assert.match(out, /readonly Picker: React\.ComponentType<PickerProps>/)
  assert.doesNotMatch(out, /__Fm_|ControlProps/)
})

test('the host API exposes checked sources, theme and part names, bindings and style options', () => {
  const out = types(studio.replace('Button("Close",', 'Button("Close", part: close,'))
  assert.match(
    out,
    /readonly "api\.search": Source<\{ readonly query: string \}, ReadonlyArray<FrameItem>>/
  )
  assert.match(out, /readonly partProps\?: Partial<Record<"close", PartProps>>/)
  assert.match(out, /readonly style\?: React\.CSSProperties/)
  for (const name of ['querySource', 'jsonSource', 'createResourceCache', 'cssText'])
    assert.ok(out.includes(name))
})

test('declarations reject React-reserved entry inputs and avoid alias collisions', () => {
  for (const name of ['key', 'ref']) {
    const ir = compile('component Screen(' + name + ':String){view{}}')
    assert.throws(() => emitDeclarations(ir), { code: 'E1009' })
  }
  const out = types('react component Part(title:String) component App(){view{ Part("Title") }}')
  assert.match(out, /readonly Part: React\.ComponentType<PartProps2>/)
})

test('types CLI writes a sibling declaration and protects both source and existing files', (t) => {
  const cli = fileURLToPath(new URL('../bin/frame.mjs', import.meta.url))
  const dir = mkdtempSync(join(tmpdir(), 'frame-types-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'Studio.frame')
  writeFileSync(file, studio)
  function run(...args) {
    return spawnSync(process.execPath, [cli, 'build', 'Studio.frame', '--target', 'types', ...args], {
      cwd: dir,
      encoding: 'utf8'
    })
  }
  const first = run()
  assert.equal(first.status, 0, first.stderr)
  assert.equal(readFileSync(join(dir, 'Studio.d.mts'), 'utf8'), types(studio))
  assert.match(run().stderr, /--force/)
  assert.equal(run('--force').status, 0)
  assert.equal(run('-o', 'Renamed.d.mts').status, 0)
  assert.equal(readFileSync(join(dir, 'Renamed.d.mts'), 'utf8'), types(studio))
  assert.notEqual(run('--force', '-o', 'Studio.frame').status, 0)
  assert.equal(readFileSync(file, 'utf8'), studio)
})
