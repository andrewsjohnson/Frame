import { build } from 'esbuild'
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
const title = 'Frame ' + JSON.parse(readFileSync('../package.json', 'utf8')).version
mkdirSync('dist', { recursive: true })
await build({
  entryPoints: ['workbench.jsx'],
  outfile: 'dist/app.js',
  define: { 'process.env.NODE_ENV': '"production"', FRAME_TITLE: JSON.stringify(title) },
  bundle: true,
  minify: true,
  charset: 'utf8',
  loader: { '.frame': 'text', '.css': 'text', '.woff2': 'dataurl' },
  legalComments: 'inline',
  target: ['es2020']
})
writeFileSync(
  'dist/index.html',
  readFileSync('index.html', 'utf8').replace('<title>Frame ·', '<title>' + title + ' ·')
)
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
