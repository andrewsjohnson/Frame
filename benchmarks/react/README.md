# Measuring Frame updates in React 19

Compare equivalent Frame and TypeScript interactions in the same production browser bundle. The five microbenchmarks track local updates and common refactors. Three additional workflows cover checkout, issue lists and optimistic writes.

[Frame 1.2 measurements and raw samples](measurements/1.2.0/README.md) cover all twelve interactions. The [original 1.1 results](measurements/1.1.0/README.md) are also available.

The [fixed keyed list preview](measurements/keyed-rows/README.md) compares the same issue board with ordinary React, memoized rows and Frame 1.2.0. The report includes the commands to reproduce the comparison and build a standalone offline test.

## Inspect the 1.3 release measurements

The lab keeps the original RC3 identifier on archived measurements, including when built with the stable SDK or a later checkout. Fresh runs record the version that produced them.

The [RC3 follow-up](measurements/1.3.0-rc.3/follow-up/README.md) repeats all 38 regression checks and measures the original RC2 host in both page orders. Run `node verify-rc3.mjs` to audit the archived data without a browser or `node verify-rc3.mjs /path/to/results` for a matching replication. The offline lab below preserves the original run.

Read the [recorded results and limits](measurements/1.3.0-rc.3/README.md). The [advanced comparison](advanced.md) includes React Compiler, manually memoized rows and per-row subscriptions. The [Relay benchmark](../../Relay/README.md#compare-1000-issues) exercises search, reordering, editing, refusal, rollback and a 1,000-issue bulk operation in the reference app.

With the dependencies installed as below, run `npm run lab -- /path/to/Frame-Performance-Lab.html` to build a self-contained file from the checked-in measurements, React and [Inbox.frame](Inbox.frame). Open the HTML locally and edit a priority to inspect the actual filter, sort, expression and DOM work. The benchmark tab displays the recorded samples and the separate row-identity trace. **Save raw JSON** exports the trials, browser layout and frame-callback timings, heap snapshots, row trace, budget verdicts and hydration checks. It also includes the earlier search implementation that kept rows mounted without deferring work on offscreen contents. See the [500-row comparison](advanced.md#repeat-just-the-500-row-hydration-comparison) for fresh and warmed pages. `npm run test:lab` builds a temporary copy and tests it in a browser. The earlier fixed-row packer only loads archived trials with matching SDK versions. Other versions start ready for a fresh local run.

## Direct compiler experiment

The [compiler guide](../../frame/docs/direct.md) walks through [Score.frame](Score.frame). Run `npm run test:direct` for ordinary versus specialized SSR, then hydration with the same server markup, mirrored controls, keyboard input, integer overflow and parent updates. It then drives [Gate.frame](Gate.frame), whose buttons turn on and off and whose actions edit several fields. `node direct-sizes.mjs` writes bundle sizes for Direct alone and beside a regular component, and `node direct-gate.mjs` times a press and hydration against the regular build and [memoized React](GateMemo.tsx). Both are recorded in [measurements/direct-2.0](measurements/direct-2.0/README.md). Set `ENGINE` to repeat the browser portion in another engine.

`npm run direct` measures [Counter.frame](Counter.frame) against its regular build and [MemoCounter.tsx](MemoCounter.tsx). It writes `direct-results.json`. Use `node direct.mjs --pack` with those results to generate an offline comparison, then `node verify-direct.mjs` to exercise it. Six fresh pages rotate three implementations. Each round has six warm-up and 24 measured batches of 400 actions per operation. The checks inside each interval verify the resulting values. Compressed sizes include the shared React libraries once per standalone bundle.

## The repeated runtime

`npm run runtime:repeat` builds the same small components alone and with a shared runtime, then times the load and first mount of each page. It writes `runtime-repeat.json`. Read the [recorded results](measurements/runtime-2.0/README.md), which also cover shared `Time` wording and the size of generated modules. Use `node runtime-repeat.mjs --smoke` for a quick check that both builds mount.

## Run

Use Node 22 or 24. From this directory, install the pinned dependencies and run the behavior checks first.

```sh
npm ci
npx playwright-core install chromium
npm test
npm run gate
npm run form
npm run apps
```

For paired measurements, set `FRAME_BASELINE` to the absolute path of a trusted previous SDK's `frame` folder before running the commands. This loads the previous compiler and runs its output as `Previous` in each rotation alongside the current compiler and React. All variants use the same source fixtures, bundler, runtime host, checks and timing boundaries. The workflow reports also include standalone minified gzip sizes.

Set `CHROME` to use an existing Chromium executable. For Firefox or WebKit, install the matching browser with Playwright and set `ENGINE=firefox` or `ENGINE=webkit` before running the commands. Linux may need the Playwright system packages. Run one timing process at a time on an otherwise idle machine.

| Command | Scope | Report |
| --- | --- | --- |
| `npm test` | Type-check the TSX fixtures, compare server markup, exercise development and production hydration, and run short behavior checks of all workloads | No timings |
| `npm run advanced` | Warm edits, startup, hydration, used JS heap in Chromium, compressed JS | `results-advanced-<engine>.json` |
| `npm run saves` | Isolate optimistic submission, confirmation and rollback | `results-saves-<engine>.json` |
| `npm run bench` | Five microbenchmarks and standalone JavaScript sizes | `results-<engine>.json` |
| `npm run gate` | Same microbenchmarks, with a required win against ordinary React on each | `results-<engine>.json` |
| `npm run form` | Checkout text entry, slider changes, validation and pricing | `results-form-<engine>.json` |
| `npm run apps` | Keyed issue rows and optimistic editor | `results-apps-<engine>.json` |
| `npm run rows` | Only the 100- and 500-issue boards | `results-rows-<engine>.json` |
| `npm run rows:series` | Cross-check short timers by timing 64 edits together | `results-rows-series-<engine>.json` |
| `npm run gate:rows` | Require lower median time than React.memo and at least three trial wins out of five at each size | `results-rows-<engine>.json` |

The gate requires a lower overall median and wins in at least three of five trials for each microbenchmark. Memoized React and the additional application workflows are reported separately. Keep the timing gate separate from deterministic tests because shared runners are noisy.

Each timing command replaces its previous report for that browser. Reports include versions and batch samples in microseconds per update. Append `-- --smoke` to `npm run bench`, `npm run form` or `npm run apps` to check behavior quickly without overwriting measurements.

## What changes on each click?

| Workload | Interaction | Checked after every update |
| --- | --- | --- |
| [Counter](Counter.frame) | Set the step to three and press Add | Count |
| [ChildCounter](ChildCounter.frame) | Extract the heading into a stateless child in Frame and [TSX](ChildCounter.tsx) | Count displayed by the child |
| [ConditionalCounter](ConditionalCounter.frame) | Toggle a label on odd counts in Frame and [TSX](ConditionalCounter.tsx) | Count, exactly one label on odd counts, none on even counts, unchanged slider label identity |
| [ToggleSeat](Quote.frame) | Alternate adding and removing the second seat | Monthly total, seat count, subtotal, tax and whether Remove is disabled |
| [Quote](Quote.frame) | Keep adding seats, with Remove enabled after the first add | Same checks as ToggleSeat |

The setup uses keyboard events on actual slider and checkbox controls. The quote starts at one seat, price 26 and tax 8%. An even number of alternating clicks returns to the starting state. The hydration tests also check focus and DOM identity in both extracted and conditional counters.

The [text-field checks](verify-fields.mjs) compare server markup and hydrated behavior in the optimized and general renderers. They exercise blur, Enter, Escape, required input, conditional labels, and focus and selection when parent props change. Synthetic composition events cover submission guards. Native input methods still require device testing.

All roots in a trial share one tab, JavaScript thread and React installation. esbuild minifies production code. Each trial starts in a fresh page with six warm-up batches and 24 measured batches per implementation. Each batch times 400 synthetic clicks, yielding a microtask and reading the relevant DOM after every click. A stale value fails immediately. Each implementation performs 48,000 measured updates per microbenchmark across five trials.

**Frame** uses default compiler output. **React** uses ordinary state hooks as in [Counter.tsx](Counter.tsx) and [Quote.tsx](Quote.tsx). **Memo** uses [MemoCounter.tsx](MemoCounter.tsx), which caches controls and supplies a single interpolated heading string. **General** runs the original Counter and Quote through the general renderer with the emitter's internal `local: false` override.

Bundle measurements use standalone minified entry points with React included and gzip level 9. Frame includes its widget styles. TSX uses browser defaults. Shared dependencies can change the incremental cost in an existing application.

## Application workflows

Each workflow gets a fresh page per trial. Three warm-up batches precede eight measured batches of eight editing sequences per implementation. Each implementation runs 320 measured sequences across five trials. Issue and checkout assertions run outside each update timer.

### Checkout

[Checkout.frame](../../frame/examples/Checkout.frame) and [Checkout.tsx](Checkout.tsx) compute monthly pricing in a parent and display seats, subtotal and tax in a child. Each sequence dispatches four synthetic input events to a text field and four to a slider. It also checks a quote request made while valid. The timer covers the value change, input event and one microtask. The request button click is untimed. Every edit checks focus, both input values, the conditional message and alert role, the submit button, the breakdown, the total and the last requested quote. The `Team` and `Seats` samples report separate costs per input event.

### Issue board

[Issues.frame](Issues.frame) and [Issues.tsx](Issues.tsx) each receive the same immutable initial records. Start with 100 or 500 issues with noncontiguous IDs. Toggle a different row on each edit while keeping focus on the first row. The timer covers the checkbox click and one microtask. After every edit, check all issue IDs, titles, checkbox values, input node identities, focus and the number remaining open. The second TSX baseline uses a memoized row with stable object props for unchanged issues.

### Optimistic editor

The [handbook's editor](../../frame/docs/Save.frame) and [Save.tsx](Save.tsx) share a controlled, in-memory transport. Submit a draft, edit again while the response is pending, then accept or reject the original save. Alternate the outcome, giving 320 measured optimistic updates and 160 of each settlement per implementation. Verify the trimmed payload, pending state, disabled button, authoritative title or rollback, exact error message and preservation of the newer draft. A DOM observer measures two intervals separately, from click to pending UI and from reply to settled UI. Typing and time spent waiting for the simulated server are excluded.

## Interpreting the results

All timing suites rotate implementation order each batch and reverse direction on alternate trials. The reported value is the median of five trial medians. Speedup is the ordinary React median divided by the Frame median. Check individual trials for variation.

[The compiler](../../frame/src/local-plan.mjs) computes dependencies for eligible scalar updates and server writes. The [local runtime](../../frame/src/local-react.mjs) stages calculations before publishing the changes. React owns component structure, event delivery and conditional mounts. Eligible text, input and button updates can use refs. Extracting a simple readout or adding conditional text can retain this path. The issue board uses the general renderer in 1.2.0. In this preview the compiler can prove the rows have fixed membership, order and keys, so an edit can skip unrelated rows. In 1.2 the optimistic editor uses local updates and shares the mutation manager with the general renderer.

These are warm, synthetic interaction measurements. They exclude paint, physical device input latency, real network traffic, startup and memory use. Results apply to the measured workload, browser and machine. Testing a larger product requires its own workload and measurements.

## Check a candidate for regressions

Install the pinned dependencies in this directory and in `../../Relay` with `npm ci`. Choose a trusted previous SDK and a quiet machine. Run one process at a time.

```sh
export FRAME_BASELINE=/absolute/path/to/previous/frame
npm run regression
```

The command checks the observer, bindings, keyed rows and Relay, then runs paired timings for the five controls, fixed rows in batches, saves, checkout and Relay. It returns a nonzero status for test failures, incomplete samples or a budget violation. Each suite writes a separate local JSON file. The checked-in reports stay unchanged.

Run `npm run regression -- --advanced` to include first mount, hydration, used JS heap and the 1,000-row fixed board. The previous compiler joins the same rotation, with separate fresh pages for startup. To compare against a previous full `advanced` JSON report instead, set `FRAME_ADVANCED_REFERENCE` to the absolute path of that file. Compare individual reports with `npm run budget -- candidate.json` for a paired run or `npm run budget -- candidate.json reference.json` for matching independent runs. Use the same machine, build configuration and software versions.

| Measurement | Relative threshold | Minimum absolute change |
| --- | ---: | ---: |
| Interaction | 20% | 5 µs |
| First mount or hydration | 25% | 3 ms |
| Total used JS heap after collection | 20% | 256 KiB |
| Standalone gzip size | 3% | 1,024 bytes |

The median must exceed **both** limits, and at least four of the five trial medians must be slower or larger. Gzip is a single deterministic comparison. These are provisional engineering thresholds for reviewing a change. Check sample distributions and repeat on a quiet host to interpret an alert. The separate `npm run gate` compares against ordinary React. Run `node diagnose-relay.mjs` to inspect work during search restoration and bulk confirmation on a 1,000-issue board.
