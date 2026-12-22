import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const cli = fileURLToPath(new URL('../bin/frame.mjs', import.meta.url))
const program =
  'component Demo() { state query = " Mint " let key = lower(trim(query)) view { Text(key) } }'
function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'frame-client-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const save = (text) => writeFileSync(join(dir, 'Demo.frame'), text)
  function command(...args) {
    const result = spawnSync(process.execPath, [cli, ...args], { cwd: dir, encoding: 'utf8' })
    assert.equal(result.status, 0, result.stderr)
    return result.stdout.trim()
  }
  return { dir, save, command }
}

test('check --fingerprint normalizes source positions and equivalent calls, and includes style changes', (t) => {
  const { command, save } = fixture(t)
  function fingerprint(text) {
    save(text)
    return command('check', 'Demo.frame', '--fingerprint')
  }
  const hash = fingerprint(program)
  assert.match(hash, /^[0-9a-f]{64}$/)
  assert.equal(
    fingerprint('// Another spelling\n' + program.replace('lower(trim(query))', 'query.trim().lower()')),
    hash
  )
  assert.notEqual(fingerprint(program.replace('Mint', 'Iris')), hash)
  assert.notEqual(fingerprint(program.replace('Text(key)', 'Text(key, color: #12885e)')), hash)
})

test('react-client adds a client boundary without changing the React runtime or exposing server imports', (t) => {
  const { dir, command, save } = fixture(t)
  save(program.replace('Mint', '</script><div>'))
  command('build', 'Demo.frame', '--target', 'react', '-o', 'React.mjs')
  command('build', 'Demo.frame', '--target', 'react-client')
  const react = readFileSync(join(dir, 'React.mjs'), 'utf8')
  const client = readFileSync(join(dir, 'Demo.mjs'), 'utf8')
  assert.ok(react.startsWith('import * as React'))
  assert.ok(client === "'use client'\n" + react)
  assert.ok(!client.includes('</script><div>'))
  assert.ok(!client.includes('node:fs'))
  const syntax = spawnSync(process.execPath, ['--check', join(dir, 'Demo.mjs')], { encoding: 'utf8' })
  assert.equal(syntax.status, 0, syntax.stderr)
})
