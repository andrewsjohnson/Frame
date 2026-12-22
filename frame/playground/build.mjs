import { build } from 'esbuild'
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
mkdirSync('dist', { recursive: true })
await build({
  entryPoints: ['workbench.jsx'],
  outfile: 'dist/app.js',
  define: { 'process.env.NODE_ENV': '"production"' },
  bundle: true,
  minify: true,
  loader: { '.frame': 'text', '.css': 'text', '.woff2': 'dataurl' },
  legalComments: 'inline',
  target: ['es2020']
})
copyFileSync('index.html', 'dist/index.html')
const fontLicense = ['dm-sans', 'newsreader']
  .map((name) => readFileSync('../examples/tidepress/app/fonts/' + name + '-LICENSE.txt', 'utf8'))
  .join('\n')
writeFileSync('dist/studio-fonts.txt', fontLicense)
for (const file of ['app.css', 'tools.css', 'suites.css']) {
  const text = readFileSync(file, 'utf8')
  writeFileSync(
    'dist/' + file,
    '@layer frameBase, playground, frame;\n@layer playground {\n' + text + '\n}'
  )
}
copyFileSync('../demo/Server.html', 'dist/Server.html')

writeFileSync(
  'dist/Frame-specimen.html',
  readFileSync('../brand/Frame-specimen.html', 'utf8').replace('../demo/Playground.html', './index.html')
)
