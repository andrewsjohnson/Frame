# Debugging Frame expressions

Use `frame dev` to see the file, line, column and diagnostic code in the preview when a Frame expression throws. An error in an imported helper points into the helper itself. The position can also identify an operator inside a string interpolation.

## Build a module with source maps

```sh
node bin/frame.mjs build examples/library/Search.frame --target react --source-map -o Search.mjs
node bin/frame.mjs build examples/Studio.frame --target react-client --source-map -o Studio.mjs
node bin/frame.mjs build examples/Server.frame --target rsc --source-map -o frame-rsc
```

These builds include inline version 3 source maps. Run a Node host with `node --enable-source-maps` or enable source maps in the host's developer tools. A bundler must retain and compose the maps to preserve positions after further transformations. The RSC target maps the server and client modules independently. A page without any client roots keeps its empty client module.

The runtime interprets Frame expressions. A debug build gives each distinct expression offset a small JavaScript call site and maps that call site to a virtual URL such as `frame:///lib/Calc.frame`. The interpreter's own utility functions retain their JavaScript locations. In a mapped stack, look for the first Frame URL to find the failing expression. Subsequent Frame entries can identify callers.

Use the project sources in your editor to open these paths. The maps omit source text because a single file can contain both browser UI and server logic. The browser map includes only locations needed by the client graph. Paths and positions are still visible. Debugging adds code and an extra call during expression evaluation, so maps are opt-in.

## Read a location without parsing a stack

A thrown Frame expression error in a mapped module carries `error.frame`. This field works even when the host does not process stack maps. The error's existing code and message are preserved.

| Field | Meaning |
| --- | --- |
| `error.frame.file` | Project-relative source path |
| `error.frame.line` | One-based source line |
| `error.frame.column` | One-based UTF-16 column |
| `error.frame.offset` | Zero-based UTF-16 offset within that file |
| `error.at` | Original offset in the full linked program |

A React error boundary can inspect thrown render errors. Use the React host's `onError` callback for errors propagated from event handlers. Expected read and mutation failures continue through their recovery paths. Source maps do not change a failure into a thrown render error or expose provider exception details.

## Generate from memory

Pass the exact source files used to compile the complete program. The emitter splits the graph before collecting browser locations.

```js
import { compileProject } from './src/index.mjs'
import { emitReact } from './src/web.mjs'

const files = {
  'lib/Calc.frame': '// dependency\r\nexport fn quotient(d:Int) -> Int = 80 / d',
  'Main.frame': 'import { quotient } from "./lib/Calc"\ncomponent Main() { state n = 0 view { Text("🚆 {quotient(n)}") } }'
}
const ir = compileProject(files, 'Main.frame')
const text = emitReact(ir, { sourceMap: files })
```

Rendering this example raises `R0001` at the division operator in `lib/Calc.frame`, line 2, column 39. For a single unlinked program compiled with `compile(source)`, pass `{ sourceMap: source, entry: 'Main.frame' }`. The same options work with `emitReactClient` and `emitRSC`.

## Verify the behavior

```sh
node --test tests/maps26.test.mjs
```

The tests check imported expressions, Unicode offsets, the generated call sites, Node stacks, the live preview and separation of server-only files. Standalone HTML, native, WebAssembly and exported JavaScript function libraries do not accept `--source-map`.
