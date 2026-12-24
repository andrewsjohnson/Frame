# Frame 1.2 performance

On December 22, 2026 we ran Frame 1.2.0, Frame 1.1.0 and hand-written React 19.3.1 in the same production Chromium 143.0.7499.0 sessions, using Node v24.24.0. Frame 1.2 had a lower median than ordinary React on 11 of 12 interactions. The five microbenchmarks passed the [timing gate](../../README.md). That gate requires a lower median and at least three trial wins for each of the first five rows.

## Interaction times

Times are microseconds per update. Smaller is better. A negative change means 1.2 took less time than 1.1. The last column counts trials where Frame 1.2 beat ordinary React. Memoized React is a separate comparison.

| Interaction | 1.1 µs | 1.2 µs | Change | React µs | Memoized µs | Wins vs React |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Increment a counter | 30.62 | **33.00** | +7.8% | 44.25 | 38.13 | 5/5 |
| Increment with a child heading | 24.87 | **24.37** | -2.0% | 37.00 | — | 5/5 |
| Toggle a conditional label | 40.00 | **39.50** | -1.2% | 40.75 | — | 4/5 |
| Add and remove a seat | 37.00 | **22.50** | -39.2% | 44.50 | — | 5/5 |
| Recalculate a quote | 25.25 | **26.25** | +4.0% | 46.12 | — | 5/5 |
| Enter a team name | 273.44 | **96.87** | -64.6% | 168.75 | — | 5/5 |
| Change the seat count | 289.06 | **126.56** | -56.2% | 234.37 | — | 5/5 |
| Toggle one of 100 issues | 387.50 | **387.50** | 0.0% | 456.25 | 150.00 | 5/5 |
| Toggle one of 500 issues | 750.00 | **731.25** | -2.5% | 1,512.50 | 368.75 | 5/5 |
| Begin an optimistic save | 243.75 | **168.75** | -30.8% | 100.00 | — | 0/5 |
| Confirm a save | 150.00 | **62.50** | -58.3% | 125.00 | — | 5/5 |
| Roll back a save | 175.00 | **100.00** | -42.9% | 137.50 | — | 3/5 |

## Where the differences matter

- **Checkout.** The team field and seat slider each beat both baselines in all five trials. The elapsed time dropped by 65% and 56% respectively from 1.1.
- **Saving.** All three stages improved over 1.1 in every trial. Ordinary React still showed a pending save first in all five trials. Frame confirmed the reply faster in all five and rolled back faster in three. The transport here is in memory.
- **Lists.** With 500 rows, Frame took about half as long as ordinary React. The memoized row implementation was faster than either Frame version at both list sizes.
- **Variation.** The single counter and quote recalculation had higher medians than 1.1 by 2.38 and 1.00 µs respectively. Trial times varied substantially. The conditional counter's lead over React was only 1.25 µs.

## What changed

Checkout updates the bound inputs, total, validation message and button in place. The editor uses the local renderer for eligible single writes. It still checks inputs, handles cancellation and preserves newer drafts on rejection. Each stage of a save is timed separately. The issue board uses the general renderer.

## Standalone JavaScript size

Each column measures bytes after minification and gzip level 9, including React and the code to mount one component. Frame includes its default styles. The TSX examples use browser defaults. An app sharing dependencies between components will have different marginal costs.

| Component | 1.1 bytes | 1.2 bytes | Difference | Change | React bytes |
| --- | ---: | ---: | ---: | ---: | ---: |
| Counter | 77,371 | **74,756** | -2,615 | -3.4% | 69,038 |
| Counter with a child | 77,451 | **74,816** | -2,635 | -3.4% | 69,057 |
| Counter with a condition | 77,489 | **74,852** | -2,637 | -3.4% | 69,070 |
| Quote calculator | 78,102 | **75,345** | -2,757 | -3.5% | 69,243 |
| Checkout | 78,206 | **75,430** | -2,776 | -3.5% | 69,303 |
| Optimistic editor | 91,017 | **77,722** | -13,295 | -14.6% | 69,262 |
| Issue board | 90,546 | **90,509** | -37 | -0.04% | 69,153 |

The biggest reduction came from compiling the optimistic editor with the local renderer. Its bundle shrank by 13,295 compressed bytes. All seven Frame bundles still include more JavaScript than their TSX counterparts.

## How to reproduce the results

Use the [runner guide](../../README.md) with `FRAME_BASELINE` set to the absolute path of the `frame` directory from `v1.1.0`. Each compiler receives the same sources. Implementations rotate within each batch and the direction reverses on alternate trials. The baseline column comes from these paired trials. Earlier standalone results were recorded in separate runs.

- [Counters and quote](counters.json) contains five trials of 24 batches of 400 measured clicks per implementation.
- [Checkout](checkout.json) contains 320 measured sequences per implementation, each with four team edits and four seat changes.
- [Lists and saves](workflows.json) contains 320 edits per list size and implementation. The editor covers 320 saves split evenly between successful and rejected replies.

Take the median of the batches in each trial, then the median of the five trial values. Percentages use the unrounded medians. The raw data includes individual trials so you can check variation on this shared machine.

These synthetic measurements cover warm interactions through a DOM update. They exclude startup, paint, physical input latency and real network delays. Do not add the medians across stages or assume the results generalize to other workloads, browsers or hardware.
