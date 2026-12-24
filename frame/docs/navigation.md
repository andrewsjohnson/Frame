# Typed destinations

Use a destination when someone should be able to copy a link, refresh a detail screen and return to the same search. One entry component owns the URL fragment. The application chooses which state is public.

```frame
type Screen = Index | Detail(Int) | InvalidLink

component Guide() {
    state screen: Screen = Index
    state query = ""
    state page = 1
    destination screen(query, page) recover InvalidLink

    action show(id: Int) { edit { screen = Detail(id) } }
    action index() { edit { screen = Index } }

    view {
        match screen {
            Index => Column {
                TextField("Search", bind query)
                Text("Page {page}")
                Button("Open item 25", onPress: show(25))
            }
            Detail(id) => Column {
                Title("Item {id}")
                Button("Back to index", onPress: index)
            }
            InvalidLink => Button("Invalid link. Open index", onPress: index)
        }
    }
}
```

Open the standalone page at `#/index?query=red%20fox&page=2`. Select **Open item 25**. The fragment becomes `#/detail/25?query=red%20fox&page=2`. Refreshing keeps the detail open. **Back to index** returns to the search. Browser Back and Forward also work.

## Declaring a route

`destination screen(query, page) recover InvalidLink` names a local state field with a concrete union type, then a list of other state fields to share. Write `screen()` to share only the screen. The compiler checks the declaration, constructor arguments and exhaustive matches. Inside the component, navigation is a normal typed edit.

| State | URL representation |
| --- | --- |
| Union case | Lowercase path such as `#/index` or `#/detail` |
| Case arguments | One path segment per `Int`, `String` or `Bool`, in declaration order |
| Listed query fields | Named values for those scalar types and unions whose cases take no arguments |
| Other state | Stays in the running instance, including during history traversal |

Strings use percent encoding. Booleans use `true` and `false`, integers use signed 32-bit decimal notation and enum values use their exact case name. Fields equal to their initial values are omitted. Empty fragments and missing fields use the initial state. Keep credentials and private data out of shared fields.

## Handling invalid links

An unknown path, incorrect parameter count, malformed encoding, invalid typed value, duplicate key or unlisted field triggers the recovery case. Recovery must take no arguments and belong to the screen union. The entire query resets to defaults, even if some fields are valid.

The app checks its own domain rules. For example, `#/detail/9999` contains a valid integer. A catalog with 1,025 entries should show a missing-item screen for that ID. The [Pokédex](../../Pokedex/Pokedex.frame) also checks generation, type and page bounds.

## History and scroll

Changing the path adds a browser history entry. Editing query state replaces the current entry, so typing a search leaves Back useful. Frame restores all listed fields in one state change. Before leaving a screen, Frame records the document scroll offset and the offsets of scrollable elements with a stable, unique `part`, such as `Grid(part: resultsGrid)`. Returning to the same index restores these positions after render. Positions live in browser history on this device. Sharing a URL shares only the typed fields.

This adapter works in the browser with standalone HTML and the standard React renderer. The fragment stays on the client, including when a server supplies the initial HTML. Use one destination owner per browser window and reserve the fragment for it. Applications with their own hash router should keep ownership in one place.
