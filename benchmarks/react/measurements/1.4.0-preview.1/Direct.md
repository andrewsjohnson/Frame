# Direct checklist measurements

On this fixed issue board, Direct had the shortest median time to toggle a checkbox and update the count at all three sizes. The first mount and hydration took longer than hand-written `React.memo` at every size. At 1,000 rows, a warm edit saved about 19 microseconds against the default Frame build. An app that rarely edits this list should measure startup first.

Both Frame builds use the same [Issues.frame](../../Issues.frame) source and production React. Direct emits a handler for each checkbox and updates the open count by one. The memoized React parent creates the updated list and counts open issues. The subscribed React implementation also maintains the count incrementally and notifies subscribers.

## Warm edits

Times are median microseconds per synthetic click, including a microtask and checks on the clicked input and heading. Smaller values are better.

| Build | 100 rows | 500 rows | 1,000 rows |
| --- | ---: | ---: | ---: |
| Frame Direct | 32.81 | 32.81 | 30.47 |
| Frame default | 45.31 | 53.13 | 49.22 |
| React.memo | 104.69 | 332.03 | 639.84 |
| React Compiler | 484.37 | 2,272.66 | 4,485.16 |
| React Compiler with React.memo | 104.69 | 389.84 | 709.38 |
| Subscribed React | 67.19 | 157.03 | 241.41 |

Each size has five trials. Each trial warms up with three batches, then measures eight batches of 64 edits. The table takes the median within each trial and then the median across trials. At 1,000 rows the Direct trial medians ranged from 28.13 to 35.16 µs and the default Frame medians ranged from 46.09 to 57.81 µs. The runner checks every caption, input identity, checkbox state and focus before and after each batch.

## Startup at 1,000 rows

The first two columns measure median time to the React commit over five fresh pages for each operation. Each production bundle includes React and React DOM. Frame also includes its widget CSS.

| Build | First mount (ms) | Hydration (ms) | Bundle (gzip bytes) |
| --- | ---: | ---: | ---: |
| Frame Direct | 42.6 | 51.1 | 71,006 |
| Frame default | 57.8 | 64.5 | 77,053 |
| React.memo | 40.0 | 33.5 | 69,121 |
| React Compiler | 37.7 | 35.3 | 69,607 |
| React Compiler with React.memo | 43.0 | 46.9 | 69,538 |
| Subscribed React | 44.0 | 48.9 | 69,295 |

## Reproduce

From `benchmarks/react`, follow the [setup and timing protocol](../../advanced.md). With a Playwright Chromium installation or `CHROME` pointing to an executable, run the following commands.

```sh
npm run test:direct
npm run advanced -- --direct
```

The [full samples](direct-board.json) cover Frame 1.4.0-preview.1, Node 24.24.0, React 19.3.1, React Compiler 1.0.0 and headless Chromium 143.0.7499.0. This exploratory run used a shared Linux host. Six implementations rotate through five trials, so starting positions are only partially balanced. Startup varies with browser scheduling. Some heap deltas were negative after garbage collection, so these samples do not establish a memory advantage.

The board has fixed membership, immutable row captions and one boolean edit per row. It excludes list reordering, search, text entry, physical input latency, network costs, parsing and paint. Repeat on the browsers and screens you ship before choosing a build.

## Interactive board

Open `Frame-Direct-Board.html` in the preview distribution. It bundles the working Frame, Frame Direct, React.memo and subscribed implementations. **Run 64 edits** checks all inputs and the count after a batch. The charts use the archived medians in [direct-board.json](direct-board.json). Live activity does not change those measurements. Both React Compiler variants remain in the full benchmark above.

To regenerate and verify the standalone exhibit, run the following from `benchmarks/react` after installing the locked dependencies and setting `CHROME`.

```sh
node pack-direct-board.mjs /tmp/Frame-Direct-Board.html
node verify-direct-board.mjs /tmp/Frame-Direct-Board.html
```
