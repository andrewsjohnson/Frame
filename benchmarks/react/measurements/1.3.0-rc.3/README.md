# Frame 1.3 RC3 measurements

December 23, 2026 · Linux · Chromium 143.0.7499.0 · React 19.3.1 · React Compiler 1.0.0 · Node v24.24.0

These results come from a shared machine with variable load. The main timing suites ran in sequence. Some compilation and behavioral tests ran concurrently. Main results are medians of five trial medians. Separate diagnostics and the six-round Direct experiment give their own sample counts. Smaller is better. Bold identifies a minimum, with no claim of statistical significance. The tests use synthetic events. The frame-callback timer includes scheduling delays. None of the timers measure screen presentation, real network latency or physical input latency.

This is a private release candidate. The reference app and fixed board both render through production React. Only the [Direct experiment](#direct-counter) uses the experimental compiler flag. The [previous report](../1.3.0-rc.2/README.md) compared RC2 with RC1. All comparisons with RC2 here use new paired runs.

## What changed

- **Clearing search improved most.** The 1,000-issue board restored in 39.5 ms through layout, down from 526.8 ms in the original app. All five trials favored the new host. With 11 matches showing, keeping the other rows mounted cost about 5.1 MiB of additional JavaScript heap, plus native DOM memory.
- **Typing a query has a mixed result.** Through layout, the median fell from 143.8 to 84.9 ms. Through two animation callbacks, the median rose from 194.1 to 223.3 ms. This run does not establish lower input-to-display latency.
- **Hydration does less work.** The 500-row browser check counted 500 initial title reads instead of 1,000 and no extra update. Repeated hydration was faster in 17 of 24 pairs. First-load results varied by size and start order.
- **Three timing alerts remain.** Submitting an edit, confirming it and submitting a bulk edit exceeded the thresholds versus a byte-identical browser page. All other 35 checks stayed within budget. Repeat these comparisons on quieter hardware before promoting the candidate.

## Relay with 1,000 issues

[Raw samples](relay.json) · [Browser workflow](../../../../Relay/benchmark/workflow.mjs) · [Host code](../../../../Relay/main.tsx) · [Controller diagnostic](../../diagnose-relay.mjs)

Columns one through three share the updated host. They compare RC3, RC2 and hand-written React with memoized selectors. **Original app** runs RC2 with its original host and original stylesheet. The original app column is the end-to-end comparison against the earlier release. All four use identical initial boards and checks, one warm-up cycle and three measured cycles per trial. Action times end after a microtask. Reply times end when the settled controls appear. The two intervals exclude provider validation, storage and network time. Do not add independent medians together.

| Interaction · ms | RC3 | RC2 | React | Original app |
| --- | ---: | ---: | ---: | ---: |
| Search | 31.70 | 33.30 | **6.50** | 143.10 |
| Clear search | 9.10 | **4.40** | 7.80 | 186.40 |
| Sort | **26.90** | 89.60 | 27.60 | 66.20 |
| Open issue | 163.00 | **43.60** | 49.80 | 160.90 |
| Edit title | 11.70 | 1.90 | **1.20** | 2.90 |
| Submit invalid title | 103.60 | 46.90 | **15.10** | 76.50 |
| Roll back | 94.90 | 98.70 | **59.40** | 183.60 |
| Submit edit | 151.70 | 98.60 | **12.70** | 51.80 |
| Confirm edit | 219.80 | **83.60** | 124.30 | 136.00 |
| Submit bulk edit | 258.10 | 145.60 | **70.10** | 160.00 |
| Confirm bulk edit | 26.70 | 30.20 | 59.10 | **16.60** |

The first two columns used byte-identical browser documents. Their host, stylesheet and compiled controller match. Variation between these two copies is a noise control. Attribute any sustained search improvements over the original app to the Relay host. The fixed-board test below exercises a different renderer and has distinct compiled output.

### Browser layout and scheduling

A second clock starts with the same input event and ends after a synchronous layout read. Pending layout is flushed before the event. These numbers include the action. They exclude paint and do not estimate keystroke-to-screen latency.

| Including layout · ms | RC3 | RC2 | React | Original app |
| --- | ---: | ---: | ---: | ---: |
| Search | 84.90 | 57.90 | **23.60** | 143.80 |
| Clear search | 39.50 | **19.70** | 40.50 | 526.80 |

A third clock extends the same measurement through two animation frame callbacks. It allows the engine a rendering opportunity for visible content and includes frame scheduling delays. It cannot determine when the display presented a pixel.

| Through two frame callbacks · ms | RC3 | RC2 | React | Original app |
| --- | ---: | ---: | ---: | ---: |
| Search | 223.30 | **147.00** | 208.10 | 194.10 |
| Clear search | 90.70 | **74.40** | 154.80 | 675.10 |

| Against the original app | Median change | Trials favoring RC3 |
| --- | ---: | ---: |
| Search after one microtask | -77.8% | 5/5 |
| Search with layout | -41.0% | 4/5 |
| Search through two callbacks | +15.0% | 3/5 |
| Clear search after one microtask | -95.1% | 5/5 |
| Clear search with layout | -92.5% | 5/5 |
| Clear search through two callbacks | -86.6% | 5/5 |

These are the five layout-inclusive trial medians. The new host also works with the previous SDK and the React controller. A speedup over the old app is not evidence of a compiler speedup.

| Interaction and build · ms | 1 | 2 | 3 | 4 | 5 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Search · RC3 | 84.9 | 106.2 | 33.0 | 144.2 | 35.2 |
| Search · RC2 | 38.3 | 36.4 | 57.9 | 64.0 | 92.3 |
| Search · React | 16.5 | 154.3 | 20.0 | 29.0 | 23.6 |
| Search · Original app | 84.7 | 143.8 | 100.5 | 263.8 | 380.0 |
| Clear search · RC3 | 25.7 | 39.5 | 20.1 | 103.7 | 42.0 |
| Clear search · RC2 | 18.6 | 17.5 | 19.7 | 28.2 | 98.1 |
| Clear search · React | 23.3 | 78.7 | 18.8 | 40.5 | 70.5 |
| Clear search · Original app | 526.8 | 307.7 | 277.6 | 2,254.6 | 3,223.0 |

### Why the host changed twice

The [first implementation](relay-retained.json) kept all rows mounted. Its update timer missed the cost of laying out restored rows. Here are the five-trial medians from that earlier comparison, with its own paired RC2 measurements. The [earlier memory snapshots](memory-retained.json) are also available.

| Earlier test · ms | Retained rows | RC2 with new host | React | Original app |
| --- | ---: | ---: | ---: | ---: |
| Search · action | 39.20 | 46.30 | **7.30** | 145.30 |
| Clear search · action | 10.20 | **5.00** | 5.10 | 245.20 |
| Search · with layout | 319.50 | 129.90 | **74.20** | 149.90 |
| Clear search · with layout | 652.90 | 686.50 | **362.80** | 535.70 |

The earlier comparison also crossed the same-host thresholds for clearing search, sorting and confirming an edit. The two SDKs emit identical Relay controller modules. The first pass ran alongside several other checks on a busy host. Avoid attributing between-run timing differences to a single change.

The final wide layout uses CSS content-visibility with a fallback size matching the desktop row. Browsers can skip offscreen row contents. The 55-pixel outer height includes the border. At 820 CSS pixels and below, the app keeps natural heights for wrapping titles. Keyboard tests jump from the first row to the last and back and check the scroll range. All three active hosts use this CSS. Compare them with the original app column within the same run.

### Controller work and row identity

On an unchanged board the controller can return from 109 matches to all 1,000 issues with **zero** new predicate or sort-key calls. The [diagnostic](../../diagnose-relay.mjs) compares every state and derived result with a separate mount that disables incremental collection evaluation. Reassigning the board evaluates only the 800 changed records. A success that echoes the proposed issues and advances the revision preserves the checked issue list. A malformed reply still rolls back.

The [separate DOM trace](dom.json) records row identity in a second run. Each inserted element count includes the new rows and their element descendants. It excludes text nodes and modifications inside retained rows. A move means an existing row was reattached within the list.

| Step | Visible | Retained | Added | Removed | Inserted elements |
| --- | ---: | ---: | ---: | ---: | ---: |
| RC3 · FR-11 · Search | 11 | 1,000 | 0 | 0 | 0 |
| RC3 · FR-11 · Clear search | 1,000 | 1,000 | 0 | 0 | 0 |
| RC3 · fr-10 · Search | 109 | 1,000 | 0 | 0 | 0 |
| RC3 · fr-10 · Clear search | 1,000 | 1,000 | 0 | 0 | 0 |
| Original app · FR-11 · Search | 11 | 11 | 0 | 989 | 0 |
| Original app · FR-11 · Clear search | 1,000 | 11 | 989 | 0 | 15,725 |
| Original app · fr-10 · Search | 109 | 109 | 0 | 891 | 0 |
| Original app · fr-10 · Clear search | 1,000 | 109 | 891 | 0 | 13,811 |

Relay keeps at most one full list per board and sort order. It toggles the hidden attribute before paint and restricts shortcuts, focus and selection to visible results. A new issue list or sort order invalidates that cache. On an initially filtered board, the host creates only the matching rows. The generic Frame list renderer has no requirement to retain hidden content.

### What does retaining rows cost?

The [separate Chromium run](memory.json) took a snapshot of the same board at four stages, on three fresh pages per build. Each cell reports a median. After two animation frames the runner counts connected elements inside the issue fieldset, requests garbage collection and samples used JavaScript heap for the page. This includes instrumentation and React. Native DOM allocations, images and graphics buffers are outside this heap metric. Connected element counts cannot be converted directly to memory usage.

| Stage | RC3 elements | Original elements | RC3 heap · MiB | Original heap · MiB |
| --- | ---: | ---: | ---: | ---: |
| All issues | 15,901 | 15,901 | 7.72 | 7.71 |
| 11 matches | 15,901 | 176 | 8.80 | 3.72 |
| Cleared | 15,901 | 15,901 | 8.85 | 8.88 |
| 11 matches again | 15,901 | 176 | 8.91 | 3.91 |

Relay caps the whole board at 1,000 issues. Longer lists or memory-constrained devices need a separate evaluation.

## Fixed issue board

[Raw samples](advanced.json) · [Implementations and timing boundaries](../../advanced.md) · [Frame source](../../Issues.frame)

Each warm update toggles one checkbox and checks the open count. All six versions share one page for each warm trial. Each receives three warm-up batches and eight timed batches of 64 edits. The per-row store manually updates a counter and notifies subscribers. The two compiler variants use React Compiler on the ordinary and memoized implementations. RC3 skips a duplicate props pass during the initial commit. It can also omit refs for immutable row captions and reuse static style attributes during a render. A [500-record regression test](../../../../frame/tests/local-rows.test.mjs) checks one validation per record, zero synthetic update events and correct writes through other loops.

### Warm edit in µs

| Rows | RC3 | RC2 | React.memo | React Compiler | Compiler + memo | Per-row store |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 100 | **80.47** | 119.53 | 195.31 | 945.31 | 263.28 | 228.91 |
| 500 | **51.56** | 53.12 | 311.72 | 2,198.44 | 920.31 | 451.56 |
| 1,000 | **64.84** | 78.13 | 828.13 | 4,921.09 | 821.09 | 363.28 |

Warm trials in which RC3 had a lower median than each comparison

| Rows | RC2 | React.memo | React Compiler | Compiler + memo | Per-row store |
| --- | ---: | ---: | ---: | ---: | ---: |
| 100 | 3/5 | 5/5 | 5/5 | 5/5 | 4/5 |
| 500 | 5/5 | 5/5 | 5/5 | 5/5 | 5/5 |
| 1,000 | 4/5 | 5/5 | 5/5 | 5/5 | 5/5 |

Each startup sample uses a fresh page. Mount and hydration measure the time to the first layout effect, excluding script download and parsing. Server output is specific to each variant. The hydration checks preserve original inputs. Heap figures are total JS heap after forced collection on a mounted page. They exclude native DOM memory.

### First mount in ms

| Rows | RC3 | RC2 | React.memo | React Compiler | Compiler + memo | Per-row store |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 100 | 37.40 | 163.80 | 43.40 | 105.90 | 32.20 | **19.80** |
| 500 | 62.00 | 92.70 | 46.20 | 113.20 | 60.10 | **45.40** |
| 1,000 | 133.40 | 499.10 | 51.30 | **45.90** | 212.70 | 95.00 |

### Hydration in ms

| Rows | RC3 | RC2 | React.memo | React Compiler | Compiler + memo | Per-row store |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 100 | 125.30 | 69.00 | **20.20** | 122.40 | 23.00 | 70.00 |
| 500 | 82.30 | 255.90 | 43.30 | 132.70 | **34.20** | 34.30 |
| 1,000 | 385.50 | 89.20 | 89.00 | 225.30 | **52.50** | 229.90 |

### Total used JS heap after GC in MiB

| Rows | RC3 | RC2 | React.memo | React Compiler | Compiler + memo | Per-row store |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 100 | 2.04 | 2.09 | 1.80 | **1.77** | 1.83 | 1.89 |
| 500 | 3.12 | 3.32 | 2.56 | **2.48** | 2.68 | 2.93 |
| 1,000 | 4.29 | 4.67 | 3.38 | **3.24** | 3.63 | 4.09 |

| Standalone bundle | RC3 | RC2 | React.memo | React Compiler | Compiler + memo | Per-row store |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Gzip · KiB | 75.25 | 75.11 | **67.50** | 67.98 | 67.91 | 67.67 |

### Focused hydration checks

The first five trials produced lower median hydration time at 500 rows and higher medians at 100 and 1,000. We used the same fresh-page protocol at all sizes. See the [100-row samples](hydration-check-100.json) and [1,000-row samples](hydration-check-1000.json) alongside the 500-row checks.

The main suite uses five fresh pages for each build and board size. The following are the individual samples underlying the 500-row medians.

| Version · ms | 1 | 2 | 3 | 4 | 5 |
| --- | ---: | ---: | ---: | ---: | ---: |
| RC3 | 95.2 | 82.3 | 51.5 | 224.7 | 55.9 |
| RC2 | 260.6 | 89.8 | 100.4 | 255.9 | 478.0 |

Two [diagnostics](../../advanced.md#repeat-just-the-500-row-hydration-comparison) require byte-identical server HTML and focus the first checkbox before calling React. The harness checks that focus, the heading and all original inputs survive hydration and that four subsequent edits update the right rows and count. Wall time measures the first commit. Renderer CPU time comes from the thread timestamps of the Chromium User Timing marks. It counts other main-thread tasks during that interval as well.

The [500-row fresh-page check](hydration-check.json) uses 12 pairs, as do the two other sizes. The [repeated check](hydration-series.json) uses six new pages and one shared React instance per page. It records two warm-up pairs per page separately, then four measured pairs, each with fresh markup and a fresh root. Orders alternate. The repeated check measures warm code. Only the fresh-page measurements address first load.

The extra untimed browser check uses the same production components and counts reads of the original title field during validation. Both builds then process four edits. These counts are independent of elapsed time.

| Build | Title reads for 500 rows | Updates before first edit | Updates for four edits |
| --- | ---: | ---: | ---: |
| RC3 | 500 | 0 | 4 |
| RC2 | 1000 | 1 | 4 |

| Test · ms | RC3 | RC2 | RC3 slower | Paired difference | RC3 first | RC2 first |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 100 fresh · wall | 72.25 | 59.40 | 4/12 | -4.90 | -4.90 | -9.50 |
| 100 fresh · CPU | 67.18 | 53.19 | 4/12 | -7.08 | -5.76 | -7.95 |
| 500 fresh · wall | 103.75 | 77.65 | 6/12 | +13.80 | -12.80 | +44.75 |
| 500 fresh · CPU | 51.24 | 57.85 | 5/12 | -6.81 | -13.12 | +55.06 |
| 1,000 fresh · wall | 274.00 | 348.65 | 5/12 | -57.35 | -57.35 | -13.05 |
| 1,000 fresh · CPU | 226.44 | 332.32 | 6/12 | -70.03 | -70.03 | -34.98 |
| 500 repeated · wall | 16.65 | 27.25 | 7/24 | -6.85 | -4.70 | -16.55 |
| 500 repeated · CPU | 15.73 | 18.38 | 7/24 | -6.17 | -4.97 | -6.44 |

The last three columns are medians of within-pair differences in milliseconds (RC3 minus RC2), overall and grouped by which build started first. Positive values mean RC3 took longer. In the 12-pair checks, RC3 finished sooner in 8 pairs at 100 rows, 6 at 500 and 7 at 1,000. At 500 rows the direction of the median difference changed with start order. Removing duplicate work is verified. A consistent first-load time improvement remains unproven. Recheck on a quiet machine before promotion. None of these extra measurements replace the original budget checks.

| 500-row pair | First | RC3 wall · ms | RC2 wall · ms | RC3 CPU · ms | RC2 CPU · ms |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1 | RC3 | 51.70 | 64.20 | 42.23 | 52.88 |
| 2 | RC2 | 302.10 | 75.80 | 276.33 | 64.45 |
| 3 | RC3 | 66.40 | 79.50 | 38.86 | 53.64 |
| 4 | RC2 | 376.90 | 74.90 | 338.19 | 67.87 |
| 5 | RC3 | 55.90 | 436.30 | 50.98 | 424.05 |
| 6 | RC2 | 89.90 | 53.20 | 51.50 | 44.94 |
| 7 | RC3 | 42.30 | 50.80 | 38.89 | 41.86 |
| 8 | RC2 | 118.80 | 66.00 | 110.11 | 59.63 |
| 9 | RC3 | 158.90 | 86.90 | 49.15 | 60.59 |
| 10 | RC2 | 47.00 | 87.20 | 39.79 | 56.08 |
| 11 | RC3 | 254.30 | 423.00 | 212.18 | 393.23 |
| 12 | RC2 | 117.60 | 81.50 | 103.60 | 43.96 |

## Direct counter

[Raw samples](direct.json) · [Counter](../../Counter.frame) · [Memoized React](../../MemoCounter.tsx) · [Compiler guide](../../../../frame/docs/direct.md)

The same Frame source is compiled with and without `--direct`. Memoized React uses `useMemo` to reuse the controls until the step changes. Each of six fresh pages rotates all three builds for six warm-up and 24 timed batches of 400 interactions per operation. The order of the click and slider tests alternates. Timed checks verify the displayed values. Minified JavaScript, gzip and Brotli include production React and React DOM in each standalone bundle. Frame ships widget styles. These results only cover this counter.

| Measure | Direct | Regular RC3 | Memoized React |
| --- | ---: | ---: | ---: |
| Click · µs | **15.75** | 19.13 | 24.94 |
| Slider · µs | **17.88** | 29.37 | 30.31 |
| Minified bytes | 224,561.00 | 238,614.00 | **222,605.00** |
| Gzip bytes | 69,828.00 | 75,579.00 | **69,074.00** |
| Brotli bytes | 60,125.00 | 65,381.00 | **59,539.00** |

The click result favored Direct in 6 of six rounds against memoized React and 6 of six against regular RC3.

The slider result favored Direct in 6 of six rounds against memoized React and 6 of six against regular RC3.

## Simple controls and optimistic saves

[Raw control samples](counters.json) · 5 trials with 24 timed batches per implementation.

| Interaction · µs | RC3 | RC2 | React |
| --- | ---: | ---: | ---: |
| Counter | **113.50** | 116.37 | 163.50 |
| ChildCounter | **23.63** | 24.38 | 33.75 |
| ConditionalCounter | **30.62** | 35.00 | 52.50 |
| ToggleSeat | 52.25 | **29.38** | 126.88 |
| Quote | **26.50** | 29.38 | 50.12 |

The additional memoized counter took 134.50 µs. This run uses a separate harness and rotation from the Direct experiment.

[Raw save samples](saves.json) · 5 trials with 8 timed batches per implementation.

| Interaction · µs | RC3 | RC2 | React |
| --- | ---: | ---: | ---: |
| Optimistic | **306.25** | 312.50 | 1,281.25 |
| Confirm | 75.00 | **62.50** | 3,550.00 |
| Rollback | **75.00** | 87.50 | 2,012.50 |

## Regression checks

The [budget report](budgets.json) contains 38 checks versus RC2 using the same current host, with 3 alerts. [Thresholds](../../budgets.mjs) were unchanged. For example, an interaction alert requires a median increase above both 20% and 5 µs, with slower samples in at least four of the five trials. Passing means no alert at that threshold. This does not establish equivalence or superiority.

| Workload | Unit | RC2 | RC3 | Change | Slower trials |
| --- | ---: | ---: | ---: | ---: | ---: |
| relay · Save | editUs | 98,600.00 | 151,700.00 | +53.9% | 4 |
| relay · Confirm | editUs | 83,600.00 | 219,800.00 | +162.9% | 4 |
| relay · Bulk | editUs | 145,600.00 | 258,100.00 | +77.3% | 4 |

The three alerts compare independently executed copies of the same browser document. The [timing data](relay.json), [DOM trace](dom.json) and [heap observations](memory.json) all record the same document hashes. The Relay budget command returns a nonzero status on this sample. Keep the alerts visible and recheck on a quiet machine. The comparison does not isolate a cause for the delays.

## Reproduce

Use Node 24 and the locked dependencies. From the extracted archive root, run these commands on an otherwise idle host. The comparison loads executable code from the supplied trusted RC2 SDK and host.

```sh
mkdir -p baseline/rc2
tar -xzf baseline/frame-language-1.3.0-rc.2.tgz -C baseline/rc2 --strip-components=1
export FRAME_BASELINE="$PWD/baseline/rc2"
export RELAY_PREVIOUS_HOST="$PWD/baseline/RC2-host.tsx"
export RELAY_PREVIOUS_CSS="$PWD/baseline/RC2-relay.css"
unset FRAME_ADVANCED_REFERENCE
(cd benchmarks/react && npm ci && npx playwright-core install chromium)
(cd Relay && npm ci && npm test && npm run profile && npm run test:search && npm run trace && npm run memory && npm run bench)
cd benchmarks/react
node diagnose-relay.mjs
node advanced.mjs
node apps.mjs --saves
node run.mjs --require-win
node direct.mjs
node advanced.mjs --check-hydration
node advanced.mjs --check-hydration-sizes
node advanced.mjs --hydration-series
node budgets.mjs --suite advanced results-advanced-chromium.json
node budgets.mjs --suite saves results-saves-chromium.json
node budgets.mjs --suite controls results-chromium.json
node budgets.mjs --suite relay ../../Relay/results-relay-chromium.json
```

For a custom Chromium executable set `CHROME` and `RELAY_CHROME` to the same absolute path. Benchmark commands write fresh JSON outside this archive of recorded samples. See the [lab instructions](../../README.md) for offline use. The broader regression command also includes a separate checkout fixture and other list sizes. Those extra timing runs are outside this report.
