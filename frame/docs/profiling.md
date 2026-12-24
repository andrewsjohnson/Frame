# Profile an update

Which computations ran when you moved the priority slider? Which elements did the browser actually change? Frame exposes those as two different observations. Use the [incremental list example](collections.md) to try it.

Use the regular compiler for profiling. [Direct builds](direct.md) that specialize a component omit the evaluation trace and report an error if you request it.

## Record a transaction

Import a compiled component through Vite or build the React module and pair it with its generated type declarations. The same `configure` function works in either case. This example uses a Frame component named Inbox in an existing TypeScript app.

```tsx
import { createRoot } from 'react-dom/client'
import { configure } from './Inbox.frame'
import { observeFrame } from 'frame-language/profile'

const host = document.getElementById('app')!
const probe = observeFrame(host, ({ updates, nodes, dropped }) => {
  for (const update of updates) {
    console.log(update.component, update.renderer, update.recomputed)
    console.table(update.collections)
    console.table(update.expressions)
  }
  console.table(nodes)
  if (dropped) console.warn('Profile truncated', dropped)
})
const Inbox = configure({ onProfile: probe.onProfile })
const root = createRoot(host)
root.render(<Inbox initial={[
  { id: 5, title: 'Improve shortcuts', priority: 2, open: true },
  { id: 8, title: 'Review translations', priority: 3, open: true }
]} />)

export function dispose() {
  probe.disconnect()
  root.unmount()
}
```

With the source archive, install the enclosed SDK package to use the observer. A standalone generated module also accepts `onProfile` without the observer. Supply a callback to receive individual update events. The observer is a separate optional import.

## Read the results

- `component`, `renderer` and `revision` identify the component, active update path and sequence within a mount. Revisions start at one after the initial render. The development host uses the general renderer. Check a production build to see the compiled path.
- `recomputed` lists derived entry fields that ran. A field can run without its result changing.
- `expressions` groups evaluator calls by source offset and expression kind. Each `at` is a zero-based UTF-16 offset in the compiled program's source. The counts start with recomputation and exclude action setup. A call to a compiled scalar kernel counts at its call site. The profiler does not trace internal native instructions.
- `collections` counts the actual callback evaluations and reuse. A fixed-list filtered count in delta mode checks the old and new versions of the edited item. This gives two evaluations for one edit. Incremental sorting can scan the entire list while reusing its sort keys.
- `published` identifies the distinct local binding sites that published new values. The general renderer publishes a snapshot and leaves this array empty.
- `nodes` reports DOM elements identified by a Frame widget source site. A session-local ID distinguishes instances of the same template. An insertion and a removal for one ID can represent a move. A subtree insertion counts its marked descendants. The observer watches text, child and attribute mutations. Pure DOM property changes, React render counts, paint time and unmarked host internals require other tools.

The observer groups work until the next animation frame. The initial mount can produce nodes without a matching update. Several updates can share a batch. Call `probe.flush()` after a settled edit for an explicit boundary. A batch retains at most 128 updates and 4,096 distinct nodes. `dropped` reports omitted entries. Root input data, labels, typed text and record values are excluded. Keep the session local and disconnect it on teardown.

For a programmatic test with `mount(ir, { profile: true })`, read `recomputed`, `collections` and `expressions` from the last successful snapshot. Failed calculations leave the previous snapshot intact. Profiling itself adds work. Disable it when collecting timings.
