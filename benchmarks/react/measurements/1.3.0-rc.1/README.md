# Frame 1.3.0-rc.1 performance record

December 23, 2026 · Linux x86-64 · Chromium 143.0.7499.0 · Node 24.24.0 · production React 19.3.1 · React Compiler 1.0.0

This is a private candidate. Results cover a fixed board, a reference app, an optimistic form and simple controls. All use production React. For the paired SDK comparisons, **Preview** means Frame 1.2.1-rows.0 running the same current sources. These measurements do not compare against stable 1.2.0.

Each interaction cell is the median of five trial medians. The fastest median in each row is **bold**. Times measure scripted inputs and updates to the DOM, excluding physical input, network and painting. The machine was shared, and some build, SDK and browser checks overlapped with collection, including the Relay rerun. Load varied substantially. Treat these as exploratory results and repeat on an idle machine before making public speed claims.

## Fixed rows

[Source](../../Issues.frame) · [Memoized and plain React](../../Issues.tsx) · [Per-row subscriptions](../../SubscribedIssues.tsx) · [Method](../../advanced.md) · [Samples](advanced.json)

Each edit toggles one checkbox and updates the open count. Every implementation uses the same records. Each trial has three warm-up batches followed by eight measured batches of 64 edits, giving 2,560 measured edits per implementation per size. Each edit checks the changed checkbox and the heading. Full identity, focus and value checks run outside the batch timer. The compiler variants must report successful transforms and memo slots.

### Warm edit in µs

| Rows | Frame RC | React.memo | Compiler | Compiler + memo | Per-row store |
| --- | ---: | ---: | ---: | ---: | ---: |
| 100 | 144.53 | 199.22 | 840.62 | 153.91 | **128.91** |
| 500 | **66.41** | 430.47 | 2,564.06 | 409.38 | 206.25 |
| 1000 | **71.88** | 1,010.94 | 6,292.19 | 1,150.78 | 325.00 |

### Trials where Frame took less time

| Rows | React.memo | Compiler | Compiler + memo | Per-row store |
| --- | ---: | ---: | ---: | ---: |
| 100 | 5/5 | 5/5 | 5/5 | 4/5 |
| 500 | 5/5 | 5/5 | 5/5 | 5/5 |
| 1000 | 5/5 | 5/5 | 5/5 | 5/5 |

At 1,000 rows the Frame median was about 4.5 times as fast as the subscribed store and 14 times as fast as memoized rows. Those ratios divide the comparison median by Frame’s median. At 100 rows the store had the lower overall median, even though Frame was quicker in four individual trials. The wide spread makes the small-board ranking uncertain.

These lists never change order or membership. The live [filtered inbox](../../Inbox.frame) demonstrates a separate optimization. With 1,000 open issues and an empty search, changing one priority can reuse 999 previous predicate answers and 999 sort keys. The general renderer still scans the records and produces an immutable list. The [collection tests](../../../../frame/tests/collections13.test.mjs) compare results against full evaluation.

### First mount in ms

| Rows | Frame RC | React.memo | Compiler | Compiler + memo | Per-row store |
| --- | ---: | ---: | ---: | ---: | ---: |
| 100 | 52.50 | **23.30** | 34.50 | 31.00 | 25.70 |
| 500 | 120.10 | 60.60 | 152.30 | 42.90 | **39.00** |
| 1000 | 300.40 | 140.60 | 177.80 | 140.10 | **108.70** |

### Hydration in ms

| Rows | Frame RC | React.memo | Compiler | Compiler + memo | Per-row store |
| --- | ---: | ---: | ---: | ---: | ---: |
| 100 | 53.90 | 25.50 | **23.50** | 193.90 | 28.90 |
| 500 | 85.80 | 45.90 | **37.40** | 50.80 | 39.00 |
| 1000 | 160.80 | 117.00 | **77.00** | 154.00 | 185.60 |

### Total used JavaScript heap after GC in MiB

| Rows | Frame RC | React.memo | Compiler | Compiler + memo | Per-row store |
| --- | ---: | ---: | ---: | ---: | ---: |
| 100 | 2.15 | 1.80 | **1.77** | 1.83 | 1.89 |
| 500 | 3.53 | 2.56 | **2.48** | 2.68 | 2.93 |
| 1000 | 5.06 | 3.38 | **3.24** | 3.63 | 4.10 |

### Standalone JS including React, gzip KiB

| Board | Frame RC | React.memo | Compiler | Compiler + memo | Per-row store |
| --- | ---: | ---: | ---: | ---: | ---: |
| All sizes | 74.98 | **67.50** | 67.98 | 67.91 | 67.67 |

The first commit includes mounting a new root or attaching to parsed server HTML. Code and data are already loaded. Frame spends more time and memory setting up the board. At 1,000 rows it took 300.4 ms to mount versus 108.7 ms with subscriptions. The standalone Frame bundle also includes widget styles. The hand-written examples use browser defaults.

For heap size the table uses the absolute post-collection V8 reading, which includes the harness, records and loaded code. The raw before/after differences sometimes went negative on small boards. They are too noisy to isolate retained component memory. Native DOM allocations and peak memory are outside these readings.

## Relay with 1,000 issues, ms

[Real app and method](../../../../Relay/README.md#compare-1000-issues) · [React controller](../../../../Relay/benchmark/ReactRelay.tsx) · [Samples](relay.json)

All controllers share the current React UI, memoized rows and host. Each of the five trials uses fresh pages with one practice cycle and three measured workflows. Search, restoring the board and sorting affect the list. Opening, editing and saving an issue exercise the editor. The last operation reassigns all 1,000 issues. Selection happens outside the timer. Submission and delivery are measured separately, with storage, validation and lock waits outside the measured intervals. Timings are converted from µs to ms. The last column counts trials where Frame beat the hand-written React controller.

| Action | Frame RC | Preview | React | Wins vs React |
| --- | ---: | ---: | ---: | ---: |
| Search | 110.20 | 103.70 | **87.80** | 1/5 |
| Clear search | 300.20 | **183.50** | 302.80 | 3/5 |
| Change sort | 68.20 | 54.50 | **47.40** | 1/5 |
| Open | 127.60 | 120.00 | **113.90** | 2/5 |
| Edit | 3.00 | 2.70 | **1.30** | 1/5 |
| Submit invalid title | 51.80 | 64.10 | **27.20** | 1/5 |
| Roll back | **79.30** | 105.00 | 239.50 | 4/5 |
| Submit valid title | 57.30 | 59.90 | **26.20** | 0/5 |
| Confirm | 198.90 | 158.70 | **132.80** | 2/5 |
| Assign all | 132.40 | 94.60 | **58.80** | 0/5 |
| Confirm all | 113.40 | 87.30 | **59.10** | 1/5 |

The candidate had a lower median than hand-written React for rollback and clearing search. Clearing search was close, at 300.2 versus 302.8 ms. React had the lower median for the other nine actions. Against the preview, the candidate had lower medians on three actions. Each step has different costs. Adding independent medians would misrepresent the duration of a complete workflow.

### Why we reran Relay

The [first run](relay-before.json) used the same SDK and passed all filters, including the sort order, into the matching predicate. Hand-written React had the lower median in 9 of 11 actions. Changing the order alone reran 1,000 predicates. The [previous source patch](relay-before.patch) restores the earlier controller, model and host in a disposable copy, applied from the source root with `git apply`. This first run is preserved for inspection. Different host load makes cross-run timing differences unreliable.

The current controller separates the criteria and the ordering. It also normalizes the query once, skips string construction for an empty query and reuses the filtered list on sort changes. In Relay, run `npm run profile` to compare every derived value against the full evaluator on a 1,000-issue board. The [deterministic check](../../../../Relay/benchmark/profile.mjs) verifies zero filter calls on a pure sort change, one filter and one key on a single priority edit, and all 1,000 filters on an actual query change. Sorting and rendering can still take time. An intermediate run failed the focus assertion after a title rejection in the React controller. The shared editor used an animation callback that could run before the input remounted. The host now restores focus in the layout effect when the pending state clears. That work can therefore fall inside the rollback interval for all controllers. The incomplete run was discarded. The table and the offline lab use the new five-trial run, with the same focus checks and updated host for every controller.

## Optimistic form, µs

[Frame form](../../../../frame/docs/Save.frame) · [React form](../../Save.tsx) · [Samples](saves.json)

The smaller form isolates the pending state, a successful reply and rollback after refusal. The runner checks pending controls, the saved title, draft, input identity and typed error message. These results apply to the simple status widgets eligible for direct updates. Each trial has eight measured batches of eight submissions split evenly between confirmation and rejection.

| Action | Frame RC | Preview | React | Wins vs React |
| --- | ---: | ---: | ---: | ---: |
| Start saving | **93.75** | 518.75 | 462.50 | 4/5 |
| Confirm | **25.00** | 125.00 | 375.00 | 5/5 |
| Roll back | **25.00** | 112.50 | 387.50 | 5/5 |

## Simple controls, µs

[Runner](../../run.mjs) · [Samples](counters.json)

Each trial has 24 measured batches of 400 interactions per variant. React in the table is the ordinary hand-written implementation. A memoized baseline is also available for the simple counter. The raw data includes the forced general renderer where applicable.

| Action | Frame RC | Preview | React | Wins vs React |
| --- | ---: | ---: | ---: | ---: |
| Counter | 27.88 | **27.37** | 45.00 | 5/5 |
| ChildCounter | 38.00 | **34.00** | 46.63 | 5/5 |
| ConditionalCounter | **30.00** | 44.25 | 46.75 | 5/5 |
| ToggleSeat | 44.75 | **37.75** | 78.37 | 5/5 |
| Quote | 43.00 | **42.87** | 86.37 | 5/5 |

The memoized counter median was 32.87 µs. Frame had the lower median against ordinary React in each trial of all five tests. Against the preview the conditional counter improved by about 32%, but alternating seat changes took 18.5% longer and were slower in four of five trials. That is close to the 20% budget threshold and deserves a controlled repeat.

## Automated review

The [budget check](../../README.md#check-a-candidate-for-regressions) flagged the following comparisons against the preview. A flag requires investigation on a controlled host before promoting this build.

| Relay action | Preview | Candidate | Increase | Slower trials |
| --- | ---: | ---: | ---: | ---: |
| Clear search | 183.5 ms | 300.2 ms | 63.6% | 4 of 5 |
| Confirm bulk edit | 87.3 ms | 113.4 ms | 29.9% | 5 of 5 |

To inspect the work behind these two alerts, run `node diagnose-relay.mjs` in the benchmark directory. The [controller diagnostic](../../diagnose-relay.mjs) compares every result with a second mount that has incremental lists disabled. It isolates the evaluator and does not time any DOM operations.

- Clearing `fr-10` expands 109 matches back to 1,000 issues. All 1,000 predicates run and the 891 returning issues need sort keys. The next step is to measure how much time goes into creating and inserting those rows.
- Reassigning the board evaluates the 800 records whose owner changes. When the host returns an equivalent list and a new revision, only the busy state recomputes. No filter or sort callback runs at confirmation. Measure reply validation, list comparison and the React selection controls separately before attributing that delay to one of them.

These alerts remain open. The paired checks for the five controls and the smaller optimistic form passed. This build remains a release candidate.

These archives establish the first advanced baseline. They do not include a matched previous advanced report or new full checkout and two-SDK fixed-row timings. The complete local regression command includes checkout and the two-SDK rows. The advanced budget comparison also requires a matched reference run from the same machine.

## Reproduce

Use the source archive with the enclosed preview tarball, Node 24 and the pinned package locks. From the archive root run these commands. Use a fresh directory for the trusted reference SDK.

```sh
mkdir -p baseline/preview
tar -xzf baseline/frame-language-1.2.1-rows.0.tgz -C baseline/preview --strip-components=1
export FRAME_BASELINE="$PWD/baseline/preview"
(cd Relay && npm ci)
cd benchmarks/react
npm ci
npx playwright-core install chromium
npm test
npm run advanced
npm run saves
(cd ../../Relay && npm run bench)
npm run gate
npm run lab -- /tmp/Frame-Performance-Lab.html
npm run test:lab
```

Set both `CHROME` and `RELAY_CHROME` to run a particular Chromium executable. Fresh results go to local JSON files. The lab embeds this archived set, so a local run never overwrites the recorded comparison. Use the [benchmark guide](../../README.md) to check a new build and the [profiling guide](../../../../frame/docs/profiling.md) to inspect an individual update.
