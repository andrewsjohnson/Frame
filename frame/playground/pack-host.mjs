// Build a real TSX consumer of the freshly generated module. The distribution's
// vendored React and ReactDOM provide the only runtime dependencies.
import { build } from 'esbuild'
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
const read = (file) => readFileSync(new URL(file, import.meta.url), 'utf8')
const dir = fileURLToPath(new URL('../examples/react/', import.meta.url))
const result = await build({
  stdin: {
    contents: `import Host from './Host.tsx'
    FrameVendor.createRoot(document.getElementById('root')).render(FrameVendor.React.createElement(Host))
  `,
    resolveDir: dir
  },
  write: false,
  bundle: true,
  minify: true,
  platform: 'browser',
  target: 'es2020',
  plugins: [
    {
      name: 'vendored-react',
      setup(build) {
        build.onResolve({ filter: /^react$/ }, () => ({ path: 'react', namespace: 'peer' }))
        build.onLoad({ filter: /.*/, namespace: 'peer' }, () => ({
          contents: 'module.exports=FrameVendor.React'
        }))
      }
    }
  ]
})
const safe = (src) => src.replace(/<\/script/gi, '<\\/script')
writeFileSync(
  new URL('../demo/ReactHost.html', import.meta.url),
  `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Preset studio · Frame in React</title>
<style>${read('../examples/react/host.css')}</style></head>
<body><div id="root"></div><!-- ${read('../vendor/NOTICE.txt')} -->
<script>${safe(read('../vendor/react.js'))}</script>
<script>${safe(result.outputFiles[0].text)}</script></body></html>`
)
