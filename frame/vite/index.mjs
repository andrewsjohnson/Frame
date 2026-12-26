import { createHash } from 'node:crypto'
import { readFileSync, realpathSync } from 'node:fs'
import { basename, dirname, isAbsolute, relative, resolve, sep } from 'node:path'
import { openProject } from '../src/project-node.mjs'
import { createProjectCompiler } from '../src/project.mjs'
import { emitReact, runtimePrefix } from '../src/web.mjs'
import { writeTypes } from '../tools/sync-types.mjs'

// Restrict the virtual graph to browser-safe runtime modules. Keep their
// real ESM boundaries so unused helpers disappear from production builds.
const runtimeFiles = new Set(
  [
    'catalog',
    'design',
    'devtools',
    'sensitive',
    'history',
    'interop',
    'local-react',
    'local-eval',
    'local-writes',
    'local-rows',
    'local-labels',
    'update-trace',
    'scalar',
    'time',
    'values',
    'collation',
    'number-text',
    'collections',
    'controls',
    'machine',
    'mutations',
    'palette',
    'parser',
    'pool',
    'react',
    'resources',
    'text-input',
    'trails',
    'vite-client'
  ].map((name) => name + '.mjs')
)
const internalPrefix = '\0' + runtimePrefix
const normalize = (file) => file.split(sep).join('/')
const directive = '//# sourceMappingURL=data:application/json;base64,'
function splitMap(code, dev) {
  const i = code.lastIndexOf('\n' + directive)
  if (i < 0) return { code, map: null }
  const map = JSON.parse(Buffer.from(code.slice(i + 1 + directive.length), 'base64').toString())
  // Don't let Vite fill in full source files. A Frame entry may also contain server code.
  // Rollup resolves load maps against the module directory. A URL scheme
  // there becomes a bogus path segment in the final .js.map.
  if (!dev) map.sources = map.sources.map((path) => decodeURIComponent(path.slice('frame:///'.length)))
  map.sourcesContent = map.sources.map(() => '')
  return { code: code.slice(0, i + 1), map }
}
function local(root, file) {
  const path = relative(root, realpathSync(dirname(file)))
  return !isAbsolute(path) && !path.split(sep).some((part) => part === '..' || part === 'node_modules')
}

// Each imported entry has its own linker cache. Frame-to-Frame imports are
// internal to the linker, so Vite needs to know which entries to invalidate.
export default function frame({ types = true, devtools = true, hideValues = false } = {}) {
  // A mistyped setting must not leave values on show.
  if (typeof hideValues !== 'boolean') throw TypeError('hideValues must be true or false')
  const entries = new Map()
  const designs = new Map()
  // The CSS scope alone does not uniquely identify the complete rule table.
  function registerDesign(design) {
    const data = JSON.stringify(design).replace(/</g, '\\u003c')
    const name = 'design/' + createHash('sha256').update(data).digest('hex') + '.mjs'
    designs.set(name, 'export default ' + data)
    return runtimePrefix + name
  }
  let dev, root, maps
  function compile(context, id, code, options) {
    const [name, query = ''] = id.split('?')
    if (
      !name.endsWith('.frame') ||
      !isAbsolute(name) ||
      /(?:^|&)(raw|url|worker|sharedworker)(?:&|=|$)/.test(query)
    )
      return
    const file = resolve(name)
    let entry = entries.get(file)
    if (!entry) {
      entry = { compiler: createProjectCompiler(), deps: new Set() }
      entries.set(file, entry)
    }
    const buffers = code === undefined ? undefined : new Map([[file, code]])
    const project = openProject(file, entry.compiler, { buffers })
    try {
      const ir = project.compile()
      const output = emitReact(ir, {
        entry: basename(file),
        sourceMap: maps ? project.sources : false,
        vite: {
          dev: dev && !options?.ssr,
          devtools,
          hideValues,
          registerDesign: dev ? undefined : registerDesign
        }
      })
      if (types && local(root, file)) writeTypes(file, ir)
      return splitMap(output, dev)
    } catch (error) {
      context.error(project.format(error, normalize(relative(root, file))))
    } finally {
      entry.deps = new Set([...project.paths, ...project.types.dependencies].map(normalize))
      for (const path of entry.deps) if (path !== normalize(file)) context.addWatchFile(path)
    }
  }
  return {
    name: 'frame-language',
    enforce: 'pre',
    configResolved(config) {
      root = realpathSync(config.root)
      dev = config.command === 'serve'
      maps = dev || !!config.build.sourcemap
    },
    resolveId(id, importer) {
      // Relative imports inside our graph must resolve to the same modules
      // as direct imports emitted for the Frame entries.
      let name
      if (id.startsWith(runtimePrefix)) name = id.slice(runtimePrefix.length)
      else if (importer?.startsWith(internalPrefix) && id.startsWith('./')) name = id.slice(2)
      else return
      if (runtimeFiles.has(name) || designs.has(name)) {
        return { id: internalPrefix + name, moduleSideEffects: false }
      }
    },
    // In builds Rollup records the load result as the original source.
    // Returning a map only from transform would embed the entire input
    // (including any private server declarations) in the final .js.map.
    load(id) {
      if (id.startsWith(internalPrefix)) {
        const name = id.slice(internalPrefix.length)
        if (runtimeFiles.has(name))
          return readFileSync(new URL('../src/' + name, import.meta.url), 'utf8')
        return designs.get(name)
      }
      if (!dev) return compile(this, id)
    },
    transform(code, id, options) {
      // Let the dev server enforce its filesystem access rules first.
      if (dev) return compile(this, id, code, options)
    },
    handleHotUpdate({ file, modules, server }) {
      const updates = new Set(modules)
      for (const [id, entry] of entries) {
        if (!entry.deps.has(normalize(file))) continue
        for (const node of server.moduleGraph.getModulesByFile(normalize(id)) ?? []) updates.add(node)
      }
      if (updates.size > modules.length) return [...updates]
    },
    closeBundle() {
      entries.clear()
      designs.clear()
    }
  }
}
