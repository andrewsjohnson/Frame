import { standaloneProgram } from './target.mjs'
import { createServer } from 'node:http'
import { lstatSync, statSync } from 'node:fs'
import { resolve, basename } from 'node:path'
import { createProjectCompiler } from './project.mjs'
import { openProject } from './project-node.mjs'
import { emitDevHTML } from './web.mjs'
import { previewLocations } from './source-map.mjs'

// Capture a baseline before sending an update. watchFile takes its first
// sample asynchronously. A client that creates a missing import as soon as
// it sees the diagnostic can otherwise turn that edit into the baseline.
function revision(file) {
  try {
    const s = lstatSync(file, { bigint: true, throwIfNoEntry: false })
    // Inode changes cover editors that replace the file on every save.
    return s && [s.dev, s.ino, s.size, s.mtimeNs, s.ctimeNs].join(':')
  } catch (error) {
    return error.code
  }
}

// One read-only, loopback-only project. Send typed data over the event stream.
export function serve(input, port = 4141) {
  const file = resolve(input)
  if (!statSync(file).isFile()) throw Error('Expected a source file')
  const clients = new Set()
  const html = emitDevHTML()
  const compiler = createProjectCompiler()
  const watched = new Map()
  let workingPaths = new Set()
  let current, timer, polling, working
  function rebuild() {
    let project
    try {
      project = openProject(file, compiler)
      const original = project.compile()
      const ir = standaloneProgram(original)
      const positions = previewLocations(original, ir, {
        sourceMap: project.sources,
        entry: basename(file)
      })
      current = { ir, positions }
      working = current
    } catch (e) {
      current = { error: project ? project.format(e, basename(file)) : e.message }
    }
    // A broken edit may hide imports. Keep the previous watchers until a
    // valid replacement establishes a new graph, and watch missing sources.
    const paths = project?.paths ?? new Set()
    paths.add(file)
    if (current.ir) workingPaths = paths
    else for (const name of workingPaths) paths.add(name)
    watched.clear()
    for (const name of paths) watched.set(name, revision(name))
    const message = 'data: ' + JSON.stringify(current) + '\n\n'
    for (const res of clients) res.write(message)
  }
  function poll() {
    let changed = false
    for (const [name, before] of watched) {
      const now = revision(name)
      if (now === before) continue
      watched.set(name, now)
      changed = true
    }
    if (changed) {
      clearTimeout(timer)
      timer = setTimeout(rebuild, 60)
    }
  }
  const server = createServer((req, res) => {
    const address = server.address()
    const host = '127.0.0.1:' + address.port
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
    res.setHeader('X-Frame-Options', 'DENY')
    if (
      req.method !== 'GET' ||
      req.headers.host !== host ||
      (req.headers.origin && req.headers.origin !== 'http://' + host)
    ) {
      res.writeHead(403).end()
      return
    }
    if (req.url === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(html)
      return
    }
    if (req.url !== '/events') {
      res.writeHead(404).end()
      return
    }
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' })
    const initial = current.error && working ? { ...working, error: current.error } : current
    res.write('data: ' + JSON.stringify(initial) + '\n\n')
    clients.add(res)
    res.on('close', () => clients.delete(res))
  })
  server.once('listening', () => {
    rebuild()
    polling = setInterval(poll, 100)
  })
  server.once('close', () => {
    clearTimeout(timer)
    clearInterval(polling)
  })
  server.stop = () => {
    for (const res of clients) res.end()
    server.close()
  }
  return server.listen(port, '127.0.0.1')
}
