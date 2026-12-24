// Run the installed VSIX in an isolated code-server profile. Only
// copies of the starter are edited. No editor profile or account is needed.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { spawn, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import {
  cpSync,
  copyFileSync,
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { createServer } from 'node:net'
import { fileURLToPath } from 'node:url'
import { setTimeout as wait } from 'node:timers/promises'

if (!process.argv[2]) throw Error('Pass a trusted, installed Frame starter directory')
const starter = resolve(process.argv[2])
const dir = fileURLToPath(new URL('.', import.meta.url))
const editor = resolve(dir, '../../editors/vscode')
const require = createRequire(new URL('../vite/package.json', import.meta.url))
const { chromium } = require('playwright-core')
const code = process.env.CODE_SERVER_BIN || 'code-server'
const vsix = resolve(process.env.FRAME_VSIX || join(editor, 'frame-language.vsix'))
assert.ok(existsSync(vsix), 'Build the Frame VSIX first')
const temp = mkdtempSync(join(tmpdir(), 'frame-editor-'))
const app = join(temp, 'app')
const probe = join(temp, 'probe')
const profile = join(temp, 'profile')
const extensions = join(temp, 'extensions')
const env = {
  ...process.env,
  HOME: temp,
  XDG_RUNTIME_DIR: temp,
  XDG_CONFIG_HOME: join(temp, 'config'),
  XDG_DATA_HOME: join(temp, 'data')
}
const flags = [
  '--user-data-dir=' + profile,
  '--extensions-dir=' + extensions,
  '--disable-telemetry',
  '--disable-update-check',
  '--disable-workspace-trust'
]
function run(cmd, args, cwd = temp) {
  const child = spawnSync(cmd, args, { cwd, env, encoding: 'utf8', timeout: 90000 })
  if (child.error) throw child.error
  if (child.status !== 0) throw Error(child.stdout + child.stderr)
}
async function localPort() {
  const listener = createServer()
  await new Promise((ok, fail) => listener.once('error', fail).listen(0, '127.0.0.1', ok))
  const port = listener.address().port
  await new Promise((ok) => listener.close(ok))
  return port
}
let host,
  browser,
  log = ''
try {
  for (const path of [app, probe, join(profile, 'User'), extensions])
    mkdirSync(path, { recursive: true })
  for (const file of [
    'tsconfig.json',
    'package.json',
    'main.tsx',
    'App.frame',
    'tests',
    'node_modules'
  ]) {
    cpSync(join(starter, file), join(app, file), { recursive: true, verbatimSymlinks: true })
  }
  writeFileSync(join(app, '.frame-editor-fixture'), '')
  writeFileSync(join(app, 'Search.tsx'), 'export function Search() { return <Cou')
  writeFileSync(
    join(profile, 'User/settings.json'),
    JSON.stringify({
      'telemetry.telemetryLevel': 'off',
      'update.mode': 'none',
      'extensions.autoCheckUpdates': false,
      'extensions.autoUpdate': false,
      'workbench.startupEditor': 'none',
      'chat.disableAIFeatures': true,
      'git.enabled': false
    })
  )
  // A tiny test extension calls public VS Code commands, independent of
  // the installed Frame client. Signal completion back to the outer runner.
  writeFileSync(
    join(probe, 'package.json'),
    JSON.stringify({
      name: 'frame-probe',
      displayName: 'Frame test',
      description: 'Frame editor integration test',
      publisher: 'frame-test',
      version: '0.0.1',
      engines: { vscode: '^1.90.0' },
      main: './index.cjs',
      extensionKind: ['workspace'],
      activationEvents: ['onStartupFinished'],
      files: ['index.cjs', 'probe.cjs']
    })
  )
  copyFileSync(join(dir, 'probe.cjs'), join(probe, 'probe.cjs'))
  writeFileSync(
    join(probe, 'index.cjs'),
    `
    const fs=require('node:fs')
    exports.activate=async()=>{
      let result='PASS'
      try{await require('./probe.cjs').run()}catch(error){ result=error.stack||String(error) }
      fs.writeFileSync(${JSON.stringify(join(temp, 'result.txt'))},result)
    }
  `
  )
  const probeVsix = join(temp, 'probe.vsix')
  run(
    process.execPath,
    [
      join(editor, 'node_modules/@vscode/vsce/vsce'),
      'package',
      '--no-dependencies',
      '--allow-missing-repository',
      '--skip-license',
      '-o',
      probeVsix
    ],
    probe
  )
  run(code, [...flags, '--install-extension', vsix, '--install-extension', probeVsix, '--force'])
  const port = await localPort()
  const secret = randomBytes(24).toString('hex')
  const url = 'http://127.0.0.1:' + port
  host = spawn(code, [...flags, '--auth', 'password', '--bind-addr', '127.0.0.1:' + port, app], {
    cwd: temp,
    env: { ...env, PASSWORD: secret },
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe']
  })
  for (const stream of [host.stdout, host.stderr])
    stream.on('data', (chunk) => (log = (log + chunk).slice(-3000)))
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(url, { redirect: 'manual' })).status < 500) break
    } catch {}
    if (host.exitCode !== null || i === 99) throw Error('Could not start the editor\n' + log)
    await wait(250)
  }
  browser = await chromium.launch({ executablePath: process.env.CHROME || undefined })
  const page = await browser.newPage()
  page.on('console', (msg) => {
    if (/PASS|Frame definitions|Frame references/.test(msg.text()))
      console.log(
        msg
          .text()
          .replaceAll('%c', '')
          .replace(/color: blue color: /g, '')
      )
  })
  await page.goto(url + '/?folder=' + encodeURIComponent(app), { waitUntil: 'domcontentloaded' })
  await page.locator('input[type=password]').fill(secret)
  await page.locator('input[type=password]').press('Enter')
  const result = join(temp, 'result.txt')
  for (let i = 0; i < 120 && !existsSync(result); i++) await wait(1000)
  assert.ok(existsSync(result), 'Timed out waiting for the extension host\n' + log)
  assert.equal(readFileSync(result, 'utf8'), 'PASS')
  console.log('PASS  Installed VSIX and extension host')
} finally {
  await browser?.close()
  if (host?.pid && host.exitCode === null) {
    const done = new Promise((ok) => host.once('exit', ok))
    process.kill(-host.pid, 'SIGTERM')
    await Promise.race([done, wait(3000)])
  }
  rmSync(temp, { recursive: true, force: true, maxRetries: 3 })
}
