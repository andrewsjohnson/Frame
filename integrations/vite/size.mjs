// Repeatable adoption benchmark. Keep the JSX and number of mounted counters
// fixed and vary only the number of different Frame entries in the import graph.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { gzipSync } from 'node:zlib'
import { chromium } from 'playwright-core'

export async function measure(app, source, page) {
  const require = createRequire(join(app, 'package.json'))
  const { build, preview } = await import(pathToFileURL(require.resolve('vite')))
  const root = mkdtempSync(join(tmpdir(), 'frame-size-'))
  const write = (file, text) => writeFileSync(join(root, file), text)
  const address = { host: '127.0.0.1', port: 0 }
  let server
  try {
    symlinkSync(join(app, 'node_modules'), join(root, 'node_modules'), 'junction')
    write('index.html', readFileSync(join(app, 'index.html')))
    write(
      'plugins.mjs',
      `export {default as frame} from 'frame-language/vite'
export {default as react} from '@vitejs/plugin-react'`
    )
    const { react, frame } = await import(pathToFileURL(join(root, 'plugins.mjs')))
    const indices = Array.from({ length: 10 }, (_, i) => i)
    assert.ok(source.includes('component Counter('), 'Use the unmodified Frame starter for the fixture')
    for (const i of indices)
      write(
        'Counter' + i + '.frame',
        source.replace('component Counter(', 'component Counter' + i + '(')
      )
    const results = []
    const config = { root, configFile: false, logLevel: 'silent', preview: address }
    for (const files of [1, 2, 5, 10]) {
      const imports = indices
        .map((i) => 'import C' + i + " from './Counter" + (i % files) + ".frame'")
        .join('\n')
      const mounts = indices.map((i) => '<C' + i + ' initial={' + i + '}/>').join('')
      write(
        'main.tsx',
        "import {createRoot} from 'react-dom/client'\n" +
          imports +
          "\ncreateRoot(document.getElementById('root')!).render(<>" +
          mounts +
          '</>)'
      )
      const { output } = await build({
        ...config,
        plugins: [frame(), react()],
        build: { write: !!page && files === 10 }
      })
      const chunks = output.filter((item) => item.type === 'chunk')
      const ids = new Set(
        chunks.flatMap((item) => Object.keys(item.modules)).filter((id) => id.endsWith('.frame'))
      )
      assert.equal(ids.size, files)
      const bytes = chunks.reduce((n, c) => n + Buffer.byteLength(c.code), 0)
      const gzip = chunks.reduce((n, c) => n + gzipSync(c.code, { level: 6 }).length, 0)
      results.push({ files, instances: 10, bytes, gzip })
    }
    if (page) {
      server = await preview(config)
      const errors = []
      const capture = (error) => errors.push(error.message)
      page.on('pageerror', capture)
      try {
        await page.goto('http://127.0.0.1:' + server.httpServer.address().port + '/')
        const titles = page.locator('h2')
        await titles.nth(9).waitFor()
        const counts = indices.map((i) => 'Count is ' + i)
        assert.deepEqual(await titles.allTextContents(), counts)
        const buttons = page.getByRole('button', { name: 'Add 1', exact: true })
        for (const i of [9, 0, 4, 7, 2, 8, 6, 1, 3, 5]) {
          await buttons.nth(i).click()
          counts[i] = 'Count is ' + (i + 1)
          await page.waitForFunction(
            (expected) =>
              [...document.querySelectorAll('h2')].map((n) => n.textContent).join('|') === expected,
            counts.join('|')
          )
        }
        assert.deepEqual(await titles.allTextContents(), counts)
        assert.deepEqual(errors, [])
      } finally {
        page.off('pageerror', capture)
      }
    }
    return results
  } finally {
    await server?.close()
    rmSync(root, { recursive: true, force: true })
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  if (!process.argv[2]) throw Error('Pass the path to an installed, unmodified Frame Vite starter')
  const dir = resolve(process.argv[2])
  const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined })
  try {
    const page = await browser.newPage()
    page.setDefaultTimeout(12000)
    const rows = await measure(dir, readFileSync(join(dir, 'App.frame'), 'utf8'), page)
    console.log(JSON.stringify(rows, null, 2))
  } finally {
    await browser.close()
  }
}
