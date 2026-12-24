# Issue boards with compiler and subscription baselines

Toggle one issue and update the number still open. Every board starts with the same immutable records, noncontiguous IDs and synthetic titles. The list has a fixed order and stays the same size. These measurements only cover this particular edit.

| JSON label | Production implementation |
| --- | --- |
| `Frame` | Frame compiles [Issues.frame](Issues.frame) with its default settings. |
| `Direct` | With `--direct`, the same source also runs with [specialized React output](../../frame/docs/direct.md). The runner fails if Frame falls back. |
| `Previous` | When `FRAME_BASELINE` is set, the previous Frame SDK compiles the same source and joins the rotation. |
| `Memo` | The hand-written [MemoIssues](Issues.tsx) component passes stable props to unchanged rows wrapped in `React.memo`. |
| `Compiler` | React Compiler transforms the default [Issues](Issues.tsx) component, which has inline row markup and ordinary React state. |
| `CompilerMemo` | React Compiler transforms the same memoized parent and row used for `Memo`. |
| `Subscribed` | [SubscribedIssues](SubscribedIssues.tsx) uses a separate external store per mount. Each checkbox subscribes to one value through `useSyncExternalStore`. A separate subscription updates the heading. The store changes the count incrementally and publishes both snapshots together. |

The subscription implementation is deliberately specialized. It can skip the parent's array update and count calculation, at the cost of maintaining an explicit store, its subscriptions and its consistency rules. Comparing it with Frame tests how much those compiler-generated updates save against another approach that already avoids visiting unchanged rows.

## Run

Use Node 22 or 24 in the benchmark directory. The compiler and Babel versions are pinned in the [lockfile](package-lock.json). No global Babel configuration is read.

```sh
npm ci
npx playwright-core install chromium
npm run check
npm run advanced -- --smoke
npm run advanced
```

Set `CHROME` to use an installed Chromium executable. To run the same suite in another engine, install its matching Playwright browser and set `ENGINE=firefox` or `ENGINE=webkit`. Run one timing process at a time on an idle host. The smoke test checks interactions at all three sizes and runs mount and hydration checks at 1,000 rows without writing a report. A full run writes `results-advanced-<engine>.json` in this directory.

Add `--direct` to include the experimental build. Run `npm run advanced -- --direct` for a [six-way comparison](measurements/1.4.0-preview.1/Direct.md). This writes a separate `results-advanced-direct-<engine>.json`. The flag also works with `--smoke`. Run the focused hydration diagnostics separately.

The [runner](advanced.mjs) applies the pinned Babel React Compiler plugin to the original TSX with React 19 as its target, before esbuild lowers JSX and TypeScript. It checks the compiler runtime import and requires successful transform events with nonzero memo slots for `Issues`, `IssueRow` and `MemoIssues`. The `transforms` field records slot and block counts. All browser bundles and server renders use production mode with the same locked versions of React and React DOM.

## Compare consecutive SDKs

Set `FRAME_BASELINE` to a trusted extracted SDK and run `npm run advanced`, then `node budgets.mjs --suite advanced results-advanced-chromium.json`. This measures both compilers in one run for warm edits, first mount, hydration, retained heap and bundle size. Setting `FRAME_ADVANCED_REFERENCE` keeps the original five-way test for a separate archived comparison. In that mode pass the reference JSON as the final argument to the budget command.

### Repeat just the 500-row hydration comparison

Set `FRAME_BASELINE` to the trusted SDK and unset `FRAME_ADVANCED_REFERENCE`. Use an idle host. The smoke check exercises both start orders and leaves all reports untouched.

```sh
node advanced.mjs --check-hydration --smoke
node advanced.mjs --check-hydration
```

Run `node advanced.mjs --check-hydration-sizes` for the same fresh-page diagnostic on 100 and 1,000 rows. It records 12 pairs at each size in separate `results-hydration-check-100-<engine>.json` and `results-hydration-check-1000-<engine>.json` files. It leaves the 500-row report untouched.

The full 500-row diagnostic runs 12 pairs, alternating which SDK goes first. Each half of a pair gets a fresh page. The runner requires byte-identical server HTML, focuses the first server checkbox before hydration and checks that it keeps focus. It verifies the same heading and all 500 original inputs, then toggles four other rows and checks the resulting count and captions. It saves all 12 pairs to `results-hydration-check-<engine>.json` separately from the regular five-trial suite. No samples are discarded. An invalid sample fails the run.

| Field in each pair | What it measures |
| --- | --- |
| `timings` | Elapsed milliseconds from starting hydration to the parent's first layout effect, measured with the page's clock. |
| `traceWallMs` | Chromium elapsed milliseconds between two User Timing marks just outside that interval, using each event's monotonic timestamp (`ts`). |
| `threadCpuMs` | Chromium CPU milliseconds consumed by the renderer main thread between those same two marks, using the thread timestamps (`tts`). |

The runner starts and stops Chromium tracing outside the timed interval. It checks that both marks came from one process and thread and rejects missing clocks, duplicate marks or trace data loss. Other browsers report elapsed time only. Focusing a server input and enabling tracing can affect scheduling. Compare the SDKs within this diagnostic and keep the original five-trial regression checks separate.

Read `summary.hydrateMs` and, in Chromium, `summary.threadCpuMs`. Each reports the two medians, how many pairs had a slower candidate, and the median of the 12 within-pair differences (`Frame` minus `Previous`). A positive `medianDeltaMs` means the candidate generally took longer. `deltaByFirstMs` shows the same calculation for each start order. Opposite signs warrant a repeat on a quiet machine.

Compare elapsed time with renderer CPU time. If both rise consistently across start orders, profile what runs on the main thread. If elapsed time rises but CPU time stays similar, inspect scheduling and waits. The difference between `traceWallMs` and `threadCpuMs` can include React yielding, operating system scheduling and time waiting for other work. CPU time can include browser tasks beyond Frame and excludes work executed on other threads. These clocks alone cannot attribute a change to a specific cause.

### Isolate repeated hydration in an already loaded page

Use `node advanced.mjs --hydration-series` with the same baseline. In each of six new pages, both builds share one production React instance. The first two pairs warm the page. The next four pairs enter the summary. The order alternates within a page and the starting build alternates between pages. Every run uses a new container and server markup, checks focus, identity and edits, then unmounts the root. Parsing, focus and cleanup stay outside the timer. The report keeps the 12 warm-up pairs separate from the 24 measured pairs in `results-hydration-series-<engine>.json`.

This comparison reduces differences between browser processes and initial script execution. It represents repeated work with warm code. The six pages are independent of one another, while repetitions within a page can influence each other. The fresh-page results remain the measure of startup. Add `--smoke` to check both orders on one page without writing results.

After timing, the series creates a separate page per SDK. Each of the 500 original records exposes a counting getter for its title. The local renderer reads this field when validating and copying input. Captions read from the normalized copy. `initialWork` records original title reads and profiler update events at the first commit. Four real checkbox edits must then produce four update events. The extra pages and instrumentation stay outside all timers.

## Read the measurements

### Warm updates

Each of the 100-, 500- and 1,000-row tests uses five fresh pages, one per trial. The five roots, plus any optional builds, share a production React installation. Measurement starts after the subscriptions are in place. Each trial rotates the starting implementation and each batch changes the order. Five implementations occupy every position once per batch across the five trials. With one additional build, each implementation occupies five of the six positions for a particular batch.

After three warm-up batches, each implementation runs eight measured batches of 64 synthetic clicks, or 2,560 measured edits per size. The timer spans the entire batch to reduce the effect of coarse clocks. Each click yields one microtask and checks the changed checkbox and heading. Before and after each batch the runner checks every issue caption, all input identities and values, the open count and focus on the first checkbox. The sequence uses a stride of 41 across the other rows.

Each `timings.Issues500.Frame[trial][batch]` is the elapsed **microseconds per edit**. Take the median within each trial and then the median across trials. Other sizes and variants have the same shape. Divide a comparison median by Frame's median for a speed ratio. Use the full samples to check variability. The separate [single-edit runner](README.md) uses different timing boundaries.

### First mount and hydration

Each variant gets separate fresh pages for first mount and hydration on every trial. The host alternates which runs first. Node renders each implementation's own HTML using production `renderToString`. The hydration check keeps references to the parsed server inputs and heading, verifies identity after hydration and edits the result. A recoverable hydration error, console error, replaced input or incorrect result fails the run.

The `startup.Issues500.Frame` object holds five samples for each metric. The same pattern applies to the other boards.

| Field | Unit | Boundary |
| --- | --- | --- |
| `mountMs` | milliseconds | From starting the React root in an empty container to the parent layout effect after the initial commit. |
| `hydrateMs` | milliseconds | From calling `hydrateRoot` on parsed server HTML to the corresponding layout effect. |
| `heapBytes` | bytes | Change in used JavaScript heap between the two forced collections described below. |
| `beforeBytes`, `afterBytes` | bytes | Raw used JavaScript heap before and after first mount. |

The inputs and bundle are loaded before the timer starts. The timing excludes compilation, download, script evaluation, server rendering, HTML parsing, physical input and time to paint. These numbers describe React commit latency. End-to-end page loading needs a separate test.

Only Chromium provides the heap readings in this runner. The corresponding arrays are empty for other engines. The runner requests garbage collection through the Chrome DevTools Protocol and records `Runtime.getHeapUsage().usedSize` before first mount and again after passive effects have run. The difference estimates additional live JavaScript heap for the mounted tree. The value can include engine and bookkeeping noise. It excludes the initial bundle and input allocation, native DOM memory, GPU memory and other process costs. It does not measure peak allocation or establish whether memory leaks after unmount.

### Transfer size

`sizes.Frame` and its peers are standalone minified client mount bundles in **bytes after gzip level 9**. The bundles include React, React DOM and a minimal entry point. Frame also includes its widget styles. The TSX implementations use browser defaults. Timing probes, test data, server HTML and build tools are excluded. A production app that shares modules across screens will see different incremental costs.
