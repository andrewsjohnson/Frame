import test from 'node:test'
import assert from 'node:assert/strict'
import {
  compileProject,
  createProjectCompiler,
  projectDependencies,
  projectFileIR,
  projectLocation
} from '../src/project.mjs'

const frame = 'App.frame'
const fixture = {
  'Controls.frame': `export record Item { title: String, id: Int }
    export react component Picker(value: Item, onChange: Action<Item>)
    export react component Banner(children: View, icon: View?)`,
  'Layout.frame': `fn caption() -> String = "Private"
    export component Panel(children: View, tools: View?) {
      view { Row { Title(caption()) slot tools } slot children }
    }`,
  [frame]: `import {Item as Preset, Picker as Choose, Banner} from "./Controls"
    import {Panel as Section} from "./Layout"
    fn caption(p:Preset)->String = p.title
    component App() {
      state selected = Preset("Iris", 2)
      action pick(item: Preset) { edit { selected = item } }
      view {
        Section {
          slot tools { Choose(selected, onChange: pick) }
          Banner {
            slot icon { Text(selected.title.trim()) }
            Text(selected.caption())
          }
        }
      }
    }`
}

test('aliases resolve to distinct linked components and keep the original React registry key', () => {
  const ir = compileProject(fixture, frame)
  const app = ir.components.find((c) => c.name === ir.entry)
  const [section] = app.views
  const pick = section.slots.find((s) => s.name === 'tools').children[0]
  const banner = section.slots.find((s) => s.name === 'children').children[0]
  assert.equal(pick.react, true)
  assert.equal(pick.hostName, 'Picker')
  assert.equal(banner.hostName, 'Banner')
  assert.equal(banner.react, true)
  assert.equal(ir.components.find((c) => c.name === pick.name).hostName, 'Picker')
  assert.deepEqual(projectLocation(ir, pick.at), { file: frame, at: fixture[frame].indexOf('Choose(') })
  assert.deepEqual(projectDependencies(fixture[frame], frame), ['Controls.frame', 'Layout.frame'])
  const editor = projectFileIR(JSON.parse(JSON.stringify(ir)), frame)
  const choose = editor.components.find((c) => c.name === 'Choose')
  assert.equal(choose.react, true)
  assert.equal(choose.hostName, 'Picker')
  assert.equal(choose.at, -1)
  assert.deepEqual(
    choose.params.map((p) => p.type),
    ['Preset', 'Action<Preset>']
  )
  assert.deepEqual(
    editor.components.find((c) => c.name === 'Section').params.map((p) => p.type),
    ['View', 'View?']
  )
  const controls = projectFileIR(ir, 'Controls.frame')
  assert.equal(
    controls.components.find((c) => c.name === 'Picker').at,
    fixture['Controls.frame'].indexOf('react component Picker')
  )
})

test('project aliases, private helpers, callbacks and type probes keep caller scope across nested slots', () => {
  const ir = compileProject(fixture, frame)
  const root = ir.project.files.find((f) => f.file === frame)
  const panel = ir.components.find((c) => c.name === root.symbols.Section)
  const app = ir.components.find((c) => c.name === ir.entry)
  const slots = app.views[0].slots
  const picker = slots.find((s) => s.name === 'tools').children[0]
  const banner = slots.find((s) => s.name === 'children').children[0]
  assert.equal(
    picker.args.find((a) => a.name === 'onChange').value.type,
    'Action<' + root.symbols.Preset + '>'
  )
  const caller = banner.slots.find((s) => s.name === 'children').children[0].args[0].value
  assert.equal(caller.name, root.symbols.caption)
  assert.notEqual(caller.name, panel.views[0].children[0].args[0].value.name)
  const candidate = fixture[frame].replace('selected.title.trim()', 'selected.__probe()')
  const context = projectFileIR(ir, frame).probe(candidate, candidate.indexOf('__probe'))
  assert.equal(context.receiverType, 'Preset')
  assert.equal(context.locals.find((l) => l.name === 'selected').type, 'Preset')
})

test('an exported host cannot expose a private callback payload and hidden components remain private', () => {
  const entry = 'import {Picker} from "./Controls" component App(){view{}}'
  const lib = 'record Hidden { n:Int } export react component Picker(onChange: Action<List<Hidden>>)'
  const build = (source) => compileProject({ [frame]: entry, 'Controls.frame': source }, frame)
  assert.throws(
    () => build(lib),
    (e) => e.code === 'E0906' && e.file === 'Controls.frame' && e.related.at === 0
  )
  assert.throws(
    () => build(lib.replace('export ', '')),
    (e) => e.code === 'E0905' && e.file === frame && e.related.file === 'Controls.frame'
  )
  assert.throws(() => build('export react fn Picker()->Int = 1'), {
    code: 'E0901',
    file: 'Controls.frame'
  })
})

test('distinct nominal callback payload types are rejected even when their exported spellings match', () => {
  const lib = 'export record Entry { title: String }'
  const sources = {
    'A.frame': lib + ' export react component Choice(onPick:Action<Entry>)',
    'B.frame': lib,
    [frame]: `import {Choice} from "./A"
      import {Entry} from "./B"
      component App(){
        state note=""
        action choose(e:Entry){ edit { note=e.title } }
        view { Choice(onPick:choose) }
      }`
  }
  assert.throws(
    () => compileProject(sources, frame),
    (e) => {
      assert.equal(e.file, frame)
      assert.ok(!e.message.includes('__Fm_'), e.message)
      assert.ok(e.at >= sources[frame].indexOf('Choice(onPick:'), e.message)
      return true
    }
  )
})

test('duplicate registry keys require compatible prop contracts, including callbacks, defaults and slots', () => {
  const app = `import {Box as One} from "./A" import {Box as Two} from "./B" component App(){view{}}`
  const lib = 'export react component Box(label:String="Hello", onChoose:Action<Int>, children:View?)'
  const second = 'export react component Box(children:View?, onChoose:Action<Int>, label:String="Hey")'
  const build = (b) => compileProject({ [frame]: app, 'A.frame': lib, 'B.frame': b }, frame)
  const ir = build(second)
  assert.equal(ir.components.filter((x) => x.hostName === 'Box').length, 2)
  for (const b of [
    second.replace('View?', 'View'),
    second.replace('Int', 'String'),
    second.replace('="Hey"', ''),
    second.replace('label', 'text')
  ]) {
    assert.throws(
      () => build(b),
      (e) => {
        assert.equal(e.code, 'E0907')
        assert.equal(e.file, 'B.frame')
        assert.equal(e.at, b.indexOf('react'))
        assert.equal(e.related.file, 'A.frame')
        assert.equal(e.related.at, lib.indexOf('react'))
        assert.match(e.message, /Box/)
        return true
      }
    )
  }
})

test('renderable entry survives a following host declaration and public signatures track host and slot changes', () => {
  const files = {
    [frame]:
      'import {Panel} from "./Part" component App(){ view{ Panel {Text("Hello")} } } react component After(label:String)',
    'Part.frame': 'export component Panel(children:View){ view{slot children} }'
  }
  const build = createProjectCompiler()
  const a = build(files, frame)
  assert.equal(a.entry, 'App')
  files['Part.frame'] = 'export react component Panel(children:View)'
  const b = build(files, frame)
  assert.equal(b.entry, 'App')
  assert.deepEqual(build.stats.interfacesChanged, ['Part.frame'])
  assert.deepEqual(build.stats.reused, [frame])
  assert.equal(b.components.find((c) => c.name === b.entry).views[0].hostName, 'Panel')
  files['Part.frame'] = files['Part.frame'].replace('View', 'View?')
  build(files, frame)
  assert.deepEqual(build.stats.interfacesChanged, ['Part.frame'])
  files['Part.frame'] = '// unchanged API\n' + files['Part.frame']
  build(files, frame)
  assert.deepEqual(build.stats.interfacesChanged, [])
})

test('aliased slot diagnostics link to the declaring module and correctly identify the caller slot', () => {
  const app = fixture[frame].replace('slot tools', 'slot toolz')
  assert.throws(
    () => compileProject({ ...fixture, [frame]: app }, frame),
    (e) => {
      assert.equal(e.code, 'E1001')
      assert.equal(e.file, frame)
      assert.equal(e.at, app.indexOf('toolz'))
      assert.match(e.message, /Layout.frame::Panel/)
      assert.equal(e.related.file, 'Layout.frame')
      assert.equal(e.related.at, fixture['Layout.frame'].indexOf('component Panel'))
      return true
    }
  )
})

test('the local editor maps a shared React default expression once for repeated host calls', () => {
  const app = `import { Panel } from "./Layout"
    react component Badge(label:String="Hi")
    component App(){view{Panel {Badge() Badge()}}}`
  const ir = compileProject({ 'Layout.frame': fixture['Layout.frame'], [frame]: app }, frame)
  const view = projectFileIR(ir, frame)
  const [panel] = view.components.find((c) => c.name === 'App').views
  for (const badge of panel.slots[0].children) {
    assert.equal(badge.args[0].value.at, app.indexOf('"Hi"'))
  }
})
