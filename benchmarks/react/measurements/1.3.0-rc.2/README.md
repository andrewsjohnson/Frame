# Frame 1.3 RC2 measurements

December 23, 2026 · Linux · Chromium 143.0.7499.0 · React 19.3.1 · React Compiler 1.0.0 · Node v24.24.0

These results come from a shared machine with variable load. The timing suites ran in sequence. Some compilation and behavioral tests ran concurrently. Each cell reports the median of trial medians, with five trials except for the six-round Direct experiment. Smaller is better. Bold identifies a minimum, with no claim of statistical significance. The browser interactions use synthetic events and omit painting, real network latency and physical input latency.

This is a private release candidate. The reference app and fixed board both render through production React. Only the [Direct experiment](#direct-counter) uses the experimental compiler flag. The [previous report](../1.3.0-rc.1/README.md) used an earlier preview as its reference. All RC1 numbers below came from new paired runs.

## Relay with 1,000 issues

[Raw samples](relay.json) · [Browser workflow](../../../../Relay/benchmark/workflow.mjs) · [Host code](../../../../Relay/main.tsx) · [Controller diagnostic](../../diagnose-relay.mjs)

Columns one through three share the updated host. They compare RC2, RC1 and hand-written React with memoized selectors. **Original app** runs RC1 with its original host. The latter comparison includes the effects of both host and SDK changes. All four use identical initial boards and checks, one warm-up cycle and three measured cycles per trial. Action times end after a microtask. Reply times end when the settled controls appear. The two intervals exclude provider validation, storage and network time. Do not add independent medians together.

| Interaction · ms | RC2 | RC1 | React | Original app |
| --- | ---: | ---: | ---: | ---: |
| Search | 102.00 | 110.90 | **70.60** | 123.70 |
| Clear search | 294.50 | 412.60 | 203.90 | **201.40** |
| Sort | 53.70 | 54.90 | **52.50** | 94.40 |
| Open issue | **113.30** | 207.20 | 114.90 | 210.50 |
| Edit title | 3.10 | 3.80 | **1.40** | 3.50 |
| Submit invalid title | 57.80 | 61.30 | **27.20** | 65.40 |
| Roll back | 173.50 | **149.00** | 306.70 | 297.00 |
| Submit edit | 64.60 | 50.00 | **26.50** | 85.20 |
| Confirm edit | 157.10 | **133.70** | 167.30 | 231.70 |
| Submit bulk edit | 88.80 | 77.00 | **58.80** | 314.90 |
| Confirm bulk edit | 33.70 | 31.90 | **19.50** | 194.10 |

### The two alerts from RC1

**Clear search** took 294.5 ms in RC2. The difference was -28.6% versus RC1 in the same host, +46.2% versus the original app and +44.4% versus the React controller. RC2 had a lower trial median in 3/5, 2/5 and 2/5 trials respectively.

**Confirm bulk edit** took 33.7 ms in RC2. The difference was +5.6% versus RC1 in the same host, -82.6% versus the original app and +72.8% versus the React controller. RC2 had a lower trial median in 3/5, 5/5 and 1/5 trials respectively.

Variation was large. The following trial medians in ms make the uncertainty visible. Recheck on quiet hardware before attributing the change to any one optimization.

| Interaction and build | 1 | 2 | 3 | 4 | 5 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Clear search · RC2 | 294.5 | 184.2 | 872.6 | 362.3 | 159.5 |
| Clear search · RC1 | 140.7 | 292.8 | 534.2 | 412.6 | 589.4 |
| Clear search · React | 400.2 | 171.2 | 203.9 | 448.7 | 137.0 |
| Clear search · Original app | 480.1 | 116.3 | 201.4 | 1,442.5 | 130.1 |
| Confirm bulk edit · RC2 | 91.0 | 33.7 | 27.4 | 105.6 | 15.9 |
| Confirm bulk edit · RC1 | 21.5 | 42.4 | 31.9 | 32.7 | 22.8 |
| Confirm bulk edit · React | 49.1 | 15.9 | 19.5 | 16.1 | 80.8 |
| Confirm bulk edit · Original app | 233.8 | 243.3 | 119.4 | 194.1 | 60.6 |

### Controller work and row identity

On an unchanged board the controller can now return from 109 matches to all 1,000 issues with **zero** new predicate or sort-key calls. The [diagnostic](../../diagnose-relay.mjs) compares every state and derived result with a separate mount that disables incremental collection evaluation. Reassigning the board evaluates only the 800 changed records. A success that echoes the proposed issues and advances the revision preserves the checked issue list. A malformed reply still rolls back.

The [separate DOM trace](dom.json) records row identity in a second run. Each inserted element count includes the new rows and their element descendants. It excludes text nodes and modifications inside retained rows. A move means an existing row was reattached within the list.

| RC2 step | Retained | Moved | Added | Removed | Inserted elements |
| --- | ---: | ---: | ---: | ---: | ---: |
| FR-11 · Search | 11 | 0 | 0 | 989 | 0 |
| FR-11 · Clear search | 11 | 0 | 989 | 0 | 15,725 |
| FR-11 · Sort | 1,000 | 999 | 0 | 0 | 0 |
| FR-11 · Submit bulk edit | 1,000 | 0 | 0 | 0 | 0 |
| FR-11 · Confirm bulk edit | 1,000 | 0 | 0 | 0 | 0 |
| fr-10 · Search | 109 | 0 | 0 | 891 | 0 |
| fr-10 · Clear search | 109 | 0 | 891 | 0 | 13,811 |
| fr-10 · Sort | 1,000 | 978 | 0 | 0 | 0 |
| fr-10 · Submit bulk edit | 1,000 | 0 | 0 | 0 | 0 |
| fr-10 · Confirm bulk edit | 1,000 | 0 | 0 | 0 | 0 |

The filtered view removes rows. Restoring a complete collection avoids repeated computations but still mounts the returning rows. Bulk confirmation keeps existing rows and clears selection in the updated host. The counts show what changed. They do not apportion elapsed time among JavaScript, DOM work and scheduling.

## Fixed issue board

[Raw samples](advanced.json) · [Implementations and timing boundaries](../../advanced.md) · [Frame source](../../Issues.frame)

Each warm update toggles one checkbox and checks the open count. All six versions share one page for each warm trial. Each receives three warm-up batches and eight timed batches of 64 edits. The per-row store manually updates a counter and notifies subscribers. The two compiler variants use React Compiler on the ordinary and memoized implementations. The RC2 renderer can place a key directly on a single row child and render a fixed control without an extra wrapper component.

### Warm edit in µs

| Rows | RC2 | RC1 | React.memo | React Compiler | Compiler + memo | Per-row store |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 100 | 215.62 | 211.72 | 250.78 | 2,453.12 | 782.81 | **175.78** |
| 500 | **93.75** | 99.22 | 503.13 | 2,444.53 | 458.59 | 159.38 |
| 1,000 | **58.59** | 63.28 | 732.03 | 4,828.12 | 999.22 | 299.22 |

Warm trials in which RC2 had a lower median than each comparison

| Rows | RC1 | React.memo | React Compiler | Compiler + memo | Per-row store |
| --- | ---: | ---: | ---: | ---: | ---: |
| 100 | 4/5 | 5/5 | 5/5 | 5/5 | 4/5 |
| 500 | 4/5 | 5/5 | 5/5 | 5/5 | 5/5 |
| 1,000 | 3/5 | 5/5 | 5/5 | 5/5 | 5/5 |

Each startup sample uses a fresh page. Mount and hydration measure the time to the first layout effect, excluding script download and parsing. Server output is specific to each variant. The hydration checks preserve original inputs. Heap figures are total JS heap after forced collection on a mounted page. They exclude native DOM memory.

### First mount in ms

| Rows | RC2 | RC1 | React.memo | React Compiler | Compiler + memo | Per-row store |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 100 | 37.10 | 37.60 | **17.20** | 46.40 | 93.10 | 98.50 |
| 500 | 173.10 | 287.50 | 86.70 | 88.00 | 208.40 | **54.70** |
| 1,000 | 112.10 | 92.20 | 127.20 | **53.10** | 71.50 | 190.50 |

### Hydration in ms

| Rows | RC2 | RC1 | React.memo | React Compiler | Compiler + memo | Per-row store |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 100 | 43.80 | 49.10 | **26.80** | 64.60 | 128.40 | 108.40 |
| 500 | 215.40 | 97.70 | **64.00** | 94.30 | 76.50 | 97.80 |
| 1,000 | 72.60 | 236.10 | 105.90 | **51.90** | 148.20 | 88.40 |

### Total used JS heap after GC in MiB

| Rows | RC2 | RC1 | React.memo | React Compiler | Compiler + memo | Per-row store |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 100 | 2.09 | 2.15 | 1.80 | **1.77** | 1.83 | 1.89 |
| 500 | 3.32 | 3.52 | 2.56 | **2.48** | 2.68 | 2.93 |
| 1,000 | 4.67 | 5.06 | 3.38 | **3.24** | 3.63 | 4.10 |

| Standalone bundle | RC2 | RC1 | React.memo | React Compiler | Compiler + memo | Per-row store |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Gzip · KiB | 75.11 | 74.98 | **67.50** | 67.98 | 67.91 | 67.67 |

## Direct counter

[Raw samples](direct.json) · [Counter](../../Counter.frame) · [Memoized React](../../MemoCounter.tsx) · [Compiler guide](../../../../frame/docs/direct.md)

The same Frame source is compiled with and without `--direct`. Memoized React uses `useMemo` to reuse the controls until the step changes. Each of six fresh pages rotates all three builds for six warm-up and 24 timed batches of 400 interactions per operation. The order of the click and slider tests alternates. Timed checks verify the displayed values. Minified JavaScript, gzip and Brotli include production React and React DOM in each standalone bundle. Frame ships widget styles. These results only cover this counter.

| Measure | Direct | Regular RC2 | Memoized React |
| --- | ---: | ---: | ---: |
| Click · µs | **15.81** | 17.75 | 23.44 |
| Slider · µs | **16.94** | 37.87 | 33.69 |
| Minified bytes | 224,561.00 | 238,278.00 | **222,605.00** |
| Gzip bytes | 69,828.00 | 75,467.00 | **69,074.00** |
| Brotli bytes | 60,125.00 | 65,184.00 | **59,539.00** |

The click result favored Direct in 6 of six rounds against memoized React and 6 of six against regular RC2.

The slider result favored Direct in 6 of six rounds against memoized React and 6 of six against regular RC2.

## Simple controls and optimistic saves

[Raw counters samples](counters.json) · 5 trials with 24 timed batches per implementation.

| Interaction · µs | RC2 | RC1 | React |
| --- | ---: | ---: | ---: |
| Counter | **22.13** | 24.37 | 32.13 |
| ChildCounter | **20.37** | 20.62 | 32.50 |
| ConditionalCounter | 20.75 | **20.50** | 32.62 |
| ToggleSeat | **26.62** | 29.00 | 45.25 |
| Quote | 88.12 | **79.75** | 140.00 |

The additional memoized counter took 27.87 µs. This run uses a separate harness and rotation from the Direct experiment.

[Raw saves samples](saves.json) · 5 trials with 8 timed batches per implementation.

| Interaction · µs | RC2 | RC1 | React |
| --- | ---: | ---: | ---: |
| Optimistic | 118.75 | **112.50** | 193.75 |
| Confirm | **25.00** | 62.50 | 525.00 |
| Rollback | **50.00** | 62.50 | 625.00 |

## Regression checks

The [budget report](budgets.json) contains 38 checks versus RC1 using the same current host, with 1 alerts. [Thresholds](../../budgets.mjs) were unchanged. For example, an interaction alert requires a median increase above both 20% and 5 µs, with slower samples in at least four of the five trials. Passing means no alert at that threshold. This does not establish equivalence or superiority.

| Workload | Unit | RC1 | RC2 | Change | Slower trials |
| --- | ---: | ---: | ---: | ---: | ---: |
| advanced · Issues500 | hydrateMs | 97.70 | 215.40 | +120.5% | 4 |

### Focused check of 500-row hydration

The initial 500-row check flagged a higher median in RC2. In the same run 100- and 1,000-row hydration had lower medians in RC2. Compare the five original samples below.

| Version · ms | 1 | 2 | 3 | 4 | 5 |
| --- | ---: | ---: | ---: | ---: | ---: |
| RC2 | 292.1 | 742.4 | 215.4 | 108.7 | 32.3 |
| RC1 | 55.8 | 239.3 | 97.7 | 44.0 | 289.3 |

A [separate follow-up](hydration-check.json) used 12 new pairs with byte-identical server HTML and alternated the start order. RC2 took 54.65 ms and RC1 took 129.75 ms by median. RC2 was slower in 3 of 12 pairs. This run adds evidence without changing the original threshold result. Repeat on a quiet host to resolve the alert.

| Pair · ms | First | RC2 | RC1 |
| --- | ---: | ---: | ---: |
| 1 | RC2 | 388.80 | 268.20 |
| 2 | RC1 | 186.80 | 212.60 |
| 3 | RC2 | 175.10 | 430.30 |
| 4 | RC1 | 47.70 | 311.30 |
| 5 | RC2 | 55.10 | 78.20 |
| 6 | RC1 | 396.10 | 278.80 |
| 7 | RC2 | 48.00 | 84.20 |
| 8 | RC1 | 48.80 | 57.80 |
| 9 | RC2 | 51.00 | 175.30 |
| 10 | RC1 | 54.20 | 70.00 |
| 11 | RC2 | 49.10 | 66.00 |
| 12 | RC1 | 241.80 | 48.80 |

## Reproduce

Use Node 24 and the locked dependencies. From the extracted archive root, run these commands on an otherwise idle host. The comparison loads executable code from the supplied trusted RC1 SDK and host.

```sh
mkdir -p baseline/rc1
tar -xzf baseline/frame-language-1.3.0-rc.1.tgz -C baseline/rc1 --strip-components=1
export FRAME_BASELINE="$PWD/baseline/rc1"
export RELAY_PREVIOUS_HOST="$PWD/baseline/RC1-host.tsx"
unset FRAME_ADVANCED_REFERENCE
(cd benchmarks/react && npm ci && npx playwright-core install chromium)
(cd Relay && npm ci && npm test && npm run profile && npm run trace && npm run bench)
cd benchmarks/react
node diagnose-relay.mjs
node advanced.mjs
node apps.mjs --saves
node run.mjs --require-win
node direct.mjs
node advanced.mjs --check-hydration
node budgets.mjs --suite advanced results-advanced-chromium.json
node budgets.mjs --suite saves results-saves-chromium.json
node budgets.mjs --suite controls results-chromium.json
node budgets.mjs --suite relay ../../Relay/results-relay-chromium.json
```

For a custom Chromium executable set `CHROME` and `RELAY_CHROME` to the same absolute path. Benchmark commands write fresh JSON outside this archive of recorded samples. See the [lab instructions](../../README.md) for offline use. The broader regression command also includes a separate checkout fixture and other list sizes. Those extra timing runs are outside this report.
