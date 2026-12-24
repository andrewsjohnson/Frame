// Build an offline exhibit from the same sources as advanced.mjs --direct.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { bundle, median } from './harness.mjs'
import { compile } from '../../frame/src/check.mjs'
import { emitReact } from '../../frame/src/web.mjs'
process.chdir(fileURLToPath(new URL('.', import.meta.url)))
const read = (path) => readFileSync(path, 'utf8')
const file = 'measurements/1.4.0-preview.1/direct-board.json'
const report = JSON.parse(read(file))
const ir = compile(read('Issues.frame'))
const code = {
  Direct: emitReact(ir, { direct: true }),
  Frame: emitReact(ir),
  Memo: read('Issues.tsx'),
  Subscribed: read('SubscribedIssues.tsx')
}
assert.match(code.Direct, /function DirectFrame/)
const metrics = {}
for (const n of [100, 500, 1000]) {
  const k = 'Issues' + n
  metrics[n] = {}
  for (const id of Object.keys(code)) {
    const { mountMs, hydrateMs } = report.startup[k][id]
    const rounds = report.timings[k][id].map(median)
    assert.equal(rounds.length, report.rounds)
    metrics[n][id] = [median(rounds), median(mountMs), median(hydrateMs), report.sizes[id]]
  }
}
const js = await bundle(
  code,
  read('direct-board-client.tsx').replace('ARCHIVED_METRICS', JSON.stringify(metrics))
)
const html = read('direct-board.html')
  .replace('<!--SOURCE-->', () =>
    read('Issues.frame').trim().replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  )
  .replace(
    '<!--NOTICE-->',
    () => '<!--' + read('../../frame/vendor/NOTICE.txt').replaceAll('--', '—') + '-->'
  )
  .replace(
    '<!--SCRIPT-->',
    () => '<script>' + js.text.replace(/<\/script/gi, '<\\/script') + '</script>'
  )
writeFileSync(process.argv[2] ?? 'Frame-Direct-Board.html', html)
