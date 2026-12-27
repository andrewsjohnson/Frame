# Frame release record

## Planned work toward 2.0

The [GitHub issue backlog](https://github.com/andrewsjohnson/Frame/issues) is the source of truth for actionable work, priority, dependencies, claims and verification. Follow [the agent workflow](../../AGENTS.md). This roadmap records strategic direction and release history; the historical checklists below are snapshots, not live task status.

Continue these tracks in parallel where dependencies allow. Preserve the 1.x compatibility contract and use a major release only where incompatible changes are necessary.

| Track | Goals and linked work |
| --- | --- |
| Release engineering | [CI #4](https://github.com/andrewsjohnson/Frame/issues/4), [license decision #5](https://github.com/andrewsjohnson/Frame/issues/5), [stacked PR integration #6](https://github.com/andrewsjohnson/Frame/issues/6), [demo reproducibility #7](https://github.com/andrewsjohnson/Frame/issues/7), [distribution #8](https://github.com/andrewsjohnson/Frame/issues/8) |
| Real-world validation | [Physical Safari and accessibility #9](https://github.com/andrewsjohnson/Frame/issues/9) |
| Language correctness | [Diagnostics #10](https://github.com/andrewsjohnson/Frame/issues/10), [conditional server calls #11](https://github.com/andrewsjohnson/Frame/issues/11), [indexed iteration #15](https://github.com/andrewsjohnson/Frame/issues/15) |
| Standard library and UI | [Date/time #12](https://github.com/andrewsjohnson/Frame/issues/12), [Unicode collation #13](https://github.com/andrewsjohnson/Frame/issues/13), [Select/Link/Image #14](https://github.com/andrewsjohnson/Frame/issues/14), [sensitive input handling #18](https://github.com/andrewsjohnson/Frame/issues/18) |
| Performance | [Direct compilation #16](https://github.com/andrewsjohnson/Frame/issues/16), [Relay/hydration and memory #17](https://github.com/andrewsjohnson/Frame/issues/17) |

External adoption gates include verified CI, reproducible demos, clean installation, licensing and device validation. The reported language gaps need reproductions; they are not all verified defects. Do not change visibility or publish packages without an owner decision. Automatic server placement, a native graphical renderer and full compiler self-hosting remain separate future directions.

## Frame 1.4.0 · prepared December 27, 2026

Everything merged since 1.3.0. It adds to the language and the tools and removes nothing. Use [the upgrade notes](compatibility.md) to rebuild client, server and TypeScript outputs together. No Frame source migration is required.

### The language

- `Float` numbers, `if` as a value, `else if` in views, and text in more places, including quoted text inside an interpolation.
- [Optional values](language.md), branches in actions, and a server call inside a branch with the action carrying on after it.
- Copy a record with changes, look up by key, `sum`, and everyday text and list functions.
- A position in keyed loops and in `map`.
- [Sorting text in a language](language.md#sort-in-a-language), the same on the server and in every browser. Accents and case always count.
- [Numbers for a reader](language.md#numbers-for-a-reader): `numberText`, `currencyText` and `percentText`, in a named language, the same on the server and in every browser.
- [Dates and times](language.md#showing-dates-and-moments): `Date`, `Instant`, `TimeOfDay`, `DateTime` and `Duration`, with zone conversion and duration arithmetic.
- `pageOf` and `pageCount`, for showing a long list a page at a time.
- A text match that produces a value reads its subject once and looks the case up, however many cases it has.

### Controls

- `Select`, `Link` and `Image`.
- `Time`, with styles, written patterns and relative times such as "3 minutes ago". A zone name a browser does not know no longer stops the page.
- `TextField` kinds for a [date, a time or a number](language.md#dates-and-numbers-in-a-field), `maxLength:` and `sensitive: true`.
- [`enabled:` on every field and `error:` on a field](language.md#a-field-that-is-off-or-wrong), tied to it for assistive technology.
- [Heading levels](language.md#heading-levels) for `Title`.
- A [`Table`](language.md#tables) with real table markup, for data that has columns. It works in both renderers, fixed rows included.
- Table columns are declared with `TableColumn` and can [align, stay in place and line up figures](language.md#columns-that-align-stay-and-line-up-figures). A header can stay while the rows scroll, and a row can be pinned to the top or the bottom.
- A table header [sorts](language.md#sort-from-a-header), rows can be [chosen for bulk actions](language.md#choose-rows-for-bulk-actions), and a [`Pager`](language.md#pages) moves through pages.

### Tools

- A check reports every independent problem, and carries on after text it cannot read.
- Frame tests can [set the present moment and the reader's zone](testing.md#dates-and-the-present-moment), check `Time` text, and carry dates in their data.
- The development tools hide card and code fields and anything [marked sensitive](implementation.md#what-the-development-tools-hide), and can [hide every value](implementation.md#hide-every-value).
- `frame build --shared-runtime` lets several React modules [share one runtime](cli.md#share-the-runtime-between-modules).
- Direct covers gated buttons and edits of several fields. It stays an opt-in experiment, with the [evidence recorded](../../benchmarks/react/measurements/direct-2.0/README.md).

### Fixes and size

- Overlapping optimistic writes to one field now roll back correctly.
- Records from a host may carry fields the program does not declare.
- Generated modules are about 17% smaller as built: the tightest budgeted module went from 50,609 to about 41,800 bytes of gzip. A program keeps each `Time` wording once. See the [record](../../benchmarks/react/measurements/runtime-2.0/README.md).

### Limits

- The compiler has [no size limits](implementation.md#the-compiler-has-no-size-limits). The limits on the size of a file and a project, the number of files, a list written in source, the members of a model, a component tree, text inside a string, style conditions and a checked host function are gone. Eight places where time grew faster than the program were fixed in the same change: 6,000 actions in one component check in 169 ms where they took 2.5 s.
- A long sum or condition, and a text match that produces a value, can be any length. They were refused past about 900 terms and 2,500 cases.
- A list holds 50,000 items, up from 2,048. The [work one update may do](language.md#long-lists) is what keeps an update short.
- Ranges that were only round numbers are gone or follow the platform: `lines:`, `Columns`, `Scale`, the length of an animation or a debounce, history and cache sizes, and the 512 components of a server render, a live preview and a test.
- The measurements are [recorded](../../benchmarks/react/measurements/compiler-scale/README.md).

### Project

- Hosted CI on every pull request, with the [release gates](implementation.md#release-gates) written down.
- Licensed under PolyForm Noncommercial 1.0.0.

### Not in this release

[Device checks](device.md) on physical Safari and with assistive technology, performance on quiet and constrained hardware, and a supported way to install and distribute the SDK remain open. A radio group, choosing several options, and a dialog are in the backlog. For tables, search and filters, columns a reader can hide, resize or reorder, and drawing only the rows in view are [planned](https://github.com/andrewsjohnson/Frame/issues/72). Code that is truly nested, an `else if` ladder and a chain of method calls are still followed on the JavaScript call stack and stop at [its depth](https://github.com/andrewsjohnson/Frame/issues/86).

## Frame 1.3.0 stable · December 23, 2026

This release promotes the verified RC3 compiler and runtime unchanged. Use [the upgrade instructions](compatibility.md) to rebuild client, server and TypeScript outputs together. No Frame source migration is required.

- [Incremental collections](collections.md) reuse eligible filter and sort work. Fixed keyed lists can update a record and derived count without reconstructing every row.
- The [production renderer](updates.md) skips redundant initial validation during hydration and preserves unchanged records on eligible optimistic saves. [Profiling](profiling.md) connects expression and DOM work to the source.
- [Direct](direct.md) remains an opt-in experiment. Regular React builds are the default.
- The 1,000-issue Relay example keeps its board mounted while filtering. This saves DOM work and costs memory. On narrow screens, the browser can now defer offscreen rows with wrapping titles after the first 20. In a 390-pixel Chromium simulation, median time through layout when clearing a search fell from 230.2 ms to 20.6 ms across seven cycles. Do not assume the same tradeoff holds for unbounded lists.

The RC3 follow-up passed the original 38 checks. All 11 Relay actions stayed within budget against the original RC2 application in both page orders. Two timing alerts between identical pages in the reversed order remain in the raw report. They did not repeat with balanced page assignments. [Device checks](device.md) remain post-release work, including Safari, native Japanese input, screen readers and physical high zoom. Constrained hardware still needs validation. The older candidate sections below describe the state at each milestone.

## Frame 1.3.0-rc.3 · December 23, 2026

The stable release remains 1.2.0. This private candidate changes the React renderer and Relay host. No source migration is needed. Rebuild the server and browser modules together.

- Relay keeps a single complete board while the user filters. A search from 1,000 issues to 11 matches and back retained every row. Changing the board or its order invalidates the saved list. This trades memory during filtering for fewer React and DOM operations.
- [Local rendering](updates.md) validates initial props once per store. Fixed lists can skip refs for immutable captions. Multiple loops over the same list share knowledge of which fields may change.
- The browser comparisons record elapsed time through layout for Relay searches. The separate 500-row hydration test checks the original server inputs, keyboard focus and subsequent edits. It reports elapsed time and, in Chromium, renderer CPU time. A second test measures repeated hydration on warmed pages.

### Follow-up identified at RC3

- Repeat the fresh-page hydration comparisons on an idle machine with both start orders. Check the variability of first commits separately from repeated attachments.
- Profile memory and interaction time on constrained devices with large filtered boards. Keep the full-list optimization specific to Relay's bounded board.
- Complete the [device checklist](device.md) for physical Safari, native input methods and manual accessibility. Continue evaluating Direct as an opt-in experiment.

## Frame 1.3.0-rc.2 · December 23, 2026

This private candidate leaves the stable line at 1.2.0. Rebuild your generated modules to try these changes. Existing Frame source needs no migration.

- Return from a narrow search to a complete [filtered and sorted list](collections.md) without repeating callbacks when the full result is still valid.
- Preserve unchanged records when a typed server response confirms an optimistic edit. A malformed result still fails validation.
- Render fewer React elements around fixed rows. The Relay host separately reuses issue content when only selection changes.
- Try [Direct React builds](direct.md) for a small control. The CLI reports the selected output. The regular renderer remains the default.

### Follow-up planned at RC2

- Repeat the Relay and fixed-row comparisons on quiet hardware. Track clear-search remount work separately from filtering, confirmation separately from optimistic submission, and initial memory separately from warm edits.
- Extend the Direct experiment only after comparing equivalent behavior, hydration, update time and bundle size. Next candidates include dynamic button state, multiple checked assignments, source maps and profiling support. Measure shared chunks before offering Vite integration.
- Keep the [physical browser and accessibility checklist](device.md) open through manual verification. Browser automation covers a subset of those behaviors.

## Frame 1.3.0-rc.1 · December 23, 2026

This private candidate builds on the 1.2.1-rows.0 preview. The stable release remains 1.2.0. Rebuild clients, server modules and declarations together. No syntax changes are required.

- Fixed keyed rows can update individual controls and a derived count. Filtered and sorted collections in the general renderer can [reuse predicate and key results](collections.md). The input scan and immutable output still cost work.
- Eligible local views can insert and remove simple status labels directly. The write tests cover pending, confirmation, refusal and cleanup.
- [Profiling](profiling.md) reports evaluated expressions and list operations. Add the optional DOM observer to inspect changes at marked source sites.
- Performance validation includes compiled React, row subscriptions, a 1,000-issue Relay workflow, startup and local regression checks. Cold start and memory overhead still need attention. [Physical device checks](device.md) remain open.

## Frame 1.2.0 · December 22, 2026

- Local plans can update fixed text fields and sliders in place. Plain conditional labels and fixed-caption buttons can keep their host nodes. The [checkout example](../examples/Checkout.frame) exercises these paths.
- Eligible single server writes now use local updates. Both renderers share input and reply checks, ownership of pending fields, cancellation, typed refusal messages and rollback.
- Local components use a smaller scalar evaluator with the same integer rules, text limits, mapped errors and evaluation budget. Production builds select the input and write helpers required by the view.
- The [update guide](updates.md) explains the boundaries. Rebuild the generated client, declarations and server files together. Existing Frame source requires no syntax changes. [Physical device checks](device.md) remain open.

## Frame 1.1.0 · December 22, 2026

Frame 1.1 keeps the [1.x contract](compatibility.md). Rebuild existing components and generated declarations together. Existing source needs no syntax migration.

- **Production rendering.** The local update path supports stateless scalar children, conditional content, and text fields with the same submission, blur and composition handling as the general renderer. Dynamic screens can reuse independent view regions and keyed rows. Changed records, external row dependencies and duplicate keys are checked.
- **Compiler feedback.** Read [Update impact](updates.md) in the playground, the [editor](editor.md) or `frame inspect`. The plan identifies possible work for a field and explains why an entry needs general rendering.
- **Language server.** Eligible unchanged declarations reuse their prior checks. Changed public signatures force a fresh check. The server tracks declaration dependencies, reports multiple independent diagnostics, and provides local navigation, guarded renames and quick fixes.
- **TypeScript workflow.** The [Vite plugin](vite.md) shares runtime modules. Project checks find literal imports on a clean checkout. The optional VS Code extension handles direct TSX navigation, documentation, references, imports and supported prop renames.

The browser suite now compares simple counters, an extracted child, conditional content, dependent prices, checkout input, keyed boards and optimistic saves. It checks behavior before reporting timings. Use the benchmark guide in the source archive for methodology and results. Performance depends on the interaction and host.

Real input methods, VoiceOver, hardware zoom and Safari storage and exports still need [device checks](device.md).

## Frame 1.0 release record

**1.0.0 · December 22, 2026**

Frame 1.0.0 is stable. The language, compiler implementation, runtime and host APIs match RC4. This release updates the CLI version, packaging, playground and documentation. The [compatibility guide](compatibility.md) defines the 1.x contract. The remaining [device checks](device.md) are post-release validation.

## RC4 verification

RC4 adds [direct named slots](arguments.md), including completion, forwarding, typo repairs and checks across imports. The [compiler tests](../tests/slotsRC4.test.mjs) and [editor tests](../tests/editorRC4.test.mjs) cover both spellings. The explicit form remains supported. See [upgrading from RC3](compatibility.md#upgrading-from-rc3) for the lowercase component ambiguity.

The Tidepress input check exercises Chromium’s composition pipeline, narrow keyboard navigation, storage failure and recovery. It inspects the browser accessibility tree for a live alert and the retained input. Relay includes separate keyboard and reflow tests for 640 × 400 and 320 × 200 CSS pixels. The [device checks](device.md) cover native input, spoken announcements and Safari. These checks remain open after release.

The SDK passed 70 test files, with 631 Node tests and 27 Frame cases covering 131 assertions. The handbook and playground score counter passed in Chromium, Firefox and Linux WebKit. The Chromium editor check replaced a slot name using completion and retained the live score. Relay passed keyboard and reflow checks at both viewport sizes in all three engines.

When a worker cannot start, Tidepress now yields between drawing batches. With workers deliberately disabled, a 40 ms timer on Linux WebKit recorded a longest interval of roughly 12.7 seconds before the change and 3.8 seconds afterward. These are individual runs under variable load. A separate trace found about four seconds in the native canvas encoder. Firefox also exported and retained its saved draft after a simulated refusal. The worker remains the preferred path. Confirm fallback behavior on the target hardware before sign-off.

## RC3 baseline

RC3 adds explicit parameter labels, same-name shorthand and a unified default child slot. The handbook and playground both include a working score counter.

### RC3 checks

The [new regression suite](../tests/argumentsRC3.test.mjs) covers labels, shorthand, generic callbacks, imported components, server boundaries, formatting, test selectors and editor hints. The full Node suite passed 619 tests. Run `node bin/frame.mjs docs arguments` to print the example.

The score counter worked in both the offline handbook and playground in Chromium, Firefox and WebKit on Linux. Selecting **+ Add one** and then **Again** changed the same displayed score from 0 to 1 to 2. The compatibility runner compiled, emitted and mounted ten examples from 0.7. The seed compiler reproduced the same 7,503 bytes in three successive stages.

## RC2 baseline

RC2 adds a second application built outside the SDK, corrects React and TypeScript edge cases, fixes retention during hot replacement and ships an interactive developer handbook. 

### RC2 evidence

The SDK passed 67 test files on Node 24.24.0, including 610 Node tests and 27 Frame cases with 131 assertions. Relay separately passed five storage tests and two Frame cases with ten assertions. The handbook adds two cases with eight assertions. Browser checks used Chromium 143, Firefox 144.0.2 and WebKit 26.0 on Linux. The production host used Next.js 16.5.3 with React 19.3.1.

| Area | Implemented and checked |
| --- | --- |
| External project | Relay uses the CLI, generated React module and generated declarations. The app passed in file and HTTP modes across all three engines. Two tabs recovered from a stale create without losing either draft. A simulated quota rejection preserved input for retry. |
| Reference application | [Tidepress](../examples/tidepress/) runs the same multi-file Frame editor in a standalone React build and a Next.js App Router host. It includes real React controls, search, draft editing, undo, typed recovery, persistence and PNG export. |
| Server boundary | Initial HTML contains all six titles. The hydrated page made zero duplicate collection reads. The private source name was absent from browser chunks. The application checks the origin and validates each write through the generated action binding. |
| Failure behavior | A title refusal restores the saved record and keeps the draft. A newer draft survives an older save. Two failed searches lead to manual retry. Stale refreshes keep the previous data. An unsuccessful write never retries automatically. |
| Tools | Formatting preserves comments and program structure, supports Frame tests and is available through the CLI, language server and playground. Mapped React, React client and RSC modules identify a failing imported expression. |
| Browser behavior | All three engines tested keyboard input, synthetic composition events, Escape and focus restoration, undo and redo, persistence, search, retries, PNG dimensions, reduced motion and viewport widths down to 320 pixels. Automated axe checks covered the initial, rejected-save and narrow views. |
| Replay and cleanup | The interpreter restored 16 checkpoints in each client graph with zero additional reads or writes. A 90-mount test retired 60 pending or delayed reads and left no cache entries or timers. |
| Upgrade path | All ten 0.7 application examples compiled unchanged, emitted React and HTML and mounted. Counter and Styles actions and a legacy Rename host passed. The [upgrade guide](compatibility.md) describes the supported scope and a deliberately incompatible provider change. |

## RC4 performance checks

The [release verification script](../tools/verify-rc.mjs) builds both targets, switches a visible label back and forth, verifies identical output after reverting and reports median and 95th-percentile rebuild times. A Studio edit reparses just Studio. Timings vary with hardware, so the script checks the operation and output. It imposes no fixed latency target.

| Measured artifact | Gzip bytes at level 9 | Candidate ceiling |
| --- | ---: | ---: |
| Studio React module | 45,235 | 50 KiB |
| RSC browser module | 45,012 | 50 KiB |
| RSC server module | 43,253 | 50 KiB |
| All JavaScript chunks under the production Next static directory | 314,169 | 360 KiB |

The first three modules use host React. The last row includes framework code and chunks for other routes. These are separate build measurements. Do not add them. The ceilings are initial regression checks for this project with pinned dependencies. The browser harness reports actual initial script transfer, first contentful paint and completion of the first print draw separately.

## RC2 editing and export measurements

- An RC1 hot replacement retained the preceding preview through a closure. In an initial 120-mount Tasks run all 119 retired previews remained reachable. The same probe on RC2 retained zero. Across 600 subsequent replacements each of Tasks and Studio, sampling every 100 edits after forced garbage collection found no retired previews or roots. Drafts remained intact. These observations cover the tested use cases.
- In the packaged Chromium workshop the draft survived 100 successive code changes and recovery from invalid syntax. The sampled JavaScript heap rose from 6.04 MB after the warmup edit to 7.64 MB after 100 edits. Event listeners stayed at 350. Chromium reported 493 extra DOM nodes per full-buffer edit, also observed in a standalone textarea without React or Frame. The profile script includes a control for this behavior. Neither result establishes a universal memory bound.
- All six Tidepress runs used one worker per export and zero foreground encodes. PNG output was 4000 × 2160. The observed WebKit downloads took 10.7 to 16.3 seconds under load. Worker rendering frees the main thread during that interval. No overall speedup is claimed. On browsers without worker support, the foreground fallback can still pause editing.
- For the Red canyon print, WebKit and Firefox each produced the same PNG bytes as RC1 in the comparison. Chromium worker output had slight antialiasing changes along edges. Compare decoded pixels across rendering paths, since encoders can compress the same image differently.

## Repeat the checks

From the extracted SDK run the following commands.

```sh
node bin/frame.mjs --version
npm test
npm run test:changed
node tools/release-check.mjs
node tools/verify-rc.mjs
node tools/rebuild-seed.mjs --check
node --expose-gc tools/profile-edits.mjs
cd examples/tidepress
npm ci
npm run offline
npm run build
npm run test:contracts
npm run test:hosts
npm run test:input
npm run test:export
npm run profile
```

Install Chrome locally or set `TIDEPRESS_CHROME` to a Chromium executable. The host checks start and stop a local server. The optional 0.7 source comparison uses `node tools/release-check.mjs /path/to/old/frame` from the SDK root.

Run the Relay checks from the sibling Relay directory with `npm ci`, `npm test` and `npm run test:browser` followed by `npm run test:reflow`. The [host guide](../examples/tidepress/README.md) documents alternate browser engines. To rebuild the handbook, run `npm ci`, `npm run build` and `npm test` inside the SDK docs directory. Its source links use the full archive, including Relay. The handbook test accepts a Chromium executable in `FRAME_CHROME`.

## Follow-up after 1.0.0

- [ ] Manually review with a screen reader, keyboard and high zoom. Check announcements, reading order and recovery focus on a real device.
- [ ] Check Safari on Apple hardware with local-file storage, downloads, hydration and a real input method. Confirm worker and fallback responsiveness.
- [x] Profile repeated replacements in Tasks, Tidepress and the live editor.
- [x] Review the [compatibility contract](compatibility.md) against a separate React consumer and Relay.
- [ ] Triage device findings for compatible patch releases and rerun the relevant checks.

Automatic server placement, a public package registry, a native graphical renderer and full compiler self-hosting remain separate future decisions.
