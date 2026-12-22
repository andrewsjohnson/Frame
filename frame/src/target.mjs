import { fail } from './parser.mjs'
import { splitProgram } from './graph.mjs'

// Never fall back to embedding a mixed program in a single browser file.
// The IR dump is for local compiler inspection and contains both graphs.
export function clientProgram(ir) {
  if (
    ![ir.components, ir.functions, ir.sources].some((list) =>
      list?.some((d) => d.placement === 'server' || d.mutation)
    )
  )
    return ir
  const entry = ir.components.find((c) => c.name === ir.entry)
  if (entry?.placement === 'server')
    fail(entry, 'A server entry needs a server build', 'E1130', 'Build with --target rsc -o app/frame.')
  return splitProgram(ir).client
}

// The offline HTML page and CLI preview have no application-supplied transport.
export function standaloneProgram(ir) {
  const client = clientProgram(ir)
  const foreign = client.functions.find((f) => f.js)
  if (foreign)
    fail(
      foreign,
      'JavaScript imports need an ES module target',
      'E1703',
      'Build with --target react or js.'
    )
  const write = client.sources?.find((d) => d.mutation)
  if (write)
    fail(
      write,
      'Server action ' + write.name + ' needs a host transport',
      'E1207',
      'Use --target react-client with configure({actions}) or build a server page with --target rsc.'
    )
  return client
}
