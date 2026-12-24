![Frame](media/frame.svg)

# A programming language built around React

**[1.3.0 stable](frame/docs/compatibility.md)** · [Get started](#get-started) · [↓ Playground](https://github.com/andrewsjohnson/Frame/raw/refs/heads/main/frame/demo/Playground.html) · [↓ Handbook](https://github.com/andrewsjohnson/Frame/raw/refs/heads/main/frame/demo/Handbook.html) · [Add to React](frame/docs/react-start.md)

> Read the [1.3 release notes](frame/docs/roadmap.md). [Inspect an edit](frame/docs/profiling.md), [learn which lists can reuse work](frame/docs/collections.md) or [compare production React implementations](benchmarks/react/measurements/1.3.0-rc.3/README.md).

Frame turns typed components into React 19 modules with TypeScript declarations. Write a slider in one line. Give a save button a rollback policy. Let the compiler tell you when you’ve missed a way the server can say no.

```frame
component Counter(initial: Int = 0) {
    state count = initial
    state step = 1

    action increment() {
        edit { count += step }
    }

    view {
        Title("Count is {count}")
        Slider("Step", bind step, range: 1..10)
        Button("Add {step}", onPress: increment)
    }
}
```

`bind step` connects the labeled slider to numeric state. Move it to 3 and the button reads **Add 3**. Press it twice and the title reads **Count is 6**.

**Try it without installing anything.** [Download the playground](https://github.com/andrewsjohnson/Frame/raw/refs/heads/main/frame/demo/Playground.html), open the HTML file in a desktop browser and select **Counter**. The playground version also has a doubled readout and a reset button.

## Why a language?

A good React component library can give you a slider this concise. The case for a language gets stronger when two things happen at once.

Suppose you save **Blue hour** and keep typing **After the rain**. The server rejects the first save. Which changes should the editor undo?

![The heading reverts to High tide after a rejected save. The draft still says After the rain, and the next save succeeds.](media/save.gif)

In Frame, you choose what rolls back by choosing what goes inside `optimistic`. Here the action changes the heading and leaves the draft alone. The handbook runs the compiled editor with two buttons standing in for the server.

```frame
single action save() {
    let proposed = draft.trim()
    optimistic {
        title = proposed
    }
    let accepted = try await titles.save(proposed) recover {
        Conflict => fail "The title changed elsewhere. Your draft is still here."
        ReadOnly => fail "The document is read only."
    }
    edit {
        title = accepted
    }
}
```

Add `Archived` to the server’s refusal type and the compiler points to this action with **`E0604 Missing case Archived`**. You can also test the timing directly. Frame’s test runner lets you hold a request open, type into the editor and reject that exact request.

[Read the component](frame/docs/Save.frame) · [See both tests](frame/docs/Save.test.frame) · [Download the interactive handbook](https://github.com/andrewsjohnson/Frame/raw/refs/heads/main/frame/demo/Handbook.html)

### What changes for a TypeScript developer?

| When you want to… | In Frame |
| --- | --- |
| Compose a layout | Pass a label as the first argument or put children in braces. [Named slots](frame/docs/arguments.md) give a card separate areas for a header, body and tools. |
| Handle overlapping searches | A [latest read](frame/docs/cancellation.md) cancels superseded work and ignores stale results. |
| Call a JavaScript helper during render | The compiler treats unknown code as effectful by default. It can check a small local helper, and [strict audits](frame/docs/effects.md) flag unverified purity claims. |
| Debug an interaction | Step back through state changes in the [playground](https://github.com/andrewsjohnson/Frame/raw/refs/heads/main/frame/demo/Playground.html) without repeating external calls. |

[Compare the same slider in Frame](frame/docs/Step.frame) and [React with TypeScript](frame/docs/Step.tsx), or read [the design rationale](frame/docs/why.md).

## New in Frame 1.3

Change one issue’s priority in the [filtered inbox](benchmarks/react/Inbox.frame). With 1,000 open issues, Frame checks one filter predicate and one sort key. It still scans the input to recognize unchanged records. Narrow the search and all 1,000 predicates run again. Clear it with unchanged data and order, and Frame can restore the complete list with no predicate or sort-key calls. The [profiler](frame/docs/profiling.md) connects those counts and observed DOM mutations to the original source.

For [fixed, keyed lists](benchmarks/react/Issues.frame), Frame can also update an individual control and a count without rebuilding the list. The [paired Chromium measurements](benchmarks/react/measurements/1.3.0-rc.3/README.md) compare this path with memoized rows, React Compiler and a hand-written per-row store. On first render, the compiler can skip refs for captions that no edit can change. The renderer also avoids a second pass over the same initial props.

The [Relay workflow](Relay/README.md#compare-1000-issues) tests the complete search interaction. On an unchanged 1,000-issue board, clearing a search that left 11 matches revealed 989 rows without creating any new elements. Relay keeps the full list in memory for this shortcut. Supported browsers defer work on offscreen rows, including rows with wrapping titles on narrow screens. See [the narrow-screen measurements](verification/README.md#relay-search-on-narrow-screens). The [offline demo](Relay/README.md#search-without-recreating-rows) uses the same board as the benchmark. The [follow-up measurements](benchmarks/react/measurements/1.3.0-rc.3/follow-up/README.md) separate identical-page timing noise from the original RC2 app, reverse the browser order and check hydration at three sizes.

Try [Direct React builds](frame/docs/direct.md) for a small, self-contained component. The experimental `--direct` flag emits JavaScript handlers for eligible local updates and explains when a component falls back. React 19 still handles mounting, hydration and events.

The [six-round counter test](benchmarks/react/measurements/1.3.0-rc.3/README.md#direct-counter) compares clicks, slider edits and standalone bundle sizes for Direct, regular Frame and memoized React. These synthetic timings exclude paint. Results vary with workload and hardware.

## What changed in 1.2

Try the [checkout form](frame/demo/Playground.html#Checkout). Enter a team name, move **Seats** to 3 and request a quote. Change the seat count again. The displayed total updates while your previous quote stays put.

Frame can update fixed inputs, validation labels and button availability in place. Eligible single server writes now use the same local rendering path, with typed failures, cancellation and rollback. The compiler omits unused runtime features from small components.

In a [five-trial Chromium comparison](benchmarks/react/measurements/1.2.0/README.md), checkout typing took 65% less time than in Frame 1.1 and 43% less than in hand-written React. React showed a pending save sooner, and memoized React rows were faster on both lists. The report includes all twelve interactions, standalone bundle sizes and raw samples. The tests measure synthetic input through a DOM update and exclude paint and network time.

## What changed in 1.1

Frame can keep local updates when you extract a stateless child, show conditional content or bind a text field. Larger screens can reuse unaffected sections and unchanged rows in keyed lists. Open **Updates** in the [playground](frame/demo/Playground.html#Counter), hover over a field in VS Code, or run `node frame/bin/frame.mjs inspect Counter frame/examples/Counter.frame` to see why a field updates specific parts of the screen.

The [editor](frame/docs/editor.md) now checks eligible declarations incrementally and offers local navigation, guarded rename and quick fixes. The [benchmarks](benchmarks/react/README.md) include checkout validation, keyed lists and rejected saves.

## Get started

Use **Node.js 20+** for the CLI. The repository includes the compiler and the standalone React runtime.

```sh
git clone https://github.com/andrewsjohnson/Frame.git
cd Frame
node frame/bin/frame.mjs init hello-frame
cd hello-frame
node ../frame/bin/frame.mjs test
node ../frame/bin/frame.mjs dev App.frame --port 4141
```

Expect two passing tests and seven assertions. Open the address printed by the dev server and edit `App.frame`. The starter includes [project guidance for coding agents](frame/docs/starter-agents.md).

### Develop with Vite and TypeScript

The [Vite plugin](frame/docs/vite.md) imports `.frame` components directly from TSX. It discovers imported components, generates prop types and preserves compatible state across edits. Production builds share the runtime across components. From this checkout, use Node 22.12+ and npm.

```sh
node frame/bin/frame.mjs init my-app --vite
cd my-app
npm install
npm run check
npm run dev
```

Click **Add 1**, change the title in `App.frame` and save. Open **Frame** in the bottom corner to step back through the interaction. The [VS Code extension](editors/vscode/README.md) can jump from a TSX prop to its Frame declaration, show documentation and rename supported inputs across files.

### Bring one component into an existing app

From `hello-frame`, build the starter as a React module and a matching declaration file.

```sh
node ../frame/bin/frame.mjs build App.frame --target react --source-map -o Counter.mjs
node ../frame/bin/frame.mjs build App.frame --target types -o Counter.d.mts
```

Copy both files into your app’s `src/frame/` directory. In `src/Dashboard.tsx`, use the generated component like any other React component.

```tsx
import Counter from './frame/Counter.mjs'

export default function Dashboard() {
  return <Counter initial={12} />
}
```

[First app walkthrough](frame/docs/start.md) · [React integration](frame/docs/react-start.md) · [TypeScript interop](frame/docs/typescript.md) · [Server rendering](frame/docs/server.md)

## Built with Frame

Open either app from your clone or download the standalone HTML file. Both include sample data and run locally.

| [Relay](Relay/README.md) · Issue tracker | [Tidepress](frame/examples/tidepress/README.md) · Print studio |
| --- | --- |
| [![Relay issue list with filters, owners and priorities](media/relay.png)](media/relay.png) | [![Tidepress wave print with palette and density controls](media/tidepress.png)](media/tidepress.png) |
| [Download Relay](https://github.com/andrewsjohnson/Frame/raw/refs/heads/main/Relay/Relay.html) · Press **J** or **K** to move, **Enter** to edit and **X** to select issues for a bulk change. | [Download Tidepress](https://github.com/andrewsjohnson/Frame/raw/refs/heads/main/frame/demo/Tidepress.html) · Start a 4000 × 2160 PNG export, then change the palette. The export keeps the colors you chose at click time. |

<details>
<summary>Try a two-tab conflict in Relay</summary>

From the repository root, serve Relay locally so both tabs share browser storage.

```sh
python3 -m http.server 8180 --bind 127.0.0.1 --directory Relay
```

Open [Relay](http://127.0.0.1:8180/Relay.html) twice. Start a new issue in each tab before saving either. Save the first, then choose **Review changes** and **Keep my draft** in the second. The second draft gets the next available issue number. For an existing issue, the same choice preserves your draft for review and an explicit save.

</details>

## Explore the project

- **Learn the language** with the [language guide](frame/docs/language.md), [editor setup](frame/docs/editor.md) and [testing guide](frame/docs/testing.md).
- **Explore the implementation** in the [SDK](frame/README.md) and [compiler notes](frame/docs/implementation.md). To work on the compiler, use Node 22 or 24 and run `npm test` inside `frame/`. Relay has its own lockfile. Run `npm ci` and `npm test` inside `Relay/`.
- **Measure React updates** with the [browser benchmarks](benchmarks/react/README.md). Compare generated code and handwritten TSX on the same interactions, including a quote calculator with multiple dependent values.
- **Upgrade to 1.3.0** using the [1.x compatibility contract](frame/docs/compatibility.md). Rebuild earlier 1.x projects to use the new renderer. Keep the compiler, generated modules, declarations and runtimes together.
- **Review release coverage** in the [verification record](frame/docs/roadmap.md). [Manual device checks](frame/docs/device.md) remain for Safari on Apple hardware, VoiceOver, high zoom and native input. Tidepress can pause during PNG encoding if the browser blocks workers.

## License

Frame is source-available under the [PolyForm Noncommercial License 1.0.0](LICENSE.md). You may use, change and share it for noncommercial purposes. That includes personal projects, study and hobby work, and use by schools, charities, public research organizations and government bodies.

Commercial use needs a separate license from the copyright holder. This covers apps built with Frame, because its runtime ships inside them. This summary does not replace the license text.

Bundled third-party code keeps its own license. See the notices for [React](frame/vendor/NOTICE.txt), [TypeScript](frame/vendor/typescript/LICENSE.txt), and the fonts used by [Relay](Relay/assets/dm-sans-LICENSE.txt) and [Tidepress](frame/examples/tidepress/app/fonts).

## Refresh the portable demos

Use Node 22 or 24 from the repository root. Rebuild with the committed lockfiles,
then commit any changed HTML alongside the source changes.

```sh
(cd frame/playground && npm ci && npm run build && node pack.mjs --studio)
(cd frame/docs && npm ci && npm audit --audit-level=high && npm run build)
(cd Relay && npm ci && npm run build)
(cd frame/examples/tidepress && npm ci && npm run offline)
```

CI rebuilds and compares the five checked-in outputs byte-for-byte:
`frame/demo/Playground.html`, `frame/demo/Tidepress-Playground.html`,
`frame/demo/Handbook.html`, `Relay/Relay.html` and
`frame/demo/Tidepress.html`. It also runs the handbook/playground, Relay and
Tidepress browser checks. To check repeatability locally, run the same commands
again and verify that the regenerated files have identical SHA-256 digests.
The optional 1,000-issue Relay demo is generated for browser testing, not tracked.
