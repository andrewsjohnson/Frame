// Regenerate the offline demo with the same compiler and runtime as the SDK.
import { readFileSync, writeFileSync } from 'node:fs'
import { compile } from '../src/check.mjs'
import { emitHTML } from '../src/web.mjs'
const read = (file) => readFileSync(new URL(file, import.meta.url), 'utf8')
export function buildReplay(name, template, compare) {
  const source = read('../examples/' + name + '.frame')
  const html = emitHTML(compile(source))
  const history = read('../src/history.mjs')
    .replace(/^import .*$/gm, '')
    .replace(/^export /gm, '')
  let page = read(template)
  if (compare) {
    const other = compare(source)
    const alternative = JSON.stringify({ source: other, program: compile(other) }).replaceAll(
      '<',
      '\\u003c'
    )
    page = page.replace('/* comparison */', () => 'const serial = ' + alternative)
  }
  const parts = page.split('<!-- runtime -->')
  const start = html.indexOf('<!-- ', html.indexOf('</main>'))
  const stop = html.lastIndexOf('const store={async write')
  if (start < 0 || stop < start || parts.length !== 2) throw Error('Unexpected HTML layout')
  const out =
    parts[0].replace('<!-- source -->', () => source.replaceAll('&', '&amp;').replaceAll('<', '&lt;')) +
    html.slice(start, stop) +
    history +
    '\n' +
    parts[1]
  writeFileSync(new URL(name + '.html', import.meta.url), out)
}
