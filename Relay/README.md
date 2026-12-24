# Relay

Relay is a keyboard-driven, local issue tracker for a sample Frame team. Open **Relay.html** in a browser. All code, icons and font data travel with the file. The 18 starting issues, projects and people are fictional. Changes affect only the current browser profile.

## Try a complete workflow

1. Press **/** and type `FR-118`. Press **Escape**, then **J** and **Enter** to open the first issue. The address ends in `#FR-118`. Open this address again to return to the same issue.
2. Set the title to **X** and save. The request fails validation. The list rolls back and the draft stays editable. Correct the title, change the assignee and press **Ctrl+Enter** or **⌘+Enter**. Reload to check persistence.
3. Click **New issue** or press **C**. Pick a project, status and priority. Add a description and save. The issue appears under **All issues**.
4. Focus a row with **J** or **K**, press **X**, then select another row. Use the bulk toolbar to set the status, priority or assignee for the entire selection. Press **?** for shortcuts.
5. For a conflict, serve the file over HTTP and open `#new` in two tabs at the same origin. Enter different drafts and save one. In the other tab, review the update and keep the draft. Relay allocates a new ID before the next save. When updating an existing issue, keeping a draft retains the entire draft, so check the changed fields before saving again.

## Build outside the SDK

Use Node 20 or newer and run these commands from this directory. The default SDK path is the sibling folder `../frame`. To test another extraction set `FRAME_SDK` to its `frame` directory. The build uses only the documented CLI, generated React module and TypeScript declarations. No direct imports from the compiler or runtime source are needed.

```sh
npm ci
npm test
npm run test:browser
npm run test:reflow
```

`npm test` runs the strict effects audit, checks formatting, generates the React module and matching declarations, runs the Frame cases, type-checks the host in strict mode, bundles the offline app and runs the storage tests. `npm run build` does the same without the storage tests. The supplied page is ready to use without a development environment.

The browser tests use installed Chrome by default. Set `RELAY_CHROME` to a Chromium executable or install the matching Playwright engines locally and set `RELAY_ENGINE` to `firefox` or `webkit`. The tests open a clean, disposable profile and serve only the application page on loopback. To try the app across tabs manually, serve a folder containing only Relay.html on localhost. File URL storage and cross-tab visibility vary by browser.

```sh
node browser.mjs
node verify-tabs.mjs
```

The first test covers the offline page and a temporary HTTP host, including pointer and keyboard interaction, a refused title, persistence, bulk changes, narrow layouts and automated accessibility scans. The second tests competing creates, deep links and recovery from a simulated storage quota refusal.

Run `npm run test:reflow` to check keyboard focus and horizontal overflow at 640 × 400 and 320 × 200 CSS pixels. These dimensions simulate the available space at 200% and 400% zoom on a 1280 × 800 desktop. The smaller viewport includes an automated accessibility scan of the open editor. Chromium also exercises forward and reverse Tab navigation. Device zoom, text scaling and screen-reader behavior still need manual review.

## Search without recreating rows

For a quick trial, run `npm run demo` and open `Relay-Demo.html`. This optional build starts with the exact 1,000 issues used in the benchmark. Search for **FR-11** to leave 11 matches, try **fr-10** for 109, then clear the field. Edits stay in memory for this tab and reset on reload. The board starts at its issue limit. Use the regular `Relay.html` for persistent edits and new issues. Run `npm run test:demo` to check filtering, row identity and storage isolation.

The board holds at most 1,000 issues. After a complete result has rendered, Relay retains that one ordered list and sets the native `hidden` attribute on nonmatches before paint. It keeps no history of queries. Hidden rows consume DOM memory. They leave layout, keyboard traversal and the accessibility tree. An edit, rollback, remote refresh or change of order invalidates the retained list when the source array or order changes. A filtered first render builds only the matching rows.

Above 820 CSS pixels, titles stay on one line. Browsers that support `content-visibility: auto` can skip offscreen row contents while preserving the 55-pixel row height and scroll range. On narrower screens titles wrap. The first 20 rows use natural layout. For subsequent rows the browser can defer offscreen contents and remember the last measured height. The initial estimate is 65 pixels, or 84 pixels up to 630 CSS pixels wide. Visible titles have no height cap. See the [mobile simulation](../verification/README.md#relay-search-on-narrow-screens).

Run `npm run test:search` after building. A 500-issue fixture checks sparse matches, no matches, repeated filtering and clearing, original DOM identities, keyboard navigation, selection, reordering and an edit that removes the focused match. Set `RELAY_ENGINE=firefox` or `RELAY_ENGINE=webkit` for the corresponding browser. Forward and reverse Tab assertions run in Chromium.

## Compare 1,000 issues

The [benchmark](benchmark.mjs) uses the actual Relay components, styles and storage provider. It compares the generated Frame controller with [a hand-written React controller](benchmark/ReactRelay.tsx) that implements the same interactions with hooks and memoized selectors. Both controllers use the same generated host types, memoized rows, search controls, editor header, properties panel, keyboard shortcuts, bulk commands and alerts. The React controller supplies its own title field and save button matching the Frame widgets.

Install the locked dependencies as above. For the comparison, set `RELAY_CHROME` to an installed Chromium executable or install a matching Playwright browser. Set `RELAY_ENGINE` to `firefox` or `webkit` for either of the other engines. Optionally set `FRAME_BASELINE` to the absolute path of a trusted earlier SDK’s `frame` directory to add a third controller called `Previous`. All SDKs compile the same current Relay sources.

```sh
npx playwright-core install chromium
npm run test:benchmark
npm run bench
```

Use `node benchmark.mjs --reverse-pages` for a second full run. It reverses browser page creation and the order used for workflow rotation, and writes a separate `results-relay-reversed-<engine>.json`. Compare the two reports with the [RC3 verifier](../benchmarks/react/measurements/1.3.0-rc.3/follow-up/README.md).

To isolate position effects, set only `FRAME_BASELINE` and run `node benchmark.mjs --control-pairs`. This requires two byte-identical documents. Five pairs of fresh trials run the same three measured cycles with the physical page assignments exchanged. Results include the page creation order and all ten sets of raw timings.

For a full comparison use the extracted RC2 SDK as `FRAME_BASELINE`. Set `RELAY_PREVIOUS_HOST` to the absolute path of `baseline/RC2-host.tsx` and `RELAY_PREVIOUS_CSS` to that of `baseline/RC2-relay.css`. The fourth version, `Release`, uses the original RC2 host and CSS. The benchmark records both checksums. The other three versions share the new host. Compare the `documentSha256` entries in the result. Matching fingerprints mean the browser received the same bytes, including the compiled controller, host and styles. Differences between these measurements show how much the timing varies even with identical code.

The smoke check runs the full interaction sequence once per controller. The timing command writes `results-relay-<engine>.json`. Five trials each start with fresh, isolated pages and 1,000 identical fictional issues. Playwright supplies the app locally and seeds a disposable browser profile. Each version warms up once, then runs three measured cycles. The order rotates each cycle and reverses on alternate trials. Report the median of each trial’s three samples, then the median of those five trial values.

| Step | Interaction |
| --- | --- |
| Search, Restore | Search by issue number, then clear the query to restore all 1,000 issues. |
| Sort | Change the order. The measured cycles use title, status and newest first after a priority warm-up. |
| Open, Edit | Open an existing issue and change its title. |
| RejectedSave, Rollback | Submit a short title, then deliver the validation refusal. Check that the row rolls back and the invalid draft can be corrected. |
| Save, Confirm | Submit the corrected title and deliver the successful reply. Check that the editor closes and focus returns to the same issue. |
| Bulk, BulkConfirm | Select every issue outside the timer. Reassign all 1,000 in one transaction, then deliver the successful reply. |

The [browser checks](benchmark/workflow.mjs) verify rendered order and values, selection, focus, retained link identity, payloads, revisions, storage contents and mutation history outside the timers. Action timings cover synthetic event dispatch through one microtask. For search and clear, an additional `layout` field times the same event through a synchronous layout read. The `frames` field extends that interval through two animation frame callbacks to allow visible content to render. Both include the action itself and the latter includes scheduling delays. Neither measures presentation on a physical display. Compare the columns independently. The [test adapter](benchmark/host.ts) pauses each response so that real validation, storage and lock waits are outside both intervals. Reply timings start at delivery and end when a DOM observer sees the settled controls. The samples are microseconds per interaction. Do not sum independent medians or compare the results to a single isolated checkbox test. Mounting, network, physical input and paint latency are separate concerns.

## Count rows during an edit

Run `npm run trace` with the same optional baseline variables as the browser comparison. This uses two separate search and edit cycles. The resulting `results-dom-<engine>.json` contains counts and no timing data. Each step compares the identities of the list elements before and after the interaction.

- `visibleBefore` and `visibleAfter` count matches. The other row counts include hidden elements.
- A row in both sets is retained. Reattachment of a retained row within the list also counts as a move.
- A new row counts as added. The count of inserted elements includes its descendants and the row itself, excluding text nodes. It excludes changes inside retained rows.
- A row missing afterward counts as removed. This does not establish when the garbage collector will reclaim its memory.

Use these counts alongside `npm run profile` to separate collection work from browser work. The counters do not measure painting or tell you how many milliseconds any single change required.

## Measure the cost of keeping filtered rows

Run `npm run memory` separately in Chromium. Use the same baseline variables to compare hosts. The test records the initial board, the 11 matches for FR-11, the restored board and a second identical search on each of three fresh pages per build. It waits for two animation frames, counts connected elements inside the issue fieldset, requests garbage collection and records used JavaScript heap across the page. The heap includes the app, React and browser instrumentation. Native DOM and graphics allocations are outside that number. The element count measures connected markup and gives no byte estimate. Compare `results-memory-chromium.json` alongside the interaction measurements.

## Inspect work in the controller

Run `npm run profile` with the 1.3 SDK to check the actual Relay source against a second instance with incremental lists disabled. The [trace](benchmark/profile.mjs) compares the derived data after every operation on a synthetic 1,000-issue board. This check runs separately from browser timings.

The filtering criteria contain only the project, owner, status and normalized search string. Switching from recent to priority order leaves the filtered list intact. An empty query skips all title and note formatting. Changing one priority on a freshly loaded copy evaluates one predicate and one key. Opening an issue skips both operations. A new query checks every record. Capitalization or surrounding whitespace alone skips the filter. Clearing a search with the original data and order restores the complete result without calling the predicate or sort key again. Rendering the restored rows can still be expensive. Blank cells in the trace indicate a skipped operation.

The host keeps selection separate from issue content. Memoized rows receive scalar issue fields, and a layout effect synchronizes native checkboxes and row highlights after selection or list changes. The same host code runs in both current controllers.

## Ownership and design notes

| File | Responsibility |
| --- | --- |
| Model.frame | Issue and board records, filter criteria, typed refusal cases, sorting and immutable list updates. |
| Relay.frame | Current board, editor draft, original issue, derived rows and ID, title binding and optimistic server actions. |
| stage.mjs and stage.d.mts | A small JavaScript predicate with a TypeScript signature. The compiler checks the implementation as pure and embeds it. |
| data.ts | The host merges the selected changes, validates the resulting board, compares revisions and saves one board. Storage and Web Locks are host effects. |
| app.tsx | The offline entry connects the generated controller to the shared host. |
| benchmark.mjs and benchmark/ | App comparison, hand-written React controller, controlled provider delivery and browser assertions. |
| main.tsx and icons.tsx | Typed React controls for the list, selection, shortcuts, URL navigation, conflict resolution, forms and status announcements. |
| tests/ | Frame tests with stubbed host controls and Node tests of the TypeScript storage adapter. |

A generated declaration lets TypeScript check both the action reply and the React callback shapes. The strict effects audit covers the imported predicate. It cannot verify React controls or prove that the storage adapter implements the declared behavior. Browser and storage tests cover those boundaries separately.

The host memoizes each row using all issue fields, including the description needed by the editor. A set tracks selected IDs. The bulk callback receives a complete proposed list. The host keeps unselected issues in source order and appends replacements in visible order, matching the tie behavior of repeated upserts. This takes a single pass through the board plus the selection. The provider rejects any bulk write that adds or drops an issue ID. A disabled fieldset protects the selection controls while a write is pending.

**What felt awkward.** Frame accepts one payload per event. The revision, original issue and draft therefore travel together in a `Revision` record during conflict recovery. The editor uses a Frame text field and button so the Frame harness can test a save without the browser. Host-rendered rows and select menus require another test layer. Sorting and search stay in Frame, while the host handles links, focus and history. Small verified helpers support conditional expressions but exclude ordinary JavaScript boolean short-circuit operators, so the stage predicate uses explicit branches.

**Limits.** This reference app stores a single board with up to 1,000 issues. It has fixed people and projects, no account system and no remote synchronization. The server action declaration is backed by local browser storage. Browsers with Web Locks serialize participating writers at one origin. Without locks, comparing revisions detects stale snapshots but cannot rule out simultaneous writes. Closing a tab discards unsaved drafts. Clearing browser data can erase the board. Automated tests cannot replace device or screen-reader review.
