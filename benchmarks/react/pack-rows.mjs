// Package the exact production bundle and batch verifier with the recorded
// samples. The offline replay uses a fresh iframe for every trial.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { median } from './harness.mjs'

export function packRows(output, { script, labels, createBoard, boardBatch, report }) {
  if (!labels.includes('Previous')) throw Error('Set FRAME_BASELINE to a trusted reference SDK directory')
  const read = (file) => readFileSync(file, 'utf8')
  const fontDir = '../../frame/examples/tidepress/app/fonts/'
  const notices = ['react', 'react-dom', 'scheduler'].map(
    (name) => name + '\n' + read('node_modules/' + name + '/LICENSE')
  )
  let html = read('rows.html')
  for (const font of ['dm-sans', 'newsreader']) {
    const data = readFileSync(fontDir + font + '.woff2').toString('base64')
    html = html.replace('FONT_' + font, () => 'data:font/woff2;base64,' + data)
    notices.push(read(fontDir + font + '-LICENSE.txt'))
  }
  const results = {}
  const series = {}
  for (const name of ['chromium', 'firefox', 'webkit']) {
    for (const [suffix, data, edits] of [['', results, report.edits], ['-series', series, 64]]) {
      const file = 'measurements/keyed-rows/' + name + suffix + '.json'
      if (!existsSync(file)) continue
      const sample = JSON.parse(read(file))
      // Older previews keep their historical data. Never label it as a new build.
      if (sample.frame !== report.frame || sample.baseline !== report.baseline) continue
      if (sample.engine !== name || sample.edits !== edits) throw Error('Wrong data for ' + file)
      for (const field of ['frame', 'baseline', 'react', 'batches', 'rounds', 'warmup']) {
        if (sample[field] !== report[field]) throw Error('Incompatible archived samples for ' + field)
      }
      data[name] = sample
    }
  }
  const payload = {
    script,
    labels,
    report,
    results,
    series,
    setup: createBoard.toString(),
    measure: boardBatch.toString()
  }
  const code =
    'const lab=' +
    JSON.stringify(payload).replaceAll('<', '\\u003c') +
    '\n' +
    median.toString() +
    '\n' +
    read('rows-browser.js')
  html = html
    .replace('<!--FRAME_LOGO-->', () => read('../../frame/brand/Frame.svg'))
    .replace('<!--LICENSES-->', () => '<!--' + notices.join('\n').replaceAll('--', '—') + '-->')
    .replace('/*ROW_TEST*/', () => code.replace(/<\/script/gi, '<\\/script'))
  writeFileSync(output, html)
}
