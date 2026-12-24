# Frame 1.3 RC3 follow-up

December 23, 2026 · Linux · Chromium 143.0.7499.0 · React 19.3.1 · Node v24.24.0

The **38 original checks passed** on the new run. The [initial report](../README.md) and [three original alerts](../budgets.json) remain unchanged. This verification changes the benchmark tools and tests. The SDK, reference app code and all thresholds are unchanged.

## Relay

The first question was whether an identical build could reproduce the original Save, Confirm and Bulk alerts. The second was whether the actual app had slowed down since RC2. Those comparisons have different baselines.

- **Control** uses RC2’s compiler with the current host. The browser document has the same SHA-256 as the RC3 page, including the generated controller and CSS. A flag here calls for a measurement investigation.
- **RC2 app** uses the RC2 compiler, original host and original CSS. The verifier checks the four document hashes and both original file hashes against the initial experiment before interpreting the results.

The [primary run](relay.json) used the existing workflow. A [second run](relay-reversed.json) reversed page creation and workflow order. Each run has five trials, one warm-up and three measured cycles per trial. Times below are medians of trial medians in milliseconds. Smaller values are better. Each group of three columns uses one run.

| Interaction | RC3 | Control | RC2 app | Reversed RC3 | Reversed control | Reversed RC2 app |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Submit edit | 23.8 | 25.3 | 32.8 | 25.3 | 21.5 | 30.7 |
| Confirm edit | 43.2 | 43.9 | 88.2 | 43.6 | 45.6 | 124.2 |
| Submit bulk edit | 46.3 | 51.6 | 53.1 | 56.4 | 48.2 | 53.1 |
| Confirm bulk edit | 13.2 | 13.4 | 14.0 | 15.9 | 14.0 | 16.4 |
| Roll back | 26.5 | 31.6 | 56.9 | 29.6 | 18.6 | 66.1 |
| Clear search | 3.8 | 3.8 | 64.7 | 5.0 | 3.9 | 63.8 |
| Search | 13.7 | 14.0 | 48.9 | 12.9 | 17.5 | 49.7 |
| Search with layout | 27.3 | 26.8 | 49.4 | 26.3 | 33.0 | 50.4 |
| Search through two callbacks | 60.7 | 53.0 | 72.7 | 41.3 | 52.9 | 80.4 |
| Clear with layout | 16.8 | 20.0 | 216.4 | 18.3 | 16.3 | 225.3 |
| Clear through two callbacks | 55.3 | 62.2 | 316.1 | 56.7 | 47.0 | 344.7 |

All 11 interactions stayed within budget against the original app in both runs. The Save, Confirm and Bulk alerts did not repeat in either control. Bulk submission was 3.3 ms slower than the original app on the reversed run, within budget. Search and clear were faster through layout and through two callbacks in both runs. The [original run](../README.md) showed a slower median through two callbacks on search. A lower delay on every machine remains unproven.

**Two control alerts remain in the reversed sample.** Clearing search took 5.0 ms versus 3.9 ms, and rollback took 29.6 ms versus 18.6 ms. Both ran slower in four of five trials. Those alerts compare independent runs of the exact same page. The same operations were faster than the original RC2 app in both runs.

A [third experiment](relay-control-pairs.json) isolated the two identical pages in five pairs of fresh trials. Each pair exchanged the page assignments while keeping workflow rotation fixed. Each label therefore occupied each position once per pair. We averaged corresponding cycle measurements within a pair, then used the standard thresholds on five trial medians. All 11 matched checks stayed within budget. Clear measured 4.75 versus 4.95 ms and rollback measured 30.20 versus 31.05 ms. The first page was slower for clear in six of ten trials and for rollback in four of ten. There is no consistent evidence that one page position caused the delays. This additional experiment leaves the reversed sample and its two alerts intact.

Search starts with the input event. Layout adds a synchronous layout read. The last clock extends that measurement through two animation callbacks, including scheduler delays. It does not tell us when pixels reached a display. The workload uses synthetic events and local data. There is no network round trip in these timings. Keeping the 1,000 rows mounted still has the [measured memory cost](../README.md#relay-with-1000-issues).

## Fresh-page hydration

Each size has **48 new pairs**, split equally by which compiler ran first. Each measurement gets a fresh browser page and identical server HTML, including focus on the same input before hydration. The clock runs from hydrateRoot through the first layout effect. This excludes downloading, parsing the HTML and evaluating the bundle. A fresh page uses a running browser process.

| Rows | RC3 median | RC2 median | Paired change | RC3 faster | RC3 first | RC2 first | CPU change |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| [100](hydration-cold-100.json) | 24.35 | 26.35 | −2.05 | 27/48 | +0.65 | −3.40 | −1.88 |
| [500](hydration-cold-500.json) | 39.15 | 44.15 | −4.10 | 33/48 | −4.85 | −4.10 | −4.09 |
| [1,000](hydration-cold-1000.json) | 48.35 | 55.70 | −7.15 | 35/48 | −8.75 | −4.90 | −6.02 |

All times are milliseconds. Changes are medians of within-pair differences, RC3 minus RC2. The order columns split those pairs by the first build measured. The CPU column uses timestamps from the renderer thread over the same interval.

At 500 and 1,000 rows, both orders favored RC3. At 100 rows the direction depends on the order, so there is no clear small-board advantage. To check sensitivity to a fixed first-page penalty, average the two differences in each adjacent pair of opposite orders. RC3 was faster in 14, 18 and 21 of the 24 resulting blocks, respectively. These are descriptive results on one shared host.

The earlier 12-pair checks at [100](hydration-check-100.json), [500](hydration-check.json) and [1,000](hydration-check-1000.json) rows remain separate. The exploratory 1,000-row check had a +2.30 ms paired change. The independent five-trial [board suite](advanced.json) included a 500-row median of 43.6 ms against 40.0 ms, inside the original regression limit. The [warmed series](hydration-series.json) favored RC3 in 15/24 pairs. The untimed test observed 500 title reads versus 1,000 and zero extra initial updates versus one. Four subsequent edits produced four updates on both builds. The harness also checks row and input identity, focus, text, checked states and the count after hydration.

## Audit the results

From the extracted archive root, run the following with Node 24. These commands use checked-in measurements and need no browser.

```sh
cd benchmarks/react
node --test budgets.test.mjs verify-rc3.test.mjs
node verify-rc3.mjs
```

**The strict timing command returns status 1 for this archive.** The reversed control flags remain part of its output. The data integrity tests are separate and should all pass. See `failures.primary`, `failures.release` and `failures.reversedRelease` for the original suite and real app comparisons, and `failures.reversedControl` and `failures.balancedControl` for diagnostics.

The verifier checks the [board](advanced.json), [control](counters.json), [save](saves.json) and [Relay](relay.json) suites against the existing [budgets](../../../budgets.mjs). An interaction alert requires a median increase exceeding both 20% and 5 µs with at least four slower trials out of five. Hydration uses 25% and 3 ms. The additional Relay comparisons apply the interaction thresholds to the same 11 operations in each run. The extra browser clocks and targeted hydration pairs are diagnostic. The verifier reports each alert and returns a nonzero status for failed checks or incomplete inputs.

## Repeat on a quiet host

Start at the archive root with the same Node and Chromium versions. Set CHROME and RELAY_CHROME to the same browser executable or install the matching Chromium build with Playwright. Use only trusted comparison files. The baseline SDK is executed locally. Keep the measurements sequential.

```sh
(cd Relay && npm ci)
(cd benchmarks/react && npm ci)
mkdir -p baseline/rc2
tar -xzf baseline/frame-language-1.3.0-rc.2.tgz -C baseline/rc2 --strip-components=1
export FRAME_BASELINE="$PWD/baseline/rc2"
export RELAY_PREVIOUS_HOST="$PWD/baseline/RC2-host.tsx"
export RELAY_PREVIOUS_CSS="$PWD/baseline/RC2-relay.css"
out=$(mktemp -d)
cd benchmarks/react
set -e
node advanced.mjs --check-hydration
node advanced.mjs --check-hydration-sizes
node advanced.mjs --hydration-series
(cd ../../Relay && node benchmark.mjs)
node advanced.mjs
node apps.mjs --saves
node run.mjs
node advanced.mjs --verify-cold
(cd ../../Relay && node benchmark.mjs --reverse-pages)
(cd ../../Relay && unset RELAY_PREVIOUS_HOST RELAY_PREVIOUS_CSS && node benchmark.mjs --control-pairs)
for name in advanced saves hydration-check hydration-check-100 hydration-check-1000 hydration-series hydration-cold-100 hydration-cold-500 hydration-cold-1000
do
  cp "results-$name-chromium.json" "$out/$name.json"
done
cp results-chromium.json "$out/counters.json"
cp ../../Relay/results-relay-chromium.json "$out/relay.json"
cp ../../Relay/results-relay-reversed-chromium.json "$out/relay-reversed.json"
cp ../../Relay/results-relay-control-pairs-chromium.json "$out/relay-control-pairs.json"
node verify-rc3.mjs "$out"
```

The original 38 checks and the separate counter-versus-React requirement are different tests. To enforce the latter as well, use `node run.mjs --require-win` for the counter command. A passing release comparison does not imply Frame is faster than memoized React on every interaction.
