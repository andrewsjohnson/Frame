// Render actual server output with the generated page. Only the public client
// boundary is hydrated. No server runtime or JS evaluation ships in the page.
import { build } from 'esbuild'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'
import { compile } from '../src/check.mjs'
import { emitRSC } from '../src/web.mjs'

const here = fileURLToPath(new URL('.', import.meta.url))
const read = (path) => readFileSync(join(here, path), 'utf8')
const tmp = mkdtempSync(join(here, '.server-'))
const app = '../examples/next/app/'
process.env.NODE_ENV = 'production'
try {
  const files = emitRSC(compile(read('../examples/Server.frame')))
  mkdirSync(join(tmp, 'frame'))
  for (const [name, bytes] of Object.entries(files)) writeFileSync(join(tmp, 'frame', name), bytes)
  for (const f of ['Archive.tsx', 'Library.tsx', 'catalog.ts'])
    copyFileSync(join(here, app, f), join(tmp, f))
  const server = join(tmp, 'render.mjs')
  await build({
    stdin: {
      contents: `import {createArchive} from './Archive'
        import Library from './Library'
        import * as React from 'react'
        export function prepare(extra){
          return createArchive({
            Island(props){
              return <div data-frame-root={JSON.stringify(props)}><Library {...props}/></div>
            }, ...extra
          })
        }`,
      loader: 'tsx',
      resolveDir: tmp
    },
    bundle: true,
    external: ['react'],
    platform: 'node',
    format: 'esm',
    outfile: server
  })
  const { prepare } = await import(pathToFileURL(server))
  const { createElement } = await import('react')
  const { renderToReadableStream } = await import('react-dom/server')
  const reads = [],
    errors = []
  const Page = prepare({ onRead: (e) => reads.push(e.source), onError: (e) => errors.push(e) })
  const stream = await renderToReadableStream(createElement(Page), { onError: (e) => errors.push(e) })
  await stream.allReady
  const body = await new Response(stream).text()
  assert.deepEqual(errors, [])
  assert.deepEqual(reads, ['archive.featured', 'api.search'])
  assert.ok(body.includes('>Tidal glass</h2>') && body.includes('>Blue hour</h2>'))
  assert.ok(body.includes('data-frame-root='))
  const client = await build({
    stdin: {
      contents: `import Library from './Library'
      import * as React from 'react'
      import {hydrateRoot} from 'react-dom/client'
      for (const el of document.querySelectorAll('[data-frame-root]')) {
        const props=JSON.parse(el.dataset.frameRoot)
        hydrateRoot(el,<Library {...props}/>,{onRecoverableError(err){
          const warning=document.getElementById('render-error')
          warning.hidden=false
          console.error(err)
        }})
      }`,
      loader: 'tsx',
      resolveDir: tmp
    },
    bundle: true,
    platform: 'browser',
    target: 'es2020',
    minify: true,
    legalComments: 'inline',
    write: false,
    define: { 'process.env.NODE_ENV': '"production"' }
  })
  const js = client.outputFiles[0].text.replace(/<\/script/gi, '<\\/script')
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Trail archive · Frame</title><style>${read(app + 'archive.css')}</style></head>
<body>${body}
<p hidden role="alert" id="render-error">Hydration mismatch. The browser rebuilt the view.</p>
<!-- ${read('../vendor/NOTICE.txt')} -->
<script>${js}</script></body></html>`
  assert.ok(!html.includes('archive.featured'))
  writeFileSync(join(here, '../demo/Server.html'), html)
  console.log('Rendered the initial HTML with two server reads and one client boundary.')
} finally {
  rmSync(tmp, { recursive: true, force: true })
}
