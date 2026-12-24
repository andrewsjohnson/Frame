# Editing a single issue with memoized React and Frame

On December 22, 2026, the Frame 1.2.1-rows.0 preview took less time per edit than the React.memo board at both list sizes in Chromium, Firefox and WebKit. The 500-row comparison favored Frame in all 15 paired trials. This is a compiler preview built from Frame 1.2.0. Both versions use React 19.3.1.

## Click to updated DOM

Each number is a median in microseconds per edit. **Lower is better.** Ratio is React.memo time divided by preview time. Wins count trials with a strictly lower Frame median than React.memo. The test requires a lower median and at least three wins in five trials for each size. The links in the first column contain all measured batches.

| Browser and raw samples | Rows | Preview µs | React.memo µs | Ratio | Wins | Frame 1.2.0 µs | React µs |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| [Chromium 143.0.7499.0](chromium.json) | 100 | **81.25** | 218.75 | 2.69× | 5/5 | 587.50 | 631.25 |
| [Chromium 143.0.7499.0](chromium.json) | 500 | **118.75** | 512.50 | 4.32× | 5/5 | 1,143.75 | 2,137.50 |
| [Firefox 144.0.2](firefox.json) | 100 | **250.00** | 312.50 | 1.25× | 4/5 | 687.50 | 875.00 |
| [Firefox 144.0.2](firefox.json) | 500 | **312.50** | 1,062.50 | 3.40× | 5/5 | 1,562.50 | 4,437.50 |
| [WebKit 26.0](webkit.json) | 100 | **250.00** | 500.00 | 2.00× | 4/5 | 2,375.00 | 1,062.50 |
| [WebKit 26.0](webkit.json) | 500 | **250.00** | 625.00 | 2.50× | 5/5 | 3,062.50 | 1,750.00 |

We used the [Frame source](../../Issues.frame) and [both TypeScript baselines](../../Issues.tsx) unchanged from 1.2.0. Each edit clicks a nonsequential checkbox and waits one microtask. Outside that timer, the test verifies every issue number, title, checkbox, input identity, the open count and keyboard focus. Each implementation ran 320 measured edits per size per engine.

## Checking the clock

Some short intervals rounded to zero in Firefox and WebKit. For example, Firefox recorded zero for eight of the preview's 40 batches at 100 rows. Treat small differences in those short trials with caution. In this second test we timed 64 edits together with one pair of clock reads, yielding 2,560 edits per size, engine and implementation. The timer includes reading the updated heading and checkbox after each edit. The full board is checked before and after each batch. These timings measure sustained edits and should be compared within this table.

| Browser and raw samples | Rows | Preview µs | React.memo µs | Ratio | Wins | Frame 1.2.0 µs | React µs |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| [Chromium 143.0.7499.0](chromium-series.json) | 100 | **54.69** | 118.75 | 2.17× | 5/5 | 272.66 | 448.44 |
| [Chromium 143.0.7499.0](chromium-series.json) | 500 | **68.75** | 314.84 | 4.58× | 5/5 | 771.88 | 1,990.62 |
| [Firefox 144.0.2](firefox-series.json) | 100 | **101.56** | 367.19 | 3.62× | 5/5 | 859.38 | 1,210.94 |
| [Firefox 144.0.2](firefox-series.json) | 500 | **101.56** | 914.06 | 9.00× | 5/5 | 1,757.81 | 4,585.94 |
| [WebKit 26.0](webkit-series.json) | 100 | **85.94** | 140.62 | 1.64× | 5/5 | 1,148.44 | 531.25 |
| [WebKit 26.0](webkit-series.json) | 500 | **62.50** | 390.63 | 6.25× | 5/5 | 2,039.06 | 2,289.06 |

## What changed

The React.memo row receives stable props when another issue changes. The parent still produces the next array, counts the open issues and maps the array to React elements. Frame can prove that the order, membership and keys stay fixed here. It updates one record and adjusts the total by testing the previous and next value against the filter. No memoization syntax is required.

This works for [direct keyed loops with stable structure](../../../../frame/docs/updates.md). Initial rendering still visits every row. A changed shared dependency can affect the entire list. Sorting or filtering the displayed list, inserting or removing rows, and more complex components use the general renderer. Other React designs, including stores with per-row subscriptions, can avoid parent work too. We measured the specific code linked above.

For the issue board, the standalone production bundle including React and default Frame styles was **76,359 gzip bytes**, down from 90,509 in 1.2.0. The ordinary TSX version was 69,153 bytes with browser default styles. These sizes are separate from update timings.

## Other interactions

The standard [five Chromium microbenchmarks](counters.json) met the ordinary React timing criterion in 4 of 5 cases. The counter also has a separate [useMemo variant](../../MemoCounter.tsx) that caches the controls. Frame took 23.25 µs and that variant took 28.50 µs, with Frame ahead in all five trials. This is a different optimization from the memoized list rows.

The ordinary React gate failed on the conditional counter. Adding or removing a label took 38.50 µs in the preview, 36.25 µs in Frame 1.2.0 and 38.00 µs in React. The half-microsecond gap between the preview and React is small compared with the variation between runs. The local list optimization does not apply to this counter.

| Update | Preview µs | Frame 1.2.0 µs | React µs | Wins vs React |
| --- | ---: | ---: | ---: | ---: |
| Counter | 23.25 | 24.25 | 32.63 | 5/5 |
| ChildCounter | 26.13 | 24.38 | 37.13 | 5/5 |
| ConditionalCounter | 38.50 | 36.25 | 38.00 | 1/5 |
| ToggleSeat | 32.87 | 30.12 | 53.00 | 5/5 |
| Quote | 34.75 | 32.37 | 60.00 | 5/5 |

## Reproduce

From the [benchmark directory](../../README.md) with Node 22 or 24, install the locked dependencies and Playwright browsers. Use a trusted copy of the 1.2.0 SDK as the baseline. See START-HERE.md in the source archive for how to extract the enclosed stable SDK from the baseline folder. Our run used Node v24.24.0 on a shared Linux host.

```sh
npm ci
npx playwright-core install chromium firefox webkit
npm test
export FRAME_BASELINE=/absolute/path/to/1.2.0/frame
for engine in chromium firefox webkit
do
  ENGINE="$engine" npm run gate:rows
  ENGINE="$engine" npm run rows:series -- --require-memo-win
done
npm run gate
node apps.mjs --rows --pack-rows Frame-Row-Benchmark.html
node verify-report.mjs Frame-Row-Benchmark.html
```

Without a baseline the row commands compare the preview with both TypeScript versions. The offline packer requires 1.2.0 and embeds the archived measurements in this directory. New trials write separate JSON files in the benchmark directory.

Each trial uses one fresh page per size with production builds using the same React instance. Three warm-up batches precede eight measured batches. The runner rotates the order within a batch and reverses direction on alternate trials. Take the median of the batches for each trial, then the median of the five trial values. Ratios use unrounded times. Browser clocks and contention on a shared host can affect those results.

These synthetic interactions exclude mounting, painting, physical input, network delays and memory usage. The measurements do not predict how quickly an arbitrary app will respond.
