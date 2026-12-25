// How much JavaScript Direct saves, alone and beside another Frame component.
// Sizes do not depend on the machine. Each bundle is minified and includes
// React and React DOM once.
import { readFileSync, writeFileSync } from 'node:fs'
import { gzipSync, brotliCompressSync } from 'node:zlib'
import { compile } from '../../frame/src/check.mjs'
import { emitReact } from '../../frame/src/web.mjs'
import { bundle } from './harness.mjs'

const read = (name) => compile(readFileSync(name + '.frame', 'utf8'))
const size = (text) => {
  const bytes = Buffer.from(text)
  return { min: bytes.length, gzip: gzipSync(bytes, { level: 9 }).length, br: brotliCompressSync(bytes).length }
}
const page = async (parts) => {
  const builds = Object.fromEntries(parts.map(([name, ir, direct], i) => ['P' + i, emitReact(ir, { direct })]))
  for (const [i, [name, , direct]] of parts.entries())
    if (builds['P' + i].includes('function DirectFrame') !== direct) throw Error(name + ' did not build as asked')
  const out = await bundle(
    builds,
    parts.map((_, i) => `import P${i} from 'bench:P${i}'`).join('\n') +
      `\nimport {createRoot} from 'react-dom/client'\ncreateRoot(document.body).render(<>${parts.map((_, i) => `<P${i}/>`).join('')}</>)`
  )
  return size(out.text)
}
const report = {
  frame: JSON.parse(readFileSync('../../frame/package.json', 'utf8')).version,
  react: JSON.parse(readFileSync('node_modules/react/package.json', 'utf8')).version,
  units: 'bytes',
  reactOnly: size((await bundle({}, `import {createRoot} from 'react-dom/client'\ncreateRoot(document.body).render(<p/>)`)).text),
  alone: {},
  beside: {}
}
for (const name of ['Counter', 'Score', 'Gate']) {
  const ir = read(name)
  report.alone[name] = { Direct: await page([[name, ir, true]]), Regular: await page([[name, ir, false]]) }
}
// Issues needs the regular renderer. Once it is on the page, so is Frame's runtime.
const issues = read('Issues')
report.beside.IssuesOnly = await page([['Issues', issues, false]])
for (const name of ['Counter', 'Gate']) {
  const ir = read(name)
  report.beside['Issues+' + name] = {
    Direct: await page([['Issues', issues, false], [name, ir, true]]),
    Regular: await page([['Issues', issues, false], [name, ir, false]])
  }
}
writeFileSync(process.argv[2] ?? 'direct-sizes.json', JSON.stringify(report, null, 2) + '\n')
const row = (label, d, r) => console.log(label.padEnd(22), 'gzip direct', d.gzip, 'regular', r.gzip, 'saves', r.gzip - d.gzip)
console.log('react only gzip', report.reactOnly.gzip)
for (const [name, x] of Object.entries(report.alone)) row(name + ' alone', x.Direct, x.Regular)
console.log('Issues only gzip', report.beside.IssuesOnly.gzip)
for (const [name, x] of Object.entries(report.beside)) if (x.Direct) row(name, x.Direct, x.Regular)
