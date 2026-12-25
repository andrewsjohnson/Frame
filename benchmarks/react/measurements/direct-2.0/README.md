# Direct after gated buttons and edits of several fields

[Raw sizes](sizes.json) · [Gate](../../Gate.frame) · [Compiler guide](../../../../frame/docs/direct.md)

Recorded on 25 December 2026 from the development tree after 1.3.0, with React 19.3.1. Sizes are bytes of one minified bundle that includes React and React DOM. They do not depend on the machine. Reproduce them with `node direct-sizes.mjs`.

No timings are recorded here. This run was on a shared two-core machine, and update and hydration times for the new cases wait for quiet hardware. The [1.3.0-rc.3 report](../1.3.0-rc.3/README.md#direct-counter) has the last timed comparison, for the counter.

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

## Behavior

`npm run test:direct` passed in Chromium:

- Server markup is identical for Direct and regular builds in 24 comparisons, including a button that starts disabled.
- Both builds hydrate the same server markup with no mismatch and no replaced node.
- A button that was disabled when the page loaded works after the page enables it. A press sent by a script to a disabled button does nothing in either build.
- Eight scripted presses and a 60-press random walk leave both builds showing the same text and button states.
