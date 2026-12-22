// Optional. Run after installing esbuild 0.25.12, react and react-dom 19.2.3 in a build directory.
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { readFileSync, writeFileSync } from 'node:fs'
const root = resolve(process.argv[2] || '.')
const load = createRequire(resolve(root, 'package.json'))
const esbuild = load('esbuild')
const names = ['react', 'react-dom', 'scheduler']
const license = names
  .map(
    (n) =>
      n +
      ' ' +
      load(n + '/package.json').version +
      '\n' +
      readFileSync(resolve(root, 'node_modules', n, 'LICENSE'), 'utf8')
  )
  .join('\n')
const result = esbuild.buildSync({
  stdin: {
    contents:
      'import * as React from "react"; import {createRoot} from "react-dom/client"; export {React,createRoot}',
    resolveDir: root
  },
  define: { 'process.env.NODE_ENV': '"production"' },
  bundle: true,
  globalName: 'FrameVendor',
  minify: true,
  format: 'iife',
  write: false,
  legalComments: 'inline'
})
writeFileSync(new URL('../vendor/NOTICE.txt', import.meta.url), license)
writeFileSync(new URL('../vendor/react.js', import.meta.url), result.outputFiles[0].text)
