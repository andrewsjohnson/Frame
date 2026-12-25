# Direct after gated buttons and edits of several fields

[Raw sizes](sizes.json) · [Raw timings](gate.json) · [Gate](../../Gate.frame) · [Memoized React](../../GateMemo.tsx) · [Compiler guide](../../../../frame/docs/direct.md)

Recorded on 25 December 2026 from the development tree after 1.3.0, with React 19.3.1. Sizes are bytes of one minified bundle that includes React and React DOM. They do not depend on the machine. Reproduce them with `node direct-sizes.mjs`.

The [timings](#update-and-hydration-time) come from a shared two-core machine with variable load, as the [1.3.0-rc.3 report](../1.3.0-rc.3/README.md#direct-counter) did for the counter. Read them as a direction, and repeat them on quiet hardware before relying on a figure.

## One component on the page

| Component | Build | Minified | Gzip | Brotli |
| --- | --- | ---: | ---: | ---: |
| React alone | | 222,091 | 68,869 | 59,263 |
| Counter | Direct | 224,832 | 69,869 | 60,156 |
| Counter | Regular | 240,376 | 76,175 | 65,970 |
| Score | Direct | 225,610 | 69,972 | 60,227 |
| Score | Regular | 241,806 | 76,470 | 66,111 |
| Gate | Direct | 226,130 | 69,956 | 60,271 |
| Gate | Regular | 242,182 | 76,518 | 66,103 |

Alone, Direct adds about 1.0 to 1.1 KB of gzip to React, and the regular build adds 7.3 to 7.6 KB. Direct saves 6.3 to 6.6 KB.

## Beside a component that needs the regular renderer

Issues uses keyed rows, so it always takes the regular build. These bundles hold Issues and one more component.

| Bundle | Build of the second component | Minified | Gzip | Brotli |
| --- | --- | ---: | ---: | ---: |
| Issues only | | 244,372 | 77,711 | 67,245 |
| Issues and Counter | Direct | 247,100 | 78,188 | 67,678 |
| Issues and Counter | Regular | 262,297 | 78,508 | 67,767 |
| Issues and Gate | Direct | 248,398 | 78,309 | 67,783 |
| Issues and Gate | Regular | 264,103 | 78,807 | 67,895 |

Once Frame's runtime is on the page for another component, Direct saves 0.3 to 0.5 KB of gzip and about 0.1 KB of Brotli. The saving that matters is for a page whose only Frame components all qualify.

The minified column shows something else. Each standalone regular module carries its own copy of the runtime, about 15 to 16 KB. Compression hides the repeat, but the browser still parses it. The Vite plugin shares the runtime between modules, so this applies to modules built one at a time with the CLI.

## Update and hydration time

The same Frame source is built with and without `--direct`. Memoized React is written by hand, with handlers and the Close button created once. Reproduce with `node direct-gate.mjs`.

- **A press.** Each of six fresh pages rotates the three builds through six warm-up and 24 timed batches of 400 cycles. A cycle is three presses: sell the last item, which closes the gate, restock, which reopens it, and sell one. Every press changes the title and turns two buttons on or off, and every cycle checks what is shown.
- **Hydration.** Each build hydrates server markup for 300 copies on a fresh page, nine times, in rotating order. Direct hydrates the ordinary Frame markup. The time runs from the call to React's commit. Each run checks that no node was replaced, that React reported no mismatch, and that a hydrated copy still works.

| Measure | Direct | Regular | Memoized React |
| --- | ---: | ---: | ---: |
| One press · µs | **5.25** | 12.04 | 11.19 |
| Hydrate 300 copies · ms | 15.5 | 26.6 | **13.1** |

Bold marks the smallest, with no claim of statistical significance. A press favored Direct in 6 of six rounds against the regular build and 6 of six against memoized React. Hydration favored Direct in 9 of nine runs against the regular build and 3 of nine against memoized React. A second full run on the same machine gave the same order for both measures.

These use synthetic presses and measure neither painting nor a real device. Chromium 159.0.8154.112, Node 22.24.0.

## What the evidence supports

- Direct updates a small qualifying component in less than half the time of the regular build, and hydrates it in a little over half the time. Both are already small: the difference is about seven microseconds a press and about 0.04 ms a component.
- Direct saves about 6.5 KB of gzip only when every Frame component on the page qualifies. Beside any other Frame component the saving is under 0.5 KB.
- So Direct stays an opt-in experiment for the CLI. It is not offered through Vite, where the runtime is already shared, and it is not a default. Revisit this if a real page shows hundreds of qualifying components, or a page made only of them.

## Behavior

`npm run test:direct` passed in Chromium:

- Server markup is identical for Direct and regular builds in 24 comparisons, including a button that starts disabled.
- Both builds hydrate the same server markup with no mismatch and no replaced node.
- A button that was disabled when the page loaded works after the page enables it. A press sent by a script to a disabled button does nothing in either build.
- Eight scripted presses and a 60-press random walk leave both builds showing the same text and button states.
