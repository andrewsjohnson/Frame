# Frame modules

A Frame application starts with one entry file. Its last component with a body runs. Other files can contain just data types, source declarations, helpers, styles or models. They have no initialization code.

Placement and visibility are separate. Write `export server fn`, `export server source` or `export server component` to make a declaration available to another module on the server. Import it by name as usual. A renamed import or an unmarked helper still retains its server dependency. A shared module may also export `client component` declarations. The [server build](server.md) follows the resolved calls, so the two sides can share a file.

Use `export server action` to share a [write contract](actions.md). Its public name, data types and invalidation list are part of the interface. Imported names resolve to their original provider keys even after renaming. A change to the list invalidates the exported signature.

Run the three-file [trail library](../examples/library/Search.frame) from the SDK directory.

```sh
node bin/frame.mjs check examples/library/Search.frame
node bin/frame.mjs dev examples/library/Search.frame
```

## Split a program

[Catalog.frame](../examples/library/Catalog.frame) owns the data contract. Only declarations marked `export` are available to other files.

```frame
export record Preset {
    id: Int, title: String, palette: String
    ink: Color, trails: Int
}

export source api.search(query: String) -> List<Preset>
```

[PresetCard.frame](../examples/library/PresetCard.frame) imports the record and keeps its formatting helper private. An imported function also works as a chain when its first parameter accepts the receiver.

```frame
import { Preset } from "./Catalog"

fn caption(p: Preset) -> String = "{p.palette} · {p.trails} trails"

export component PresetCard(item: Preset) {
    view {
        Title(item.title)
        Text(item.caption())
    }
}
```

[Search.frame](../examples/library/Search.frame) needs only the host source and card. The type of `item` flows from the response into `PresetCard`. Writing `Preset` in a type annotation or constructing a preset here would require importing that name too.

```frame
import { api.search } from "./Catalog"
import { PresetCard } from "./PresetCard"

component Search() {
    state query = ""
    resource results = api.search(query.trim().lower())
        .debounce(300ms).cacheFor(5min).staleAfter(30s).latest()

    view {
        TextField("Search presets", bind query)
        match results {
            Loading => Spinner("Searching…")
            Failed(message) => ErrorText(message)
            Ready(items) => {
                for item in items key item.id { PresetCard(item) }
            }
        }
    }
}
```

Try editing the private `caption` function while a request is in flight. The function keeps its identity. Rename `trails` in the record alone to see the broken reference in the card and the related declaration in the catalog. Repair the references and update the provider to match the new response. The shared resource contract includes reachable record and variant shapes.

## Name and path rules

The CLI also supports [typed JavaScript imports](imports.md) from local .mjs and .js files or package names. The following rules cover Frame modules.

- Import names explicitly. `import { Preset as Saved, api.search as find } from "./Catalog"` gives local names `Saved` and `find`. A source is a single declaration, including its dots. The host still provides `api.search`. Repeated declarations of a host key must agree on parameter names, parameter types and result type.
- A declaration belongs to its defining module. Two modules can have private helpers with the same name. Two records with the same name and fields are distinct types. An alias preserves identity. Public signatures must expose only public named types, including nested types and model fields.
- Imports of a variant type bring its cases into scope. A host passes a value such as `{ tag: "Some", values: [42] }` using the declared case spelling. Matching checks the cases of the specific type.
- `record`, `type`, `fn`, `source`, `server action`, `component`, `react component`, `model`, `style` and `theme` can be exported. Imports do not automatically re-export names. There are no package downloads, wildcard imports, default exports or module initialization effects.
- Relative paths start with `./` or `../`. Each path segment uses letters, digits, underscores or hyphens, with internal dots allowed. The `.frame` extension is optional. Paths are normalized within one project root. The CLI takes the entry directory as that root. The in-memory compiler uses the root of the supplied file map. Cycles are diagnosed on the edge that closes the loop.
- Only reachable files are read. A project may contain up to 256 reachable files, 2,000,000 UTF-16 code units in a linked module and 2,000,000 across the project. The standalone parser and formatter retain the 100,000-unit limit. Keep generated catalogs in a separate module.

Two standard modules expose existing built-ins. Existing code can keep using their unqualified names. Explicit imports allow aliases.

| Module            | Names                                                                                 |
| ----------------- | ------------------------------------------------------------------------------------- |
| `std/text`        | `contains`, `lower`, `trim`                                                           |
| `std/collections` | `append`, `count`, `filter`, `includes`, `map`, `reduce`, `remove`, `reverse`, `rotate`, `sortBy`, `take` |

```frame
import { lower as fold } from "std/text"
import { map as select } from "std/collections"

component Labels() {
    let labels = [" OCEAN ", " NIGHT "].select(s => s.trim().fold())
    view { for label in labels key label { Text(label) } }
}
```

## Compile in memory

```js
import { compileProject, createProjectCompiler, mount } from './src/index.mjs'

const files = {
  'Greeting.frame': 'export fn hello(name:String)->String="Hello {name}"',
  'App.frame': 'import { hello } from "./Greeting" component App(){view{Text(hello("Ada"))}}'
}
const ir = compileProject(files, 'App.frame', { wasm: false })
const instance = mount(ir)
console.log(instance.getSnapshot().view[0].args.text)
instance.dispose()

const rebuild = createProjectCompiler()
rebuild(files, 'App.frame')
files['Greeting.frame'] = files['Greeting.frame'].replace('Hello', 'Welcome')
rebuild(files, 'App.frame')
console.log(rebuild.stats)
```

`compileProject(files, entry, options)` accepts a plain object, a `Map` or a synchronous reader `file => text`. A reader receives normalized project-relative paths and returns `undefined` for a missing file. The compiler itself has no filesystem or network access. `projectDependencies(source, file)` returns the unique direct file imports of one module, excluding standard modules.

`createProjectCompiler()` returns a function with the same arguments. It compares exact source text against the last successful build and reuses unchanged parses. The checker validates the whole reachable program each time. `rebuild.stats.parsed` and `.reused` list files, and `.interfacesChanged` reports files whose own exported signatures changed. A private formatting edit changes only the card parse. A field rename changes the catalog signature. A failed build leaves the last successful parse cache and statistics intact.

## React controls in modules

`export react component Picker(value: String, onChange: Action<String>)` exposes a declaration to other Frame files. An import such as `import { Picker as Choose } from "./Controls"` permits `Choose(value, choose)` in a view. The host registry still uses `Picker`. Use a unique host name for each external control. Slot names follow the component interface and slot bodies follow the caller's module scope. See [composition](composition.md).

## Locations and editor support

The result is a serializable Frame IR. A single file without module syntax has the same IR as `compile(source)`. Linked programs also contain `ir.project.entry` and `ir.project.files`. Each reachable file supplies its `file`, `start`, `end`, direct `imports`, `exports` and a `symbols` object mapping visible local spellings to linked identifiers. Linked identifiers are implementation details. Source text stays with the caller.

- Linked IR offsets are UTF-16 positions in the original files joined with one newline in `ir.project.files` order, dependencies first. A file spans `[start, end)`. The position at `end` belongs to its end of file. `projectLocation(ir, offset)` returns `{ file, at }` with a file-local offset. A plain single-file result has no file label.
- A compiler `FrameError` already has file-local `file` and `at`. Format it with `error.format(files[error.file], error.file)`. An optional `error.related` carries `{ file, at, message }` for a second location.
- `projectFileIR(ir, file)` supplies an editor view for `complete(source, offset, { ir: view })`. Local declarations use file offsets. Imports have `at: -1`. An inferred type absent from local scope remains available for field lookup with `hidden: true` and a readable `displayName`. An in-memory program also supports type probes during editing. Use the original linked IR for execution.
