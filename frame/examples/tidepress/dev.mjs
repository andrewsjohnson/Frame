// One compilation before startup, then keep the last valid build through
// incomplete edits. Next handles changes to generated modules and host files.
import { spawn, spawnSync } from 'node:child_process'
import { watch } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const cwd = fileURLToPath(new URL('.', import.meta.url))
const frameArgs = [
  '../../bin/frame.mjs',
  'build',
  'Page.frame',
  '--target',
  'rsc',
  '--source-map',
  '-o',
  'app/frame',
  '--force'
]
function compile() {
  const r = spawnSync(process.execPath, frameArgs, { cwd, stdio: 'inherit' })
  if (r.error) throw r.error
  return r.status === 0
}
if (!compile()) process.exit(1)
const next = spawn(
  process.execPath,
  [
    createRequire(import.meta.url).resolve('next/dist/bin/next'),
    'dev',
    '--webpack',
    ...process.argv.slice(2)
  ],
  { cwd, stdio: 'inherit' }
)
let timer
const watcher = watch(cwd, (_, file) => {
  if (file && !file.endsWith('.frame')) return
  clearTimeout(timer)
  timer = setTimeout(() => {
    if (!compile()) console.error('Keeping the previous working preview.')
  }, 160)
})
function close() {
  clearTimeout(timer)
  watcher.close()
}
for (const signal of ['SIGINT', 'SIGTERM'])
  process.once(signal, () => {
    close()
    next.kill(signal)
  })
next.on('exit', (code) => {
  close()
  process.exitCode = code ?? 0
})
