import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { build } from 'esbuild'
import { sampleBoard } from './benchmark/fixture.mjs'

process.chdir(fileURLToPath(new URL('./', import.meta.url)))
const demo = process.argv.includes('--demo')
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
  entryPoints: ['app.tsx'],
  bundle: true,
  minify: true,
  write: false,
  format: 'iife',
  target: 'es2022',
  // Inject a module binding in the demo only. Never seed or clear an
  // existing Relay workspace, including when storage is disabled.
  inject: demo ? ['./benchmark/demo-storage.ts'] : [],
  define: {
    'process.env.NODE_ENV': '"production"',
    ...(demo && { __DEMO_BOARD__: JSON.stringify(JSON.stringify(sampleBoard(1000))) })
  }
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
const preview = demo
  ? `<div role="note" class="sample">
  <strong>1,000-issue demo</strong>
  <span>Search for <b>FR-11</b>, then clear it.</span>
  <span>Reload to reset edits.</span>
</div>`
  : ''
const sampleCSS = demo
  ? `.sample {
  background:var(--ink);color:#fff;display:flex;justify-content:center;align-items:baseline;
  flex-wrap:wrap;gap:.2rem 1.4rem;padding:.7rem 1rem;font-size:13px;text-align:center
}
.sample strong{color:#b8ceff}.sample b{font-weight:700}
@media(max-width:520px){.sample {font-size:12px;column-gap:.9rem}.sample span:last-child{order:-1}.sample strong{order:-2}.sample span:first-of-type{width:100%}}`
  : ''
const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${demo ? 'Relay · Search demo' : 'Relay · Frame'}</title><style>${css}${sampleCSS}</style></head>
<body>${preview}<div id="app"></div><noscript>Enable JavaScript to open Relay.</noscript>
<!--${notices.replaceAll('--', '—')}-->
<script>${js.text.replace(/<\/script/gi, '<\\/script')}</script></body></html>`
const file = demo ? 'Relay-Demo.html' : 'Relay.html'
writeFileSync(file, html)
console.log('Built ' + file)
