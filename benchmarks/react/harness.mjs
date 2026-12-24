// Share a production React installation across all variants on one page.
export async function bundle(builds, contents) {
  // Reading archived results and computing medians needs only Node.
  const { build } = await import('esbuild')
  return (
    await build({
      stdin: { contents, resolveDir: process.cwd(), loader: 'tsx' },
      bundle: true,
      write: false,
      minify: true,
      jsx: 'automatic',
      legalComments: 'none',
      define: { 'process.env.NODE_ENV': '"production"' },
      plugins: [
        {
          name: 'fixture',
          setup(b) {
            b.onResolve({ filter: /^bench:/ }, (a) => ({ path: a.path.slice(6), namespace: 'fixture' }))
            b.onLoad({ filter: /.*/, namespace: 'fixture' }, (a) => ({
              contents: builds[a.path],
              loader: 'tsx',
              resolveDir: process.cwd()
            }))
          }
        }
      ]
    })
  ).outputFiles[0]
}

export function median(ns) {
  const sorted = ns.slice().sort((a, b) => a - b)
  return (sorted[Math.floor((ns.length - 1) / 2)] + sorted[Math.floor(ns.length / 2)]) / 2
}

// Import a second, trusted SDK only when requested. Both compilers see the
// same source. Their outputs share the same browser, React and host callbacks.
export async function previousCompiler() {
  if (!process.env.FRAME_BASELINE) return null
  const { pathToFileURL } = await import('node:url')
  const { resolve } = await import('node:path')
  const { readFileSync } = await import('node:fs')
  const file = (relative) => pathToFileURL(resolve(process.env.FRAME_BASELINE, relative))
  const { compile } = await import(file('src/check.mjs'))
  const { emitReact } = await import(file('src/web.mjs'))
  return {
    version: JSON.parse(readFileSync(file('package.json'), 'utf8')).version,
    build: (source) => emitReact(compile(source))
  }
}
