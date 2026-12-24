// The linker asks only for reachable modules. Keep the exact text for
// diagnostics, and remember attempted reads so dev can follow missing files.
import { lstatSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { compileProject, projectLocation } from './project.mjs'
import { compile } from './check.mjs'
import { declarationResolver } from './typescript-node.mjs'
import { checkLocalFunction } from './effects-node.mjs'
import { allErrors, FrameError, maxErrors } from './parser.mjs'

export function openProject(path, compiler = compileProject, { buffers, resolver } = {}) {
  const input = resolve(path)
  const root = realpathSync(dirname(input))
  const entry = basename(input)
  const paths = new Set()
  const sources = new Map()
  let program
  const types = resolver ?? declarationResolver(root)

  function read(file, implementation = false) {
    if (sources.has(file)) return sources.get(file)
    const parts = file.split('/')
    if (
      (file !== entry && !file.endsWith('.frame') && !(implementation && file.endsWith('.mjs'))) ||
      /[\\:\0]/.test(file) ||
      parts.some((s) => !s || s === '.' || s === '..' || s.toLowerCase() === 'node_modules')
    )
      throw Error('Expected a project-relative Frame source path: ' + file)
    let target = root,
      stat
    // Reject links at every level, including when the final file doesn't
    // exist yet. A project cannot follow a link into another source tree.
    for (const part of parts) {
      target = join(target, part)
      stat = lstatSync(target, { throwIfNoEntry: false })
      if (stat?.isSymbolicLink()) throw Error('Symlink in source path: ' + file)
    }
    paths.add(target)
    if (buffers?.has(target)) {
      const source = buffers.get(target)
      sources.set(file, source)
      return source
    }
    if (!stat) return undefined
    if (!stat.isFile()) throw Error('Expected a source file: ' + file)
    if (implementation && stat.size > 65536) throw Error('Implementation exceeds 64 KiB')
    const source = readFileSync(target, 'utf8')
    sources.set(file, source)
    return source
  }
  return {
    paths,
    types,
    sources,
    compile(options) {
      types.reset()
      sources.clear()
      paths.clear()
      program = undefined
      const source = read(entry)
      if (source === undefined) throw Error('Missing source file: ' + path)
      // Keep accepting legacy single-file names outside module path syntax.
      const settings = {
        ...options,
        resolveJS: types.resolve,
        verifyJS: (fn, file) => checkLocalFunction(fn, file ?? entry, (path) => read(path, true))
      }
      program = /^[\w-]+(?:\.[\w-]+)*\.frame$/.test(entry)
        ? compiler(read, entry, settings)
        : compile(source, settings)
      for (const file of types.dependencies) paths.add(file)
      return program
    },
    // Read only the sources used by this successful build, in IR order.
    sourceText() {
      if (!program) throw Error('Compile the project before reading its source')
      return program.project?.files.map((row) => sources.get(row.file)).join('\n') ?? sources.get(entry)
    },
    format(error, displayPath = path) {
      if (!(error instanceof FrameError)) return error.message
      const errors = allErrors(error)
      if (errors.length > 1) {
        // Read each file from the top. The compiler stops at the limit.
        const files = [...new Set(errors.map((e) => e.file))]
        const count =
          errors.length < maxErrors ? errors.length + ' errors' : 'First ' + maxErrors + ' errors'
        return [
          ...[...errors]
            .sort((a, b) => files.indexOf(a.file) - files.indexOf(b.file) || a.at - b.at)
            .map((e) =>
              this.format(
                Object.assign(new FrameError(e.code, e.message, e.at, e.hint), {
                  file: e.file,
                  related: e.related
                }),
                displayPath
              )
            ),
          count
        ].join('\n\n')
      }
      // Linker errors already use local offsets. Back-end errors refer
      // to the combined IR, so map them back before showing a source line.
      let { file, at } = error
      if (!file && program) ({ file, at } = projectLocation(program, at))
      const label = (name) => (name && name !== entry ? join(dirname(displayPath), name) : displayPath)
      const message = new FrameError(error.code, error.message, at, error.hint).format(
        sources.get(file ?? entry) ?? '',
        label(file)
      )
      const related = error.related
      if (!related?.file || !sources.has(related.file)) return message
      const { line, column } = new FrameError('', '', related.at).location(sources.get(related.file))
      return message + '\n  ' + label(related.file) + ':' + line + ':' + column + '  ' + related.message
    },
    isInput(output) {
      if (paths.has(output)) return true
      const dest = statSync(output, { throwIfNoEntry: false })
      if (!dest) return false
      for (const name of paths) {
        const src = statSync(name, { throwIfNoEntry: false })
        if (src && src.dev === dest.dev && src.ino === dest.ino) return true
      }
      return false
    }
  }
}
