import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const cli = fileURLToPath(new URL('../bin/frame.mjs', import.meta.url))
const file = 'tests/view/Counter.test.frame'
const source = `import "../../app/Counter.frame"
test "increments" {
    mount Counter()
    press "Add"
    advance 2s
    expect Title("Count 1")
    expect state.n == 1
}
test "fresh mount" {
    mount Counter()
    expect state.n == 0
}`
const app = `import { caption } from "./labels/Caption"
component Counter(){
  state n=0
  action increment(){ edit { n += 1 } }
  view{ Title(caption(n)) Button("Add", onPress:increment) }
}`
const word = 'export fn word() -> String = "Count"'
const leaf = 'app/labels/Word.frame'
function fixture(t) {
  const tmp = mkdtempSync(join(tmpdir(), 'frame-suite-'))
  t.after(() => rmSync(tmp, { recursive: true, force: true }))
  const root = join(tmp, 'project')
  function put(path, text) {
    const target = join(root, path)
    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(target, text)
  }
  put(file, source)
  put('app/Counter.frame', app)
  put(
    'app/labels/Caption.frame',
    `import {word} from "./Word.frame"
export fn caption(n:Int) -> String = word() + " {n}"`
  )
  put(leaf, word)
  const env = { ...process.env }
  delete env.NODE_TEST_CONTEXT
  delete env.NODE_OPTIONS
  const execute = (script, ...args) =>
    spawnSync(process.execPath, [script, ...args], { cwd: root, encoding: 'utf8', env })
  const command = (...args) => execute(cli, ...args)
  function pass(...args) {
    const r = command(...args)
    assert.equal(r.status, 0, r.stdout + r.stderr)
    return r.stdout
  }
  function fail(...args) {
    const r = command(...args)
    assert.equal(r.status, 1, r.stdout + r.stderr)
    return r
  }
  const changed = (...args) => pass('test', '--changed', '--explain', ...args)
  const previous = () => JSON.parse(readFileSync(join(root, '.frame-cache/tests-v1.json'), 'utf8'))
  return { root, tmp, put, execute, pass, fail, changed, previous }
}

test('checking a sidecar counts assertions and virtual time without executing it', (t) => {
  const { root, put, pass, fail } = fixture(t)
  assert.match(pass('check', file), /2 tests · 3 assertions · 2000ms virtual/)
  put(file, source.replace('state.n == 1', 'state.n == 9'))
  assert.match(pass('check', file), /OK/)
  assert.equal(existsSync(join(root, '.frame-cache')), false)
  put(file, source.replace('state.n == 1', 'state.n == false'))
  const bad = fail('check', file)
  assert.match(bad.stderr, /Counter\.test\.frame:7:.*E13/)
  assert.match(bad.stderr, /expect state.n == false\n +\^/)
  put(file, source.replace('expect state.n == 0', ''))
  assert.match(fail('check', file).stderr, /at least one expect/)
})

test('the suite fingerprint follows the checked app and omits comments and offsets', (t) => {
  const { put, pass } = fixture(t)
  const fingerprint = () => pass('check', file, '--fingerprint').trim()
  const initial = fingerprint()
  assert.match(initial, /^[a-f0-9]{64}$/)
  put(file, '// notes\n' + source.replace('2s', '2000ms'))
  put(leaf, '\n' + word)
  assert.equal(fingerprint(), initial)
  put(leaf, word.replace('Count', 'Total'))
  const edited = fingerprint()
  assert.notEqual(edited, initial)
  put(file, source.replace('2s', '4s'))
  assert.notEqual(fingerprint(), edited)
})

test('mixed discovery, direct runs and transitive invalidation share a cache', (t) => {
  const { root, put, pass, changed, previous } = fixture(t)
  put(
    'tests/other.test.mjs',
    `import test from 'node:test'
test('another',()=>{})`
  )
  put('tests/inputs.json', JSON.stringify({ 'other.test.mjs': { inputs: [] } }))
  const first = changed()
  assert.match(first, /PASS +increments · 2 assertions · 2000ms virtual/)
  assert.match(first, /PASS +fresh mount · 1 assertion · 0ms virtual/)
  assert.match(first, /2 ran · 0 reused · 0 failed/)
  assert.equal(previous()[file].passed, 2)
  assert.match(changed(), /0 ran · 2 reused/)
  assert.match(changed(file), /0 ran · 1 reused/)
  const selected = pass('test', file, '--explain')
  assert.match(selected, /1 ran · 0 reused/)
  assert.doesNotMatch(selected, /other\.test/)
  assert.match(changed(), /0 ran · 2 reused/)
  utimesSync(join(root, leaf), 20, 20)
  assert.match(changed(), /0 ran · 2 reused/)
  put(leaf, word + '\n// changed')
  utimesSync(join(root, leaf), 20, 20)
  const update = changed()
  assert.match(update, /changed app\/labels\/Word\.frame/)
  assert.match(update, /1 ran · 1 reused/)
  put('app/Unused.frame', 'incomplete')
  assert.match(changed(), /0 ran · 2 reused/)
  put(file, source.replace('2s', '211ms'))
  assert.match(changed(file), /changed tests\/view\/Counter\.test\.frame/)
  assert.match(changed(), /0 ran · 2 reused/)
})

test('failed assertions print their own line and clear a previous pass while later cases run', (t) => {
  const { put, fail, changed, previous } = fixture(t)
  changed()
  put(file, source.replace('state.n == 1', 'state.n == 8'))
  for (let i = 0; i < 2; i++) {
    const result = fail('test', file, '--changed')
    assert.match(result.stderr, /FAIL +increments/)
    assert.match(result.stderr, /Counter\.test\.frame:7:.*R1301.*Expected.*8, found 1/)
    assert.match(result.stderr, /expect state.n == 8\n +\^/)
    assert.match(result.stdout, /PASS +fresh mount/)
    assert.match(result.stdout, /1 ran · 0 reused · 1 failed/)
    assert.equal(previous()[file], undefined)
  }
  put(file, source)
  assert.match(changed(), /1 ran · 0 reused/)
})

test('a bad program reports the application source while a missing target points at the suite', (t) => {
  const { put, fail, previous } = fixture(t)
  put(leaf, '// Label\nexport fn word()->String=4')
  for (const command of ['check', 'test']) {
    const result = fail(command, file)
    assert.match(result.stderr, /Word\.frame:2:.*E0301/)
    assert.match(result.stderr, /String=4\n +\^/)
  }
  put(file, source.replace('Counter.frame', 'Missing.frame'))
  assert.match(fail('test', file, '--changed').stderr, /Counter\.test\.frame:1:.*E1390.*Missing\.frame/)
  assert.equal(previous()[file], undefined)
})

test('a direct suite can live beside the app but its import cannot leave the caller project', (t) => {
  const { root, put, pass, fail } = fixture(t)
  rmSync(join(root, 'tests'), { recursive: true, force: true })
  const local = 'app/Count.test.frame'
  put(local, source.replace('../../app/Counter.frame', './Counter.frame'))
  assert.match(pass('test', local), /2 assertions · 2000ms virtual/)
  assert.match(fail('test').stderr, /No .*test\.frame/)
  assert.match(fail('test', local, '--other').stderr, /Expected frame test/)
  assert.match(fail('test', local, local).stderr, /Expected frame test/)
  put('../Outside.frame', 'Secret contents')
  put(local, source.replace('../../app/Counter.frame', '../../Outside.frame'))
  const denied = fail('test', local, '--changed')
  assert.match(denied.stderr, /E1390.*outside the project/)
  assert.doesNotMatch(denied.stderr, /Secret contents/)
  assert.match(fail('test', '../outside.test.frame').stderr, /outside the project/)
})

test(
  'test entries and suite discovery refuse symbolic links through parent directories',
  { skip: process.platform === 'win32' },
  (t) => {
    const { root, tmp, put, fail } = fixture(t)
    put('../outside/Counter.frame', 'Secret contents')
    symlinkSync(join(tmp, 'outside'), join(root, 'linked'), 'dir')
    put(file, source.replace('../../app/', '../../linked/'))
    const result = fail('test', file, '--changed')
    assert.match(result.stderr, /E1390.*Symlink/)
    assert.doesNotMatch(result.stderr, /Secret contents/)
    rmSync(join(root, 'tests'), { recursive: true, force: true })
    symlinkSync(join(tmp, 'outside'), join(root, 'tests'), 'dir')
    assert.match(fail('test').stderr, /Symlink/)
  }
)

test('an installed SDK tracks the test runtime without depending on unrelated editor changes', (t) => {
  const { tmp, execute, previous } = fixture(t)
  const sdk = join(tmp, 'sdk')
  for (const folder of ['bin', 'tools', 'src', 'seed'])
    cpSync(new URL('../' + folder + '/', import.meta.url), join(sdk, folder), { recursive: true })
  cpSync(new URL('../package.json', import.meta.url), join(sdk, 'package.json'))
  const run = () => {
    const r = execute(join(sdk, 'bin/frame.mjs'), 'test', '--changed', '--explain')
    assert.equal(r.status, 0, r.stdout + r.stderr)
    return r.stdout
  }
  function touch(name) {
    const path = join(sdk, 'src', name)
    writeFileSync(path, readFileSync(path, 'utf8') + '\n// implementation change\n')
  }
  assert.match(run(), /1 ran · 0 reused/)
  const deps = previous()[file].inputs
  for (const f of ['testing', 'test-syntax', 'machine', 'check', 'project-node'])
    assert.ok(deps['@sdk:src/' + f + '.mjs'], f)
  touch('editor.mjs')
  assert.match(run(), /0 ran · 1 reused/)
  touch('machine.mjs')
  assert.match(run(), /changed @sdk:src\/machine\.mjs/)
})
