# Layouts, slots and React controls

Open [Studio](https://frame-lang-playground.andrewjohnson598.chatgpt.site/#Studio) or `demo/Playground.html`. The source is [Studio.frame](../examples/Studio.frame). Choose **Ember**, press **Remix**, and move **Density**. In the React inspector, switch from **Swatches** to **Select**. The select shows Ember and the drawing keeps its seed. Pick Iris and step backward once in **History**. The select should show Ember again.

## Give a layout a place for content

```frame
component Panel(title: String, children: View, tools: View?) {
    view {
        Column {
            Row {
                Title(title)
                slot tools
            }
            slot children
        }
    }
}

component App() {
    state count = 0
    action add() { edit { count = count + 1 } }

    view {
        Panel("Counter") {
            tools { Button("Add", onPress: add) }
            Text("Total {count}")
        }
    }
}
```

The layout decides where each slot appears. The caller owns the variables, actions and bindings in its content. The button edits `App.count`. `Panel` can place it in a toolbar without knowing how to update a counter.

- `View` is a required content parameter. `View?` is optional and renders nothing when omitted. Write `slot tools` in a view to display that input.
- A trailing block supplies `children`. Write `tools { ... }` directly inside the call to supply named content. A lowercase name matching a declared slot takes precedence over a component of the same name. Use `tools() { ... }` for the component. The explicit `slot tools { ... }` form remains valid. You may use `slot children { ... }` explicitly. Supply each slot once. A bare empty block supplies empty children when a children slot exists.
- To forward a slot, write `tools { slot tools }`. The outer name refers to the receiving layout, the inner name to the caller. Place conditionals **inside** named blocks.
- A slot is a component input. It cannot be saved in state, passed to a pure function or used as an ordinary data expression. Repeating a slot in two different places gives its nested Frame components independent local state. A shared binding still points to its original field.

## Let the control choose a value

```frame
react component PaletteTabs(
    label: String, value: String, options: List<String>,
    onChange: Action<String>
)

component App() {
    state palette = "Ocean"
    action choose(name: String) { edit { palette = name } }

    view {
        PaletteTabs("Palette", palette, ["Ocean", "Ember", "Iris"],
                    onChange: choose)
        Button("Reset", onPress: choose("Ocean"))
        Text(palette)
    }
}
```

`onChange: choose` gives a control permission to supply one string later. `onPress: choose("Ocean")` captures the value now and produces an event with no parameters. Dispatch always runs against current state. Frame checks both uses at compile time and validates the payload supplied by the host at runtime. Use a record for multiple fields. The callback carries an event, so the React caller should ignore its return value. A JavaScript host that calls a handler with malformed data must handle the rejected promise. A parameterless `Action` ignores any extra DOM event.

## Put Frame inside a React page

Open `demo/ReactHost.html` offline. The [React host](../examples/react/Host.tsx) passes a controlled caption input as JSX. Studio forwards it through the footer of Panel. The page owns the caption. Frame owns the palette, density and seed. Switch between controls while editing each.

Regenerate the example from the SDK root with Node 20 or newer.

```sh
node bin/frame.mjs build examples/Studio.frame --target react-client -o examples/react/Studio.mjs --force
node bin/frame.mjs build examples/Studio.frame --target types -o examples/react/Studio.d.mts --force
```

Copy both generated files, `Host.tsx` and `host.css` into a TypeScript React app. Import the stylesheet at the page or layout and render `<Host />`. A React Server Component can render the client entry. Keep state, callbacks, adapter configuration and control registration in the client module. The initial HTML may contain a prerender of the client UI. With `react-client` alone, Frame resources start on mount. To load data on the server use a [server entry with `--target rsc`](server.md). Keep slots and actions on the client side of the boundary.

For a regular React build choose `--target react`. The declarations are identical. See the [TypeScript walkthrough](typescript.md) for a custom control and a complete host page.

## Register your own control

A `react component` declaration describes a host interface. Its implementation lives in React. Both the default export's `components` prop and `configure({ components })` take an object keyed by the declared name. A per-root registry replaces the configured one. Declare the configured component at module scope so React can preserve its identity across renders. Register all reachable controls, including controls in conditional arms. An imported alias leaves the registration name unchanged.

A host receives Frame slot content as React elements. Give each slot one stable position to preserve child identity and debugger paths. A host can omit a slot without mounting its Frame children. If it renders the same JSX repeatedly in a loop, the debugger cannot distinguish those copies. Use a keyed Frame loop or distinct slots instead. The debugger records Frame state and completed reads. React hooks, DOM focus, host side effects and private control state stay outside the history graph.

The playground, local development server and standalone HTML include one demonstration implementation for the exact `PaletteTabs` contract shown above. The playground also offers a select implementation. Use a React build to supply additional controls. Frame code cannot import or execute arbitrary JavaScript. Host code has the permissions of its application. Pass typed data and callbacks across this boundary. `Binding<T>` belongs to Frame components and is disallowed on a declared React control.

| Code | What to check |
| --- | --- |
| `E1001` | The name must match a declared slot. |
| `E1002` | Supply each slot once, including implicit children. |
| `E1003` | Provide the missing required content. |
| `E1004` | Use a view placeholder or a direct slot block. |
| `E1005` | Check the bodyless declaration and reserved React parameters. |
| `E1008` | The standalone exporter lacks the requested React implementation. |
| `E1009` | Rename a React entry input named `key` or `ref`. |
| `R1001` | Register a React component under its original name. |
| `R1002` | Mount the containing Frame component through a React host. |

