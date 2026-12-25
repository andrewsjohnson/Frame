import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { compile, createLivePreview } from '../src/index.mjs'

test('hot replacements release old sessions while retaining edits in the current tree', () => {
  const script = fileURLToPath(new URL('../tools/profile-edits.mjs', import.meta.url))
  const { status, stdout, stderr } = spawnSync(process.execPath, ['--expose-gc', script, '24'], {
    encoding: 'utf8'
  })
  assert.equal(status, 0, stderr + stdout)
  const { tasks, studio } = JSON.parse(stdout)
  assert.equal(tasks.at(-1).edits, 24)
  assert.equal(studio.at(-1).edits, 24)
})

test('Enter accepts a composed character without submitting, then ordinary Enter submits once', () => {
  const ir = compile(`component Note() {
    state title = "青"
    state saves = 0
    action save() { edit { saves += 1 } }
    view { TextField("Title", bind title, onSubmit: save) }
  }`)
  let field
  const react = {
    createElement(type, props) {
      if (typeof type === 'function') return type(props)
      if (type === 'input') field = props
    },
    useSyncExternalStore: (_, get) => get(),
    useState: (v) => [v, () => {}],
    useEffect() {},
    useRef: (current) => ({ current }),
    useId: () => 'id'
  }
  const p = createLivePreview(react, ir)
  try {
    p.Render({ instance: p.m })
    const press = (nativeEvent) => {
      let handled = false
      field.onKeyDown({
        key: 'Enter',
        nativeEvent,
        currentTarget: { value: field.value },
        preventDefault() {
          handled = true
        }
      })
      return handled
    }
    assert.equal(press({ isComposing: true, keyCode: 13 }), false)
    assert.equal(press({ isComposing: false, keyCode: 229 }), false)
    assert.equal(p.m.getSnapshot().state.saves, 0)
    assert.equal(press({ isComposing: false, keyCode: 13 }), true)
    assert.equal(p.m.getSnapshot().state.saves, 1)
  } finally {
    p.dispose()
  }
})
