// Exercise a packaged SDK from a project without access to the checkout.
import assert from 'node:assert/strict'
import {
  copyFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'

const sandbox = mkdtempSync(join(tmpdir(), 'frame-vite-smoke-'))
const sdk = fileURLToPath(new URL('../../frame/', import.meta.url))
const root = join(sandbox, 'demo')
const read = (name) => readFileSync(join(root, name), 'utf8')
const write = (name, contents) => writeFileSync(join(root, name), contents)
function npm(cwd, args, failure = false) {
  const cmd = process.env.npm_execpath
  const child = spawnSync(cmd ? process.execPath : 'npm', cmd ? [cmd, ...args] : args, {
    cwd,
    encoding: 'utf8',
    timeout: 160000,
    maxBuffer: 8 * 1024 * 1024
  })
  const output = child.stdout + '\n' + child.stderr
  if (child.error) throw child.error
  assert.ok(failure ? child.status > 0 : child.status === 0, args.join(' ') + '\n' + output.slice(-3000))
  return output
}
const address = (server) => 'http://127.0.0.1:' + server.httpServer.address().port + '/'
let browser, dev, prod
try {
  const tgz = join(sandbox, 'frame-language.tgz')
  if (process.env.FRAME_TARBALL) copyFileSync(resolve(process.env.FRAME_TARBALL), tgz)
  else {
    npm(sdk, ['pack', '--ignore-scripts', '--pack-destination', sandbox])
    copyFileSync(
      join(
        sandbox,
        readdirSync(sandbox).find((f) => f.endsWith('.tgz'))
      ),
      tgz
    )
  }
  npm(sandbox, [
    'exec',
    '--offline',
    '--yes',
    '--package=./frame-language.tgz',
    '--',
    'create-frame',
    'demo'
  ])
  assert.ok(read('AGENTS.md').includes('npm run dev'))
  assert.match(read('App.d.frame.ts'), /readonly initial\?: number/)
  npm(root, ['install', '--prefer-offline', '--no-fund', '--no-audit'])
  npm(root, ['test'])
  // Simulate a clean checkout with a second component. No Vite transform
  // has run yet, and neither declaration is checked into the app.
  rmSync(join(root, 'App.d.frame.ts'))
  const host = read('main.tsx')
  const two =
    "import Badge from './Badge.frame'\n" +
    host.replace('<Counter initial={0} />', '<Counter initial={0} /><Badge label="Ready" />')
  write('Badge.frame', 'component Badge(label: String) { view { Text(label) } }')
  write('main.tsx', two)
  npm(root, ['run', 'check'])
  assert.match(read('App.d.frame.ts'), /readonly initial\?: number/)
  assert.match(read('Badge.d.frame.ts'), /readonly label: string/)
  write('main.tsx', two.replace('label="Ready"', 'label={42}'))
  assert.match(npm(root, ['run', 'check'], true), /not assignable to type 'string'/)
  write('main.tsx', host)
  write('Personal.d.frame.ts', '// handwritten\nexport type Keep = true\n')
  npm(root, ['run', 'sync'])
  assert.ok(!existsSync(join(root, 'Badge.d.frame.ts')))
  assert.equal(read('Personal.d.frame.ts'), '// handwritten\nexport type Keep = true\n')
  assert.ok(existsSync(join(root, 'App.d.frame.ts')))
  console.log('PASS  Clean checkout, two Frame imports, TypeScript prop checks and safe removal')
  const require = createRequire(join(root, 'package.json'))
  const { createServer, preview } = await import(pathToFileURL(require.resolve('vite')))
  const settings = { host: '127.0.0.1', port: 0 }
  const args = { root, logLevel: 'silent', server: settings, preview: settings }
  const original = read('App.frame')
  // Two mounts and a dependency compiled by Frame rather than Vite.
  write(
    'main.tsx',
    host.replace('<Counter initial={0} />', '<Counter initial={0} /><Counter initial={8} />')
  )
  const source = original.replace(/^fn double.*$/m, 'import { double } from "./Math"')
  const helper = (n) => 'export fn double(n: Int) -> Int = n * ' + n
  write('Math.frame', helper(2))
  write('App.frame', source)
  dev = await createServer(args)
  await dev.listen()
  browser = await chromium.launch({ executablePath: process.env.CHROME || undefined })
  const page = await browser.newPage({ viewport: { width: 1360, height: 800 } })
  page.setDefaultTimeout(10000)
  const exceptions = []
  page.on('pageerror', (error) => exceptions.push(error.message))
  const text = (s) => page.getByText(s, { exact: true }).waitFor()
  const button = (name) => page.getByRole('button', { name, exact: true })
  await page.goto(address(dev))
  await text('Count is 0')
  await text('Count is 8')
  await page.evaluate(() => (window.framePageToken = 'same page'))
  const add = () => button('Add 1').first().click()
  await add()
  await text('Count is 1')
  await button('Frame').click()
  await text('2 / 2 · increment')
  await button('Previous step').click()
  await text('Count is 0')
  await button('Next step').click()
  await text('Count is 1')
  assert.equal(await page.locator('frame-inspector').count(), 1)
  await page.getByLabel('Mounted component').selectOption('1')
  await text('1 / 1 · Initial state')
  await page.getByLabel('Mounted component').selectOption('0')
  await text('2 / 2 · increment')
  await button('Previous step').click()
  await add()
  await page.getByLabel('History branch').selectOption('0')
  await text('Count is 1')
  await text('Count is 8')
  console.log('PASS  Two independent StrictMode mounts, single inspector, rewind, forward and branching')
  const caption = source.replace('Count is', 'Now')
  write('App.frame', caption)
  await text('Now 1')
  await text('Now 8')
  await text('2 / 2 · increment')
  await button('Frame').click()
  write('Math.frame', helper(3))
  await text('Doubled = 3')
  await text('Doubled = 24')
  write('Math.frame', helper('absent'))
  const overlay = page.locator('vite-error-overlay')
  await overlay.waitFor({ state: 'attached' })
  assert.match(
    await overlay.evaluate((node) => node.shadowRoot.textContent),
    /Math\.frame:1:.*Unknown name absent/
  )
  await text('Now 1')
  await page.keyboard.press('Escape')
  await overlay.waitFor({ state: 'detached' })
  await add()
  await text('Now 2')
  write('Math.frame', helper(4))
  await text('Doubled = 8')
  write('App.frame', caption.replace('count += step', 'count += 2').replace('Now', 'Next'))
  await text('Next 2')
  await add()
  await text('Next 4')
  await text('Next 8')
  assert.equal(await page.evaluate(() => window.framePageToken), 'same page')
  console.log(
    'PASS  Hot captions and dependencies, invalid edit, continued interaction, corrected logic'
  )
  await dev.close()
  dev = null
  write('main.tsx', host)
  write('App.frame', 'server fn secret() -> String = "NEVER_EMBED_FRAME_SOURCE"\n' + original)
  write(
    'vite.config.mjs',
    read('vite.config.mjs').replace('plugins:', 'build: { sourcemap: true }, plugins:')
  )
  npm(root, ['run', 'build'])
  const output = join(root, 'dist/assets')
  const js = readdirSync(output)
    .filter((n) => n.endsWith('.js'))
    .map((n) => read('dist/assets/' + n))
    .join('')
  assert.doesNotMatch(
    js,
    /frame-inspector|frame\.language\.inspector|State & history|NEVER_EMBED_FRAME_SOURCE|import\.meta\.hot/
  )
  const mapName = readdirSync(output).find((file) => file.endsWith('.js.map'))
  const map = JSON.parse(read('dist/assets/' + mapName))
  const index = map.sources.findIndex((path) => path.endsWith('App.frame'))
  assert.ok(index >= 0)
  assert.ok(!map.sources[index].includes('frame:/'))
  assert.ok(!map.sourcesContent[index])
  assert.ok(!JSON.stringify(map).includes('NEVER_EMBED_FRAME_SOURCE'))
  console.log('PASS  Production source map locations omit Frame source text')
  prod = await preview(args)
  await page.goto(address(prod))
  await text('Count is 0')
  await add()
  await text('Count is 1')
  assert.equal(await page.locator('frame-inspector').count(), 0)
  assert.deepEqual(exceptions, [])
  console.log('PASS  Production build and real click without devtools')
} finally {
  await browser?.close()
  await dev?.close()
  await prod?.close()
  rmSync(sandbox, { recursive: true, force: true })
}
