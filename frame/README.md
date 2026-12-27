# Frame 1.3.0

**1.3 stable** · Try [incremental lists](docs/collections.md), [profile an update](docs/profiling.md) and inspect the [production update plan](docs/updates.md). Try [Direct React builds](docs/direct.md) with `--direct` for small controls. Direct remains opt-in and experimental.

Frame is a typed language for React applications. It combines state, computed values, actions, asynchronous data, styles and views. Frame 1.0.0 establishes the [1.x compatibility contract](docs/compatibility.md) for documented Frame source and React 19 hosts. The native terminal and WebAssembly targets remain experimental.

**New to Frame?** Open the [offline developer handbook](demo/Handbook.html) to compare the Frame and TypeScript versions of a slider, try a rejected write, or [start a project](docs/start.md). [Use the generated component in React](docs/react-start.md) and keep your existing TypeScript host.

**Vite and TypeScript** · Run `node bin/frame.mjs init my-app --vite` from this checkout to get a React 19 starter with typed `.frame` imports, a shared runtime, hot updates and an in-browser state inspector. Run `npm run check` in the generated project to check every imported entry and the TypeScript host before starting Vite. See the [development guide](docs/vite.md) for setup and editor support.

## New in 1.3

The [fixed-list renderer](docs/updates.md) avoids duplicate validation when React first attaches to server markup. It skips refs for captions that can never change. The [Relay reference app](../Relay/README.md) can restore a full board after filtering without rebuilding the rows. Rebuild generated components with the new SDK. Existing Frame source works unchanged.

## New in 1.2

Open [Checkout](demo/Playground.html#Checkout) to try validation and pricing. Click **Updates** to see which controls read each field. [Production updates](docs/updates.md) now include eligible single server writes. Direct input bindings and smaller production modules require no new syntax.

## New in 1.1

Use [Update impact](docs/updates.md) to follow a state change through derived fields, stateless children, controls and conditions. Unchanged view regions and keyed rows can be reused in the general renderer. The [editor](docs/editor.md) supports incremental checks, local navigation, safe local rename and quick fixes.

## Get started

Start with [Your first Frame app](docs/start.md) or open the [offline playground](demo/Playground.html#Content). Existing 1.x projects can keep their source. Rebuild generated code and declarations with the stable CLI. See the [release record](docs/roadmap.md) for verification and ongoing device checks.

## What changed in RC4

Write `header { ... }` directly inside a component call to supply a declared slot. Keep `slot header` in the receiving view. The [live example](demo/Playground.html#Content) shows a header, a default body and controls that update caller state. Try `frame docs arguments` or see the [composition guide](docs/composition.md). The explicit RC3 syntax still works. Review the [migration note](docs/compatibility.md#upgrading-from-rc3) if a lowercase component shares a slot name.

## What changed in RC3

[Arguments and children](docs/arguments.md) covers positional parameters, named options and shorthand. Try **Content** in the [playground](demo/Playground.html#Content). Both buttons update the same counter. Unmarked signatures keep accepting RC2 calls.

## What changed in RC2

- [Relay](../Relay/README.md) is an issue tracker developed outside the SDK. Its Frame modules own filters, ordering, draft state, optimistic writes and rollback. A TypeScript host supplies React controls and local persistence. Try [the standalone app](../Relay/Relay.html).
- Hot replacement releases retired previews. The Tidepress playground keeps the edited title and compatible state across code changes and syntax recovery.
- The React host respects explicit data props such as `style`, applies defaults to `undefined` and leaves composition keystrokes to the input method. TypeScript checking distinguishes type-only exports from runtime values. See [upgrading from RC1](docs/compatibility.md#upgrading-from-rc1).
- Tidepress exports an immutable snapshot in a worker on supported browsers. Editing can continue during rendering. The existing canvas path remains available when workers are unavailable.

## Start with Tidepress

- Open [Tidepress](demo/Tidepress.html) in a browser. Choose a print, remix the landscape and export a PNG. Try saving a one-character title, then correct it and save again. The draft survives a rejected save.
- For editable source, open [the Tidepress playground](demo/Tidepress-Playground.html). Edits compile locally. Run the tests and try the formatter. The playground stores its sample collection in memory.
- For the real React Server Components host, follow [the reference project guide](examples/tidepress/README.md). The same Frame editor runs as a standalone React module and a Next.js island. The standalone build uses local browser storage. The server example stores a session cookie.
- Read the [release checklist](docs/roadmap.md) and [compatibility and migration guide](docs/compatibility.md) before upgrading a project. The SDK is distributed as a source archive.

## Verify the release

Use Node 20 or newer for the CLI. The compiler and SDK tests run from an extracted archive. The optional Next.js and browser checks have their own pinned dependencies.

```sh
node bin/frame.mjs --version
node bin/frame.mjs check examples/tidepress/Page.frame
node bin/frame.mjs fmt --check examples/tidepress/*.frame tests/Tidepress.test.frame
node bin/frame.mjs test tests/Tidepress.test.frame
node tools/verify-rc.mjs
npm test
```

The following work first shipped together in RC1. The numbers refer to roadmap milestones.

| Milestone | What to try |
| --- | --- |
| 0.25 | [Typed resource failures and server action refusals](docs/recovery25.md), bounded read retries, refresh warnings and optimistic rollback. |
| 0.26 | [Formatting](docs/format.md) from the CLI, language server and playground. [Source maps](docs/source-maps.md) for React and RSC builds. |
| 0.27 | [Multi-file print studio](examples/tidepress/) with a real React host and a production Next.js build. |
| 0.28 | Browser accessibility checks, responsive layouts, reproducible artifact measurements, cache disposal and history replay. |
| 0.29 | [Compatibility checks](docs/compatibility.md), an upgrade example and 1.x support boundaries. |

The sections below document earlier milestones. Standalone demonstrations from those milestones may embed earlier runtimes. Use the current playground, Tidepress or the CLI for the stable compiler.

## Typed failures and recovery in 0.24

Open [Next arrival](demo/Arrivals.html). Try a **Brief outage** for a successful retry, **Train delayed** for a fallback, then **Line closed** to see the last update stay in place. Cancel during an **Extended outage** to clear the retry timer.

A client source can declare a failure type with `throws`. Each read handles all cases in a `recover` block. Retry policies belong to individual cases and the compiler checks the final fallback. See [Arrivals.frame](examples/Arrivals.frame), the [recovery guide](docs/recovery.md) and the [1.0 release checklist](docs/roadmap.md).

```sh
node bin/frame.mjs docs recovery
node bin/frame.mjs test tests/Arrivals.test.frame
node tools/release-check.mjs
```

## Parallel reads in 0.23

Open [Ferry departures](demo/Departures.html) and switch between **Parallel** and **In order**. Each mode runs a compiled Frame program against the same three simulated sources. Choose **Fail pier lookup** to see the other pending requests stop. The last complete sailing stays on screen.

Inside a `latest action`, wrap independent source reads in a `parallel` block. Each result gets its own type and becomes available after the block. Reads outside it keep their original order. See [Departures.frame](examples/Departures.frame) and the [parallel reads guide](docs/parallel.md).

```sh
node bin/frame.mjs docs parallel
node bin/frame.mjs effects examples/Departures.frame --strict
node bin/frame.mjs test tests/Departures.test.frame
```

## Cancellable reads in 0.22

Open [Last request wins](demo/Lookup.html) and choose **Run race**. A slower request for Dune returns after Emma. Switch on host cancellation and try again. The same result stays visible in both cases.

A `latest action` owns a sequence of source reads and can publish one final edit. A new invocation cancels the previous one on that instance. Bind a button to `lookup.cancel` to stop the chain explicitly. See [Lookup.frame](examples/Lookup.frame) and the [cancellation guide](docs/cancellation.md) for the host contract and write restrictions.

```sh
node bin/frame.mjs docs cancellation
node bin/frame.mjs effects examples/Lookup.frame --strict
node bin/frame.mjs test tests/Lookup.test.frame
```

## Callback effects in 0.21

Open [Dice pool](demo/Pool.html) to compare two calls to the same helper. The preview computes the maximum without drawing any numbers. Rolling passes a random callback and makes one draw per die. Step back to check that replay leaves the read count alone.

[Pool.frame](examples/Pool.frame) uses ordinary function types. Frame tracks the callback parameters a helper uses and adds their effects at each call. The [callback guide](docs/callbacks.md) explains the guarantees and current limits.

```sh
node bin/frame.mjs docs callbacks
node bin/frame.mjs effects examples/Pool.frame --strict
node bin/frame.mjs test tests/Pool.test.frame
```

## Time and randomness in 0.20

Open [Roll & rewind](demo/Dice.html) in a browser. Roll twice and step backward to see the saved values and live host read counts. The example is self-contained.

Use `let stamp = perform clock.now()` or `let face = perform random.int(1, 6)` directly in an action. Frame infers the effects and allows only captured data in edits and views. The [host operation guide](docs/capabilities.md) covers permissions, repeatable tests and limits.

```sh
node bin/frame.mjs effects examples/Dice.frame --strict
node bin/frame.mjs test tests/Dice.test.frame
```

## JavaScript effects in 0.19

**Migration from 0.18** — a JavaScript type signature no longer implies purity. Keep an unknown call in a `single action` with explicit `Foreign`, request `pure` for a small checked local expression or visibly accept responsibility with `assume pure`. The last choice trusts module initialization as well as the function.

[Clock.frame](examples/interop/Clock.frame) reads the clock only on a button press, then formats the captured value with a checked adapter. See the [effect guide](docs/effects.md) for the exact constraints and the CI policy.

```sh
node bin/frame.mjs effects examples/interop/Clock.frame --strict
node bin/frame.mjs docs effects
```

## Infer a JavaScript import and try the editor

Frame gets a function signature from the TypeScript declarations that ship with a JavaScript module. The CLI includes the compiler it needs. Try [Inferred.frame](examples/interop/Inferred.frame) from the extracted SDK directory with Node 20 or newer.

```frame
import { titleCase as title assume pure } from "./text.mjs"

export fn greeting(name: String) -> String =
    "Hello, {title(name.trim())}!"
```

```sh
node bin/frame.mjs check examples/interop/Inferred.frame
node bin/frame.mjs context examples/interop/Inferred.frame
node bin/frame.mjs build examples/interop/Inferred.frame --target js -o inferred
node --input-type=module -e "import {greeting} from './inferred/index.mjs'; console.log(greeting('ada lovelace'))"
```

The result is **Hello, Ada Lovelace!**. The [import guide](docs/imports.md) explains packages, aliases and supported types. When moving this output, keep the imported file reachable at the generated path.

The [language server](docs/editor.md) runs over standard input and output with `frame lsp`. Open the same example in an LSP client to see the inferred signature, jump to text.d.mts and try calling title with a boolean. The public playground and standalone HTML builds do not load packages.

## Declare an untyped JavaScript function

If a module has no declaration file, supply its signature in Frame.

```frame
js fn titleCase(text: String) -> String assume pure from "./text.mjs"

export fn greeting(name: String) -> String =
    "Hello, {titleCase(name.trim())}!"
```

Run the [round-trip example](examples/interop/Labels.frame) from the SDK root.

```sh
node bin/frame.mjs build examples/interop/Labels.frame --target js -o labels
node --input-type=module -e "import { greeting } from './labels/index.mjs'; console.log(greeting('  aLEX smith  '))"
```

The result is **Hello, Alex Smith!**. With TypeScript installed, run `tsc --strict --noEmit --module nodenext --target es2022 labels/imports.mts` to verify the signature against [the dependency declaration](examples/interop/text.d.mts). Read [the import guide](docs/imports.md) before integrating an npm package.

## Call Frame functions from JavaScript or TypeScript

The JS target builds an ES module and matching TypeScript declarations. Libraries without external imports are self-contained. No React dependency or placeholder component is required. Try the [pricing library](examples/functions/Pricing.frame) and its [TypeScript consumer](examples/functions/consumer.mts).

```sh
node bin/frame.mjs check examples/functions/Pricing.frame
node bin/frame.mjs build examples/functions/Pricing.frame --target js -o examples/functions/lib
node --input-type=module -e "import {subtotal} from './examples/functions/lib/index.mjs'; console.log(subtotal([{price: 375, quantity: 2}]))"
```

The last command prints 750. See [the JavaScript library guide](docs/functions.md) for type checking, data limits and export rules.

## Start a project or explore an existing one

With Node 20 or newer, run these commands from the extracted frame directory.

```sh
node bin/frame.mjs docs --primer
node bin/frame.mjs context examples/library/Search.frame --focus PresetCard
node bin/frame.mjs inspect Archive examples/Server.frame --json
node bin/frame.mjs init my-app
cd my-app
node ../bin/frame.mjs context
node ../bin/frame.mjs test
```

The starter includes App.frame, a passing test suite and editable AGENTS.md. On macOS and Linux, add the SDK's bin directory to PATH to use the short frame command in that file. On Windows, invoke node with the path to bin/frame.mjs. Init requires a new directory and never updates an existing project. For an existing project, merge any useful parts of [the template](docs/starter-agents.md) by hand and replace App.frame with your entry.

**Context** checks one entry and follows its imports. Use --focus to include a component and its immediate parents and children. **Inspect** limits the detailed output to one component. Both accept --json (schema frame.context/1). Locations and identifiers such as PresetCard.frame#PresetCard are relative to the entry directory. Use a qualified identifier when names collide. The import list covers the whole entry even when focused. Relationships come from resolved calls, including calls through helpers. They describe possible uses across branches. Dynamic runtime values, unrelated entries and test coverage are outside this report. Review /// comments and project identifiers before sharing output.

**Docs** reads examples bundled with this SDK. Try state, components, styling, resources, actions, imports, effects, capabilities, server or testing. The regression suite checks these files against the compiler. The testing example imports the SDK's example Counter. The starter suite already points at App.frame.

## Trace a change before editing

From the SDK root, ask which components use a shared card and save the current context.

```sh
node bin/frame.mjs impact PresetCard examples/library/Search.frame
node bin/frame.mjs context examples/library/Search.frame --json > baseline.json
```

Try editing the caption in examples/library/PresetCard.frame. Compare with the saved context and run the candidate suite.

```sh
node bin/frame.mjs context examples/library/Search.frame --since baseline.json
node bin/frame.mjs test tests/Library.test.frame
```

Impact shows one shortest path to each direct or indirect parent within the selected entry. It scans tests/ under the working directory for .test.frame suites importing that entry. These are candidates. Coverage, other entries, JavaScript suites and external consumers are outside this analysis. Check warnings for unresolvable suites. Use --json for frame.impact/1.

Context compares exact source text, including comments and whitespace, after a full compile. The frame.delta/1 JSON report includes changed or added files, all component summaries in those files, any other changed summaries, removed IDs and files, and unchanged files that import affected modules directly or indirectly. This reduces the amount an agent needs to read. Save a new full snapshot to advance the baseline. A focused report, delta, different entry path or different SDK version cannot serve as the baseline. Keep snapshots private since they contain project names and guidance.

### Using a React control

Try `node bin/frame.mjs impact PaletteTabs examples/Studio.frame`. The result connects the typed React control to Studio. See [Host.tsx](examples/react/Host.tsx) for the TypeScript implementation using generated PaletteTabsProps. Impact stops at the Frame boundary. The host supplies the React implementation through the components registry.

## Explore a component and its tests

Open the [Styles catalog](https://frame-lang-playground.andrewjohnson598.chatgpt.site/#Styles/catalog) or choose **Styles → Tests → Catalog** in `demo/Playground.html`. Step through the recording of Remix. Switch between light and dark. The same entry describes the Artwork inputs, named parts, tokens, conditions and intended uses. **Copy JSON** and **Save JSON** export that context, including test examples and outcomes, for a coding agent or another tool.

[Run the two rename tests](https://frame-lang-playground.andrewjohnson598.chatgpt.site/#Rename/tests) to see optimistic updates and out-of-order replies. Try changing the title inside an expectation. **Run tests** shows the expected and actual title. **Go to failure** selects the source line. Restore the test draft to return to the original. Six examples include test files, and each compiled playground entry offers a catalog.

```sh
node bin/frame.mjs check tests/Rename.test.frame
node bin/frame.mjs test tests/Rename.test.frame
node bin/frame.mjs catalog tests/Styles.test.frame > Styles.catalog.json
node bin/frame.mjs test --changed --explain
```

Read [Test a component](docs/testing.md) and [Use the component catalog](docs/catalog.md). The [visual identity sheet](brand/Frame-specimen.html) explains the mark, lettering and palette. The SVG artwork lives alongside it.

## Try two overlapping renames

Open [Rename in the private playground](https://frame-lang-playground.andrewjohnson598.chatgpt.site/#Rename) or open `demo/Playground.html` and choose **Rename**. In **Writes**, press **Run race**. The title changes to Harbor lights and then Moonlit bay. The second request succeeds. When the first request fails, Moonlit bay stays on screen.

1. Press **View history** and choose **save #1 · Optimistic**. The heading shows Harbor lights while the recorded catalog still says Tidal glass. **Latest** restores the final result without resending anything.
2. Turn on **Hold writes** and try two renames of your own. Reject the second to bring back the first proposal. Reject both to return to the confirmed title.
3. Turn off **Hold writes**. Try a one-character title or select **Read-only**. The heading rolls back and your draft stays editable.

[Rename.frame](examples/Rename.frame) declares the typed write and the reads it invalidates. The playground uses a local catalog. The [server actions guide](docs/actions.md) explains how to supply a host, enforce a permission check, handle errors and run the [Next.js example](examples/actions) with a session cookie.

```sh
node bin/frame.mjs check examples/Rename.frame
node bin/frame.mjs build examples/Rename.frame --target rsc -o generated
```

## Try the server-rendered Trail archive

Open the [Trail archive](https://frame-lang-playground.andrewjohnson598.chatgpt.site/Server.html) or `demo/Server.html`. Both preset titles are in the initial HTML. When **Hydration** says **Complete**, the browser has attached the controls. The counter should still show zero reads.

1. Hide trail counts. Search for `ember`. The two results change and browser reads rise to one.
2. Return to `ocean` within 30 seconds of opening the page. Frame reuses the initial response. Press **Refresh** to force the second read.
3. Expand **View transferred data** to see the inputs and typed resource snapshot. Open [the editable source](https://frame-lang-playground.andrewjohnson598.chatgpt.site/#Server) and select `archive.featured` in the Server inspector. Try calling `edition(query)` inside `Finder`. The compiler points to the server dependency.

The [source](examples/Server.frame) has a server page and an interactive client component. The editor simulates both with local providers. The standalone demo is prerendered at build time. For a real React Server Components host, build the pair from the extracted `frame` folder or run [the included Next.js example](docs/server.md#run-the-nextjs-example).

```sh
node bin/frame.mjs check examples/Server.frame
node bin/frame.mjs build examples/Server.frame --target rsc -o generated
```

Read [Server rendering and hydration](docs/server.md) for the syntax, provider contract, streaming test and data that reaches the browser.

## Compose React controls in Studio

Open [Studio in the private playground](https://frame-lang-playground.andrewjohnson598.chatgpt.site/#Studio) or open `demo/Playground.html` and select **Studio**. The [Frame source](examples/Studio.frame) fits a React palette control, drawing and slider into a reusable layout.

1. Pick **Ember**, press **Remix** and change **Density**. In the **React** inspector, switch to **Select**. The control still shows Ember and the drawing keeps its seed.
2. Pick **Iris**, open **History** and go back one step. Both the control and the drawing return to Ember. Try **Latest** to restore Iris.
3. Expand **TypeScript props** to see the contract or save it as `Studio.d.mts`. Open `demo/ReactHost.html` for the reverse direction. A React page passes a caption input into the Frame footer. Edit the caption and switch the control to see how the two sets of state interact.

```sh
node bin/frame.mjs dev examples/Studio.frame
node bin/frame.mjs build examples/Studio.frame --target react-client -o Studio.mjs
node bin/frame.mjs build examples/Studio.frame --target types -o Studio.d.mts
```

[The Kit](docs/kit.md) is a folder of ready components written in Frame, from a page and a card to a callout and a badge. The [composition guide](docs/composition.md) explains required `children: View`, optional named slots, typed `Action<T>` callbacks and host registration. The [TypeScript guide](docs/typescript.md) walks through taking an existing React control into Frame. The [example page](examples/react/Host.tsx) imports the generated client module.

## Explore the three-file Library

Open [Library in the private playground](https://frame-lang-playground.andrewjohnson598.chatgpt.site/#Library) or select **Library** in the self-contained `demo/Playground.html`. Library combines typed chains and shared reads with modules. The entry point is `examples/library/Search.frame`. [Catalog](examples/library/Catalog.frame) declares the shared data, and [PresetCard](examples/library/PresetCard.frame) renders each result.

1. Enable **Hold replies** under Requests and search for `ember`. Wait for the request to say **Held**.
2. Select **PresetCard.frame**. In the quoted caption, replace the word `trails` with `paths`. Release the held reply. Both cards use the new wording and the original request number stays in the log.
3. Return to **Search.frame**. Use F12 or Ctrl / ⌘ + click on `PresetCard` to find its declaration. A broken import points to the relevant file. Download saves all three sources in a ZIP.

Try [Chains](https://frame-lang-playground.andrewjohnson598.chatgpt.site/#Chains) next. Two components read the catalog. Look for one request and one shared read. Switch **Show summary** off, then on. Search for `ocean` and switch back to `ember` within 30 seconds. Watch the cached count rise. Use Refresh to update both views.

```sh
node bin/frame.mjs dev examples/library/Search.frame
node bin/frame.mjs check examples/library/Search.frame --fingerprint
node bin/frame.mjs build examples/library/Search.frame --target react-client -o Library.mjs
```

The client build begins with `'use client'`. A Server Component can import and render it with serializable inputs. In this client-only build the catalog request starts after mount. Read [client builds](docs/implementation.md#react-client-entries) for the details. [Modules](docs/modules.md) covers imports, privacy, diagnostics and the project API.

## Style a running component

Open [Styles in the private playground](https://frame-lang-playground.andrewjohnson598.chatgpt.site/#Styles) or open `demo/Playground.html` and select **Styles**. The source lives in `examples/Styles.frame`. Open `demo/Styles.html` for the exported app by itself.

1. Press **Remix** and remember the seed. Choose **Pick**, then tap **Remix** again. The inspector selects the button and the seed stays put.
2. Change **radius** from 9 to 24. Choose its name to select the edited value in the source. **Undo style** reverses the edit.
3. Select **Column · card**. Change **Shared** next to `space.card` to update the theme. Switch **Compact** on. Padding now comes from the other arm of `match`. Use the dropdown to change that arm alone.
4. Try **Dark** and choose **CSS** to see the generated sheet. Narrow the preview to see the three labels stack. Rewind one step with **History**. The state changes and your current styles stay in place.

Frame checks that a style belongs to the right control. It compiles fixed values and finite choices to CSS, then uses custom properties for values like the current ink. The [language guide](docs/language.md#styles-and-themes) describes the supported properties and limits.

```sh
node bin/frame.mjs dev examples/Styles.frame
node bin/frame.mjs build examples/Styles.frame --target css -o Styles.css
node bin/frame.mjs build examples/Styles.frame --target react -o Styles.mjs
```

## Run tests affected by a change

From the extracted `frame` directory, run `node bin/frame.mjs test --changed --explain` twice. The first run records passing test files. The second reuses them if their contents and inputs match. Change `examples/library/PresetCard.frame` and run again. The runner follows relative imports from the declared Search entry. A comment still changes the file hash even when `check --fingerprint` reports the same checked program. Touching a file alone has no effect.

`node bin/frame.mjs test` forces a fresh run and updates the cache. The runner discovers both `.test.frame` and `.test.mjs` files under `tests/`. Use `npm run test:node` for just the Node checks without caching. See [test inputs](docs/implementation.md#test-inputs) before adding new suites.

## Use an existing Query client

The React build exports `querySource` for apps that already use TanStack Query. Pass a client, a reader, a cache scope and a freshness window. Identical in-flight reads can share work. Invalidating a key affects the next read. Use Refresh for an already visible result. See [shared reads in a React host](docs/implementation.md#shared-reads-in-a-react-host) for a complete example. The private playground uses its own offline catalog.

## Try asynchronous search

Open [Search in the private playground](https://frame-lang-playground.andrewjohnson598.chatgpt.site/#Search) or open `demo/Playground.html` and select **Search**. On a phone, select **Preview** to give the results and request log more room. The six presets live in the browser. You can test slow, failed and out-of-order replies offline.

1. Turn on **History**. In **Requests**, check **Hold replies**. Enter `ocean` in the search field. Wait for **Held**, then replace the text with `ember` and wait for the next **Held**.
2. Release the newer reply first, then the earlier one. Solar flare and Copper light stay on screen. The request log marks the late reply **Ignored**.
3. Turn off **Hold replies**, check **Fail next** and press **Refresh**. Choose **Try again** to recover.
4. Step back once. Loading is paused. Step back again to inspect the error. **Latest** restores the successful result without sending a request. **Resume** from a paused step starts a new read on a branch.

### Language changes in 0.5

A `source` declares a typed host operation. A component's `resource` tracks its arguments. Frame owns the timer, cancellation and result validation. The `match` must cover all three possible outcomes. This smaller version runs with the same local catalog as `examples/Search.frame`.

```frame
record Preset {
    id: Int, title: String, palette: String
    ink: Color, trails: Int
}

source api.search(query: String) -> List<Preset>

component Search() {
    state query = ""
    resource results = api.search(trim(query)).debounce(300ms).latest()

    view {
        TextField("Search", bind query)
        match results {
            Loading => Spinner("Searching…")
            Failed(message) => {
                ErrorText(message)
                Button("Try again", onPress: results.retry)
            }
            Ready(items) => {
                for item in items key item.id { Title(item.title) }
            }
        }
    }
}
```

Try deleting the `Loading` line to see an inline error. Restore it and change a label. A label change preserves compatible state like `query` and starts a fresh request. Changing only a color or radius keeps the active request. For a standalone app open `demo/Search.html`. To use an HTTP service see [connecting sources](docs/implementation.md#connecting-sources).

## Try the task manager

Open [Tasks in the playground](https://frame-lang-playground.andrewjohnson598.chatgpt.site/#Tasks) or open `demo/Playground.html` and select **Tasks**. The complete application is in `examples/Tasks.frame`. Frame handles adding, filtering, sorting, renaming, completing and removing tasks. The React renderer only supplies the reusable controls.

1. Turn on **History**, choose **Sort A–Z**, and search for `keyboard`. The matching task is now the only visible row.
2. Rename it to `Review keyboard bindings`. Press Enter or leave the field to commit. Escape cancels a rename, and blank names revert.
3. Check **Done**. The debugger shows `tasks[3].done`. The number in brackets is the stable ID. Clear the search to see which row changed.
4. Rewind to the rename, then add a new task. Return to **Main** in the branch menu to see the original result.
5. While the list is sorted, change the heading in the source. Compatible task state survives a successful rebuild. Uncommitted editor text inside a row is temporary.

Your program source is saved in browser-local storage when available. Task data and undo history live in the current session. Reloading, restarting, or switching examples restores the task data from source. Open `demo/Tasks.html` for the standalone application without development tools.

### Language changes in 0.4

Pure functions can accept and return functions. The compiler infers callback parameters in `filter`, `map`, `reduce` and `sortBy`. Use `Binding<T>` to let a child edit a particular parent field. A keyed loop can forward edits through filtering and sorting. The checker rejects key changes and ambiguous writes through mapped rows. See [the language guide](docs/language.md) for examples and restrictions.

```frame
fn transform<T, U>(xs: List<T>, f: (T) -> U) -> List<U> =
    map(xs, f)

component Amounts() {
    state numbers = [4, 8, 15]
    let total = reduce(numbers, 0, (sum, n) => sum + n)
    let labels = transform(numbers, n => "Item {n}")
    view {
        Title("Total {total}")
        for label in labels key label { Text(label) }
    }
}
```

## Playground tools

Open `demo/Playground.html` for a complete offline editor. The [hosted playground](https://frame-lang-playground.andrewjohnson598.chatgpt.site) can run an earlier build. Use the bundled version for 1.3.0. They run locally in your browser. Open the Guide for the controls. On a phone choose **Both** for a split view.

### Autocomplete

Try the following edits in the Counter or Trails example. The suggestions button beside the file tabs also works on touch screens.

| Edit | What to look for |
| --- | --- |
| In Search, type `.de` after `api.search(trim(query))` | The debounce modifier with a duration. |
| Start a line with `Bu` inside Counter's view | A Button snippet with an action from the component. |
| In Trails, type `draft.` in an expression | The fields `ink` and `trails`, with their types. |
| In Counter, open suggestions after `onPress: ` | Available actions, including `increment` and `reset`. |
| Inside an argument list | The call signature and the active parameter. |

Press Ctrl+Space to request suggestions. Use Up and Down to move through the list. Tab accepts a suggestion. Enter accepts it when you have typed a prefix or explicitly requested the list. Escape dismisses it. A snippet may select a placeholder. Replace the selected text to finish the edit.

### Inline diagnostics

Change `count += step` to `count += stepp`. The editor underlines the bad token and offers to replace it with `step`. Select the error message to focus that range. F8 and Shift+F8 cycle through available issues. Ctrl or ⌘ plus period applies the displayed fix. Diagnostics still run with Live paused. A failed edit leaves the last good preview and its history intact.

### Time travel

1. Open **Gallery** and select **History** above Preview. Change Tidal's density, then reverse the list.
2. Use Previous state or drag the history slider back one step. Tidal returns to the first position with its changed density.
3. Press Rotate. This creates a new branch. Select **Main** in the branch menu to see the original outcome again.
4. Select a recorded event to jump to that state. The line link takes you to the action or field declaration. The change list compares the values before and after that step.

The timeline keeps up to 100 states across all branches in memory. History survives style edits. A change to behavior, an example switch, a reset or a page reload starts a new history. The debugger restores Frame state and recomputes the view. It never replays writes, reverses external storage or revives an in-flight operation. Finish or fail a pending write before stepping. Storage action indicators are transient. Resource results, errors and paused loading states are recorded. One slider drag or continuous text edit is one step, and a multi-field edit is one step.

## Try live editing

Select **Gallery** and leave **Live** on. Source edits stay in that browser. Run or Ctrl/⌘ + Enter applies changes immediately.

For a local preview, extract the archive and open a terminal in the `frame` directory. Node.js 20 or newer is enough. There is no install step.

```sh
node bin/frame.mjs dev examples/Gallery.frame
```

Open the URL printed in the terminal. By default it is [http://127.0.0.1:4141](http://127.0.0.1:4141). Edit the file in any editor and save. Use `--port 0` to select a free port or `--port 5050` to pick one yourself. Ctrl+C stops the server. The included `npm run dev` command launches the same gallery.

1. Set Tidal's density to 128 and select it. Reverse the list. Its value should follow it to the bottom.
2. Change `n * 3` to `n * 4` in `paths`. Tidal now draws 512 paths. The order, density and selection should remain in place.
3. Delete the 4. The last working build remains interactive. Rotate the list and restore the 4. The new order should survive.
4. Change the initial density from 48 to 42. Any card still at the previous default picks up 42. Tidal keeps 128. Reset state to use all the new defaults.

A style edit updates the mounted controls. A behavior change preserves compatible Frame state by component identity, field name and type. It rebuilds the React subtree, so transient DOM state such as selection or focus inside a control may reset. Moving a child to a new parent, removing a branch, changing a key, or changing the order of similar declarations can change identity. In-flight actions receive a cancellation signal when a working replacement takes over. A host may already have performed an external write.

## Build and test

Open `demo/Server.html`, `demo/Studio.html`, `demo/ReactHost.html`, `demo/Library.html`, `demo/Chains.html`, `demo/Styles.html`, `demo/Search.html`, `demo/Tasks.html`, `demo/Gallery.html`, `demo/Components.html` or `demo/Trails.html` to try a prebuilt offline app. Those files are standalone builds. For live code changes, use the development server or playground. The development server watches the entry file and its imported modules. The editor and history controls are in the playground.

```sh
node bin/frame.mjs check examples/Gallery.frame
node bin/frame.mjs build examples/Gallery.frame -o Gallery.html
node bin/frame.mjs test
```

### Export WebAssembly

```sh
node bin/frame.mjs build examples/Counter.frame --target wasm -o counter.wasm
node -e "WebAssembly.instantiate(require('node:fs').readFileSync('counter.wasm')).then(({instance}) => console.log(instance.exports.double(42)))"
node tools/rebuild-seed.mjs --check
```

The first two commands produce an import-free module and print 84. The third verifies the original Seed compiler's three-stage bootstrap and the derived numeric compiler. The UI language front end is still written in JavaScript. The standalone Wasm file contains only eligible functions. Choose HTML or React for the complete interface. In the hosted playground, **Computations** shows the linked functions and offers a Wasm download when available.

### Compile a native application

Install a C11 compiler with a `cc` command, or set `CC` to the executable name or path. The compiler invokes it directly. The following example produces an executable for the host.

```sh
node bin/frame.mjs build examples/Counter.frame --target native -o counter
./counter
```

At the prompt, enter `1 4` to set the step to four, `2` to increment, `3` to reset, or `q` to quit. For a compile-and-run workflow use `node bin/frame.mjs run examples/Counter.frame`. Once compiled, the native executable uses the C runtime and has no Node.js dependency.

### Embed a component in React

```sh
node bin/frame.mjs build examples/Counter.frame --target react -o Counter.mjs
```

Place the module in an app with React installed. It exports the entry component. Use it like any other component.

```jsx
import Counter from './Counter.mjs'

export function Dashboard() {
  return <Counter initial={12} />
}
```

For a component that writes to storage, import `configure` and supply the storage adapter once, outside render.

```js
import { configure } from './Trails.mjs'

export const Trails = configure({
  store: {
    async write(value, { signal }) {
      signal.throwIfAborted()
      localStorage.setItem('my-trails', JSON.stringify(value))
    }
  }
})
```

The React target includes the Frame interpreter and imports React from the host. The emitted module uses standard controls with `frame-` class names. The HTML target adds its own stylesheet.

### Let a React app customize a Frame view

```jsx
import Styles from './Styles.mjs'

export function Preview() {
  return <Styles
    className="gallery-panel"
    style={{ maxWidth: 640 }}
    frameMode="dark"
    partProps={{ remix: { className: 'rounded-full', style: { minHeight: 44 } } }}
  />
}
```

The wrapper accepts `className` and `style`. A control opts in with `part: remix`. The corresponding `partProps` entry applies to every instance with that part name, including nested components. It forwards only classes and style properties. Frame owns its event handlers. Pass `frameTheme` to choose a named theme and `frameMode` for `auto`, `light` or `dark`.

Keep Tailwind class names in host files its build scans. Pass the class and style output of StyleX through these props. Emotion and styled-components can apply their generated class to the outer component or target a `[data-frame-part="remix"]` selector. Your app supplies the CSS for its own classes. The SDK includes no adapters or dependencies for those libraries.

By default the component includes its own sheet. To load CSS once, import `./Styles.css` in a host with CSS support and render the component returned by `configure({ stylesheet: false })`. The generated module exports `cssText` as well. The `frameBase` and `frame` layers put defaults below authored rules. Declare your host layers in the desired order before loading the sheet, or use unlayered host rules for normal overrides.

## Examples

| File | What to try | Targets |
| --- | --- | --- |
| `Rename.frame` | Approve a second write, reject the first and rewind | RSC, IR |
| `Server.frame` | Follow an initial read through server rendering and hydration | RSC, IR |
| `Studio.frame` | Swap a React control, edit a slot and rewind a preset | HTML, React, types, IR |
| `library/Search.frame` | Edit a card caption while its search is pending | HTML, React, IR |
| `Chains.frame` | Compose transformations and share a catalog request | HTML, React, IR |
| `Styles.frame` | Pick a part, change tokens, toggle density, inspect responsive CSS | HTML, React, CSS, IR |
| `Search.frame` | Release search replies out of order, force failure, retry and rewind | HTML, React, IR |
| `Tasks.frame` | Filter and sort, edit a title, inspect the changed ID, then rewind | HTML, React, IR |
| `Gallery.frame` | Change a density, reorder, select and edit the source | HTML, React, IR, Wasm functions |
| `Models.frame` | Two instances of a reusable score model with independent actions | HTML, React, IR |
| `Counter.frame` | Change a step size, invoke actions and call a pure function | All |
| `Exposure.frame` | Swap two fields in one edit, inspect the conditional view | HTML, React, IR, C, native |
| `Trails.frame` | Change ink without recalculating geometry, save a captured preset | HTML, React, IR |
| `Components.frame` | Pass an Action from a parent to a child and reset keyed state | HTML, React, IR |
| `Scratch.frame` | Start with a small empty application | HTML, React, IR, C, native |

## Targets and files

| Command or option | Result |
| --- | --- |
| `lsp` | Serve editor requests over stdio. |
| `dev` | Watch the entry and its imports and stream typed updates to the browser. |
| `test [file.test.frame]` | Run one Frame suite or discover all Frame and Node tests. |
| `catalog file.frame` | Export client components, design tokens and usage guidance. |
| `catalog file.test.frame` | Also run the specified suite and include example results. |
| `test --changed --explain` | Run test files whose inputs changed and explain the selections. |
| `build --target js` | Emit index.mjs and index.d.mts for the entry’s exported functions. |
| `build --target css` | Write the layout and program styles as a CSS file. |
| `build --target wasm` | Export eligible Int functions. Reports W0101 if none qualify. |
| `check --fingerprint` | Print the SHA-256 digest of the checked program. |
| `check` | Parse and type-check. Reports line, column and an error code. |
| `build --target html` | Default. Produces an offline HTML application. |
| `build --target types` | Generate declarations for the matching React module. |
| `build --target rsc` | Emit a server page, client boundaries, both declaration files and a manifest into one directory. |
| `build --target react-client` | React module with a client boundary for RSC hosts. |
| `build --target react` | Standalone ES module with React as a peer. |
| `build --target native` | Compiles a terminal executable with a local C compiler. |
| `build --target c` | Emits portable C11 for inspection. |
| `build --target ir` | Inspect the full typed tree locally. Includes server code. |

Use `-o` to name an output, and `--force` to replace an existing output. Use `node bin/frame.mjs --help` for the command summary.

## How it works

- `src/editor.mjs` supplies completions, signature help and diagnostics. `src/history.mjs` records and restores debug sessions. The `playground/` folder includes the interface source and separate optional rebuild instructions.
- `src/project.mjs` links explicit imports and exports. `src/project-node.mjs` reads and tracks files for the CLI.
- `src/parser.mjs` scans source text and parses declarations, blocks and expressions. Interpolation diagnostics use offsets from the source file.
- `src/check.mjs` resolves names, checks types, validates views and effects, and produces the typed tree consumed by all targets.
- `src/machine.mjs` implements immutable snapshots, subscriptions, field-level dependency caching, and actions. It interprets the typed tree. It never evaluates Frame input as JavaScript.
- `src/style-check.mjs` checks styles and emits scoped rules. `src/design.mjs` selects rules and merges values. `src/inspect.mjs` connects live values to source edits.
- `src/actions.mjs` binds checked operations to authorized server handlers. `src/mutations.mjs` orders optimistic updates and rolls back failed writes field by field.
- `src/resources.mjs` manages the lifetime of each request and exports the HTTP adapter. `src/pool.mjs` coordinates shared reads. `src/catalog.mjs` supplies the offline example data.
- `src/interop.mjs` checks React registrations and carries slot content. `src/declarations.mjs` generates TypeScript types for React targets.
- `src/react.mjs` connects the interpreter to React. Each keyed component instance owns a separate state record. `src/trails.mjs` is the pure demo geometry library and canvas painter.
- `src/dev.mjs` watches the module graph and manages the browser event stream. `src/wasm.mjs` lowers an integer subset for the compiler in `src/seed-bytes.mjs`.
- `src/graph.mjs` separates server and client code. `src/server.mjs` resolves request-local reads and builds React Suspense boundaries. `src/island.mjs` mounts the interactive roots with checked data.
- `src/web.mjs` packs HTML and React outputs. `src/native.mjs` emits C, including event handlers and the terminal display loop.
- `tests/` covers syntax, type diagnostics, reactivity, save races, failure recovery, generated artifacts, CLI behavior and native execution. Native execution tests skip when no compiler is available.

Read [the language guide](docs/language.md) for the implemented grammar and boundaries. [The implementation notes](docs/implementation.md) cover the runtime API, what was verified, and extension points.

## Distribution

Frame is available under the [PolyForm Noncommercial License 1.0.0](LICENSE.md). Bundled third-party code keeps its own license.

The SDK includes TypeScript 5.9.3 for declaration inference. The compiler and standard declarations are under vendor/typescript alongside the [license](vendor/typescript/LICENSE.txt) and [third-party notices](vendor/typescript/ThirdPartyNoticeText.txt). The compiler loads only when inference is requested. Generated JavaScript does not include TypeScript.

`vendor/react.js` contains production builds of React, React DOM and Scheduler for the offline HTML target. Their license notices are included in `vendor/NOTICE.txt` and in HTML builds. `tools/vendor.mjs` is an optional rebuild tool. The compiler and examples have no install-time scripts.

Use trusted local source, especially with native compilation. The interpreter's work limits are for accidental mistakes and do not form a security boundary.
