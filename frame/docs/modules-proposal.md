# Frame 0.6 proposal · Modules and live updates

Historical design sketch. For the implemented syntax see [Frame 0.9 modules](modules.md). Frame 0.5 compiles one file at a time. The imports and exports below are proposed syntax.

## Start with the Search example

Split the preset browser into three files. The dependency graph is small enough to inspect and large enough to expose a reloading bug. Changing the caption in a card should leave the current search in flight.

### Catalog.frame

```frame
export record Preset {
    id: Int, title: String, palette: String
    ink: Color, trails: Int
}

export source api.search(query: String) -> List<Preset>
```

### PresetCard.frame

```frame
import { Preset } from "./Catalog"

fn caption(p: Preset) -> String = "{p.palette} · {p.trails} trails"

export component PresetCard(item: Preset) {
    view {
        Title(item.title)
        Text(caption(item))
        Plot(trace(item.trails, item.id), ink: item.ink, height: 82px)
    }
}
```

### Search.frame

```frame
import { api.search } from "./Catalog"
import { PresetCard } from "./PresetCard"

component Search() {
    state query = ""
    resource results = api.search(trim(query)).debounce(300ms).latest()

    view {
        TextField("Search presets", bind query)
        match results {
            Loading => Spinner("Searching…")
            Failed(message) => {
                ErrorText(message)
                Button("Retry", onPress: results.retry)
            }
            Ready(items) => {
                for item in items key item.id { PresetCard(item) }
            }
        }
    }
}
```

## Rules to try first

- Keep the existing single-file entry rule for the root file. Imported files can contain just data types, functions or source declarations.
- Treat names as private to the file unless explicitly exported. A component can use its own private helper such as `caption`. Importing that helper from another file should give a diagnostic pointing to the declaration.
- Resolve relative paths within a project and report cycles with the import path. Use the same resolver with an in-memory file map for the playground and a directory for the CLI.
- Give exported types an identity based on their defining module. Two records with the same name in different modules should remain distinct. A public signature must expose all named types it mentions. Inferred values can flow between modules without putting the type name in local scope.
- Treat an exported source name such as `api.search` as one importable declaration. Keep its host key stable. Reject conflicting types for one host key.
- Put the first standard library modules on the same import path mechanism under `std/`. Start with collection and text helpers. Preserve existing unqualified built-ins while porting the examples.

## A concrete test for live editing

1. Open Search, hold replies and search for `ocean`. Edit the format of `caption` while the request is held. The log should still show exactly one ocean request. Release it and see the updated caption on both results.
2. Rename the `trails` field in the catalog alone. The editor should mark the broken references in the card module and link to the record declaration. The last valid program should remain usable.
3. Repair the card and change the provider to return the new shape. The compatible query should survive. A changed response contract should force one fresh request. Late replies from the old contract must be ignored.
4. Replace the query expression with `lower(trim(query))`. A new request is needed if the evaluated arguments changed. A private helper edit in an unrelated module should leave the request untouched.

A typed interface for each module makes it possible to recheck importers only when their dependencies change. Preserving a request also requires a stable component instance, source contract, host provider, policy and evaluated arguments. Recompilation and request lifetime are separate decisions.

