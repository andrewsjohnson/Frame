// Run after the playground bundle has been built. Only the static application
// files and the license text enter this self-contained HTML demo.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
function read(url) {
  return readFileSync(new URL(url, import.meta.url), 'utf8')
}
const js = read('dist/app.js').replace(/<\/script/gi, '<\\/script')
let html = read('dist/index.html')
for (const file of ['app', 'tools', 'suites']) {
  html = html.replace(
    '<link rel="stylesheet" href="./' + file + '.css">',
    () => '<style>\n' + read('dist/' + file + '.css') + '\n</style>'
  )
}
const license = (read('../vendor/NOTICE.txt') + '\n' + read('dist/studio-fonts.txt')).replaceAll(
  '--',
  '—'
)
html = html.replace(
  '<script src="./app.js"></script>',
  () => '<!-- ' + license + ' -->\n<script>\n' + js + '\n</script>'
)
if (html.includes('src="./') || html.includes('href="./')) throw Error('Incomplete static build')
mkdirSync(new URL('../demo/', import.meta.url), { recursive: true })
writeFileSync(new URL('../demo/Playground.html', import.meta.url), html)

// An optional file for workshops can open directly on the reference app.
if (process.argv.includes('--studio')) {
  const studio=html.replace('<html lang="en">','<html lang="en" data-project="Tidepress">')
  if(studio===html)throw Error('Missing document root')
  writeFileSync(new URL('../demo/Tidepress-Playground.html',import.meta.url),studio)
}
