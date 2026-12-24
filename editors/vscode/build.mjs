import { build } from 'esbuild'
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

rmSync('dist', { recursive: true, force: true })
mkdirSync('dist/tools', { recursive: true })
const common = { platform: 'node', target: 'node20', bundle: true }
const { metafile } = await build({
  ...common,
  entryPoints: ['extension.cjs'],
  external: ['vscode'],
  outfile: 'dist/extension.cjs',
  metafile: true,
  minify: true
})
await build({
  ...common,
  entryPoints: ['server.mjs', 'bridge.mjs'],
  format: 'esm',
  outdir: 'dist/tools',
  outExtension: { '.js': '.mjs' }
})
cpSync('node_modules/vscode-languageclient/lib/node/terminateProcess.sh', 'dist/terminateProcess.sh')
cpSync('../../frame/vendor/typescript', 'dist/vendor/typescript', { recursive: true })
// Preserve the licenses for dependencies actually bundled in the client.
const notices = new Map()
for (const path of Object.keys(metafile.inputs)) {
  if (!path.startsWith('node_modules/')) continue
  let dir = dirname(path)
  while (dir !== '.') {
    const name = readdirSync(dir).find((n) => /^licen[sc]e(\.(md|txt))?$/i.test(n))
    if (name) {
      notices.set(dir, readFileSync(join(dir, name), 'utf8'))
      break
    }
    dir = dirname(dir)
  }
  if (dir === '.') throw Error('Missing license for ' + path)
}
writeFileSync(
  'dist/ThirdPartyNotices.txt',
  Array.from(notices, ([dir, license]) => dir + '\n' + license).join('\n\n')
)
