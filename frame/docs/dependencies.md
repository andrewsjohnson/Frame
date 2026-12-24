# Refresh only the reads a write changes

A successful write can refresh a single record and every view of a collection. Declare that dependency once on the server action. The caller handles the optimistic change, and the resource owners keep their existing loading and retry behavior.

```frame
record Choice { id: Int, starred: Bool, refuse: Bool }
record Detail { starred: Bool, reads: Int }
record Shelf { names: List<String>, reads: Int }
type SaveIssue = Rejected

source dex.detail(id: Int) -> Detail
source dex.favorites() -> Shelf
server action dex.save(choice: Choice) -> Bool throws SaveIssue
    invalidates dex.detail(id: choice.id), dex.favorites
```

With `choice.id` equal to 25, Frame refreshes `dex.detail(25)` and `dex.favorites()`. Reads for IDs 1 and 133 keep their values, timers and outstanding requests. A rejection leaves all four reads alone.

## Try the offline example

Run these commands from the Frame SDK directory.

```sh
node examples/favorites/build.mjs Frame-Favorites.html
node --test tests/dependencies14.test.mjs
```

Open `Frame-Favorites.html` in a browser. The example bundles the SDK’s local React vendor files and uses an in-memory host. Reloading clears all favorites and counters.

1. Press **Star Pikachu**. The button switches to **Remove Pikachu** immediately. The previous detail and list stay visible while the write is pending.
2. When the host accepts the save, Pikachu appears under **Saved favorites**. Its detail count and the list count rise from 1 to 2. Bulbasaur and Eevee stay at 1.
3. Check **Simulate refusal** and press **Remove Pikachu**. The optimistic change rolls back. Pikachu stays on the list and all counters hold.
4. Uncheck **Simulate refusal** and try removing Pikachu again. Only the same two counts advance.

[The Frame component](../examples/favorites/Favorites.frame) owns the interactions and declares both resources. [The host](../examples/favorites/host.mjs) counts provider calls and deliberately delays saves so you can see the pending state. The refusal switch is part of this fixture. In production, decide permissions on the server and use [a checked action handler](actions.md).

With the repository’s React benchmark dependencies installed, `CHROME=/path/to/chromium node examples/favorites/verify.mjs` runs the same sequence offline in desktop and narrow browser viewports.

## Choose a scope

| Declaration | Effect after a validated success |
| --- | --- |
| `invalidates dex.detail(id: choice.id)` | Expires only the complete argument set selected by the write. |
| `invalidates dex.detail` | Expires every argument set for that read source. |
| `invalidates dex.detail(choice.id), dex.favorites` | Combines targeted and whole-source refreshes on different reads. |
| No `invalidates` clause | Leaves resource refresh to the normal cache policy or an explicit retry. |

A selector uses the read’s argument labels and types. Positional arguments, named arguments in any order and the usual label shorthand are supported. For example, the language can target a translated detail with two inputs.

```frame
source catalog.entry(id: Int, locale: String) -> String
server action catalog.rename(id: Int, language: String, title: String) -> String
    invalidates catalog.entry(locale: language, id:)
```

- Supply every read argument. Exact equality covers `Int`, `String` and `Bool`. Select values from write parameters or their nested record fields. Each path uses the invocation’s checked input, even if the user navigates or edits while the request is pending.
- Declare each public read source at most once per action. The checker rejects private sources, other writes, repeated targets, computed expressions, result paths and non-scalar keys with `E1202`. Ordinary argument and field diagnostics still apply.
- A bare target is useful for collections with several filters or pages. Frame has no partial-key matching, wildcard syntax, runtime tag registry or automatic record merging. For one write affecting multiple IDs of the same source, use the bare target.
- Exported contracts include the dependencies. The component catalog keeps all target names in `invalidates` and maps targeted source names to argument paths in `invalidationKeys`. For the first example the latter is `{"dex.detail":{"id":"choice.id"}}`. These are paths in the declaration. No live request values enter the catalog.

## How updates propagate

The write and the readers must share the same resource cache, read source name and provider function. A mounted React tree shares a cache by default. When mounting several roots explicitly, pass the same `resourceCache` and `sources` to share updates. Separate user sessions should use separate caches. The existing host call `cache.invalidate(name, provider)` remains a whole-source operation.

On success, matching active resources refresh. Eligible peers share the request. Matching inactive cache entries expire and reload on demand. A superseded in-flight read cannot replace the fresh answer, even if its provider ignores cancellation. Uncached active resources also match, with their usual independent requests. A refresh preserves the last ready value while new data arrives.

A render can start before a save and commit after it. Frame checks for intervening invalidations before adopting the render’s cache hit or server snapshot. The cache retains a bounded history of selective invalidations. A render delayed past that history window refreshes conservatively at commit.

The optimistic edit affects local state. Other readers see confirmed data through their own resources. A failed write restores any proposed fields it still owns. A late refusal cannot undo a newer success. A late success can still change server data, so it refreshes the originally selected keys even when newer local input wins. The server remains responsible for durable ordering and conflict detection. See [server actions and optimistic edits](actions.md) for the full lifecycle.
