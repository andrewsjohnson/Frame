import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { build } from 'esbuild'

process.chdir(fileURLToPath(new URL('./', import.meta.url)))
const sdk = resolve(process.env.FRAME_SDK || '../frame', 'bin/frame.mjs')
const run = (...args) => execFileSync(process.execPath, [sdk, ...args], { stdio: 'inherit' })
mkdirSync('generated', { recursive: true })
run('--version')
run('check', 'Relay.frame')
run('effects', 'Relay.frame', '--strict')
run('fmt', '--check', 'Relay.frame', 'Model.frame')
run('build', 'Relay.frame', '--target', 'react', '-o', 'generated/Relay.mjs', '--force')
run('build', 'Relay.frame', '--target', 'types', '-o', 'generated/Relay.d.mts', '--force')
run('test', 'tests/Relay.test.frame')
execFileSync(process.execPath, ['node_modules/typescript/bin/tsc', '--noEmit'], { stdio: 'inherit' })
const {
  outputFiles: [js]
} = await build({
  entryPoints: ['main.tsx'],
  bundle: true,
  minify: true,
  write: false,
  format: 'iife',
  target: 'es2022',
  define: { 'process.env.NODE_ENV': '"production"' }
})
const read = (file) => readFileSync(file, 'utf8')
const css = read('relay.css').replace(
  './assets/dm-sans.woff2',
  'data:font/woff2;base64,' + readFileSync('assets/dm-sans.woff2').toString('base64')
)
const notices = [
  'assets/dm-sans-LICENSE.txt',
  ...['react', 'react-dom', 'scheduler'].map((n) => 'node_modules/' + n + '/LICENSE')
]
  .map(read)
  .join('\n')
const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Relay · Frame</title><style>${css}</style></head>
<body><div id="app"></div><noscript>Enable JavaScript to open Relay.</noscript>
<!--${notices.replaceAll('--', '—')}-->
<script>${js.text.replace(/<\/script/gi, '<\\/script')}</script></body></html>`
writeFileSync('Relay.html', html)
console.log('Built Relay.html')
