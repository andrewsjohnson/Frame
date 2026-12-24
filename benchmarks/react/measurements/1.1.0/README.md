# Frame 1.1 measurements

These are local production measurements from December 22, 2026 with Node 24.24.0, Chromium 143.0.7499.0 and React 19.3.1. Lower times are better. A trial win means Frame had a lower median than ordinary React for that trial. The [runner guide](../../README.md) describes the matched implementations, warm-up and timing boundaries.

| Interaction | Frame µs | React µs | Memoized React µs | Trials won by Frame |
| --- | ---: | ---: | ---: | ---: |
| Increment the counter | 27.25 | 36.13 | 33.13 | 5/5 |
| Increment with a child heading | 21.88 | 30.00 | — | 5/5 |
| Toggle a conditional label | 39.38 | 43.13 | — | 3/5 |
| Add and remove a seat | 47.50 | 57.12 | — | 5/5 |
| Recalculate a quote | 28.75 | 42.13 | — | 5/5 |
| Toggle an issue in 100 rows | 562.50 | 600.00 | 168.75 | 4/5 |
| Toggle an issue in 500 rows | 875.00 | 2,131.25 | 487.50 | 5/5 |
| Begin an optimistic save | 206.25 | 87.50 | — | 0/5 |
| Confirm a save | 87.50 | 125.00 | — | 3/5 |
| Roll back a rejected save | 137.50 | 112.50 | — | 1/5 |
| Enter a checkout team name | 301.56 | 159.37 | — | 0/5 |
| Change checkout seats | 264.06 | 195.31 | — | 1/5 |

The five microbenchmarks passed the timing gate in this run. The conditional test had a narrow lead and individual runs varied. Its assertion checks the changing label, number of elements and adjacent slider. An earlier experimental check read the entire root, including Frame's stylesheet, and measured a slower result for Frame. The [current runner](../../run.mjs) avoids including CSS text in either measurement.

The 500-row board was 2.44× as fast as ordinary React by the ratio of medians. React with memoized rows was faster still. Ordinary React led on checkout edits, starting a save and restoring a rejected draft. The form edits have different costs from incrementing a counter. An optimized component can still spend time handling a controlled input, changing validation and updating the submit button.

The timings measure synthetic input through the relevant DOM change. They exclude painting and network latency. Each row stands on its own. These workloads occur at different frequencies and have different timing boundaries, so an average across rows would be misleading.

## Raw data

- [Counters and quote](counters.json) includes all batch samples and standalone gzip sizes.
- [Issue boards and saves](workflows.json) includes both list sizes and all three phases of a write.
- [Checkout](checkout.json) separates team name and seat changes.

Take the median of the batches within each trial, then the median of those five values. Ratios use the unrounded medians. The shared machine ran other development tasks during testing. Repeat the measurements on target hardware before making an application performance budget.
