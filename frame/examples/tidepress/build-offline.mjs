import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { openProject } from '../../src/project-node.mjs'
import { emitReact } from '../../src/web.mjs'
const path = (name) => fileURLToPath(new URL(name, import.meta.url))
const read = (name) => readFileSync(path(name), 'utf8')
const local = (name) =>
  read(name + '.mjs')
    .replace(/^import .*$/gm, '')
    .replace(/^export /gm, '')
const compiled = emitReact(openProject(path('Studio.frame')).compile())
  .replace(/^import \* as React from "react"$/m, '')
  .replace(/^export \{.*$/gm, '')
  .replace(/^export default configure\(\)$/m, '')
  .replace(/^export /gm, '')
if (/^import |^export /m.test(compiled)) throw Error('Unexpected import or export in client output')
const css = read('app/studio.css').replace(
  /url\('\.\/fonts\/([\w-]+\.woff2)'\)/g,
  (_, file) =>
    'url(data:font/woff2;base64,' + readFileSync(path('app/fonts/' + file)).toString('base64') + ')'
)
const notices = [
  '../../vendor/NOTICE.txt',
  'app/fonts/dm-sans-LICENSE.txt',
  'app/fonts/newsreader-LICENSE.txt'
]
  .map(read)
  .join('\n')
const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Tidepress · Print studio</title><style>${css}</style></head>
<body><main></main><noscript>Enable JavaScript to edit your prints.</noscript>
<!--${notices.replaceAll('--', '—')}-->
<script>${read('../../vendor/react.js').replace(/<\/script/gi, '<\\/script')}</script>
<script type="module">
const {React,createRoot}=FrameVendor
const Studio=(()=>{
${compiled}
return configure
})()
${['collection', 'print', 'controls', 'local'].map(local).join('\n')}
const host=localLibrary(()=>localStorage)
let initial=firstEdition[0]
try{initial=host.read()[0]}catch{}
const App=Studio({...host,components:makePrintControls(React,'local')})
createRoot(document.querySelector('main')).render(React.createElement(App,{initial}))
</script></body></html>`
writeFileSync(path('../../demo/Tidepress.html'), html)
