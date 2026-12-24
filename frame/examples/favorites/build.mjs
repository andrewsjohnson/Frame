import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { openProject } from '../../src/project-node.mjs'
import { emitReact } from '../../src/web.mjs'

const path = (name) => fileURLToPath(new URL(name, import.meta.url))
const read = (name) => readFileSync(path(name), 'utf8')
export function buildFavorites() {
  const compiled = emitReact(openProject(path('Favorites.frame')).compile())
    .replace(/^import \* as React from "react"$/m, '')
    .replace(/^export \{.*$/gm, '')
    .replace(/^export default configure\(\)$/m, '')
    .replace(/^export /gm, '')
  if (/^import |^export /m.test(compiled)) throw Error('Unexpected import or export in client output')
  const script = `const {React, createRoot} = FrameVendor
const configureFavorites = (() => {
${compiled}
return configure
})()
${read('host.mjs').replace(/^export /gm, '')}
const App = configureFavorites(favoritesHost())
createRoot(document.querySelector('main')).render(React.createElement(App))`
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Pokémon favorites · Frame</title><style>${read('favorites.css')}</style></head>
<body><main></main><noscript>Enable JavaScript to try favorites.</noscript>
<!--${read('../../vendor/NOTICE.txt').replaceAll('--', '—')}-->
<script>${read('../../vendor/react.js').replace(/<\/script/gi, '<\\/script')}</script>
<script type="module">${script.replace(/<\/script/gi, '<\\/script')}</script></body></html>`
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (!process.argv[2]) throw Error('Provide an HTML output path')
  writeFileSync(process.argv[2], buildFavorites())
}
