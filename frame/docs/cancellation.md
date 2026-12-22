# Cancellable reads

Use a latest action when a user event starts a read and only the most recent invocation should update the screen. [Lookup.frame](../examples/Lookup.frame) finds a book ID and then uses it to fetch a summary.

```frame
latest action lookup(title: String) !{Read, Async, Fail, State} {
    let id = try await library.find(title)
    let summary = try await library.summary(id)
    edit { result = summary }
}
```

A press on Emma while Dune is loading cancels the whole Dune lookup. If the first Dune read was still pending, Frame never starts its second read. If the second read was already in flight, its answer cannot change the screen. Even Dune → Emma → Dune creates three separate invocations.

## Choosing a policy

| Need | Use | When another event arrives |
|---|---|---|
| Keep data in sync with inputs | `resource` | Changing arguments replaces the read. Debounce, shared caching and refresh are available. |
| Start a sequence of reads on demand | `latest action` | A new call replaces the previous invocation of this action on this instance. |
| Prevent duplicate storage or JavaScript calls | `single action` | A new call returns false while one is pending. |
| Reconcile overlapping edits with a server | [Server action](actions.md) | Frame tracks pending writes and reconciles affected fields. |

## State and cancellation

- Use `lookup.pending` to show progress and `lookup.error` for a current failure. Starting a new lookup clears the prior error. A new invocation keeps the old result visible until it can publish a replacement.
- Bind `Button("Cancel", onPress: lookup.cancel)` to stop the current invocation. Cancellation clears pending status without an error. The host can call `machine.cancel("lookup")`, which returns true only when it stops a live latest action. The cancelled dispatch resolves to false.
- Each component and owned model has its own scope. Different actions can run at the same time. Their edits can still target the same field. Use a single action name for competing requests to the same UI result.
- A latest action needs at least one source read. Capture inputs before the first suspension and use locals for downstream requests. The only allowed edit is an optional final edit of local state. Success publishes the edit and completed status together.
- A source is a host contract for reading data. Storage writes, server mutations, optimistic blocks, and direct asynchronous JavaScript imports are excluded. Frame cannot undo work already performed by a provider. Keep externally visible writes out of the provider.
- Disposal and moving to a different debugger checkpoint retire pending lookups. Restoring a completed result consumes no new reads. Pending writes still block a seek. On disposal, Frame also stops waiting for storage or JavaScript calls even when the host promise never settles.

## Connecting a host

Pass the existing `sources` map to the interpreter or to a generated React module. These handlers use a local catalog so the example works offline.

```ts
import { configure } from "./Lookup.mjs"

export const App = configure({
  sources: {
    "library.find"({ title }, { signal }) {
      signal.throwIfAborted()
      return title === "Emma" ? 1 : 0
    },
    "library.summary"({ id }, { signal }) {
      signal.throwIfAborted()
      return id === 1 ? "Emma by Jane Austen" : "Dune by Frank Herbert"
    }
  }
})
```

For a network provider, pass the same `signal` to each underlying request. Every read in the invocation shares that signal. Each call has its own `context.id`. The optional `context.action` identifies event-driven reads. Frame checks response data against the declared source type before continuing. Only surface errors suitable for display.

The compiler reports the `Read` effect for source calls. The audit identifies the declared source, and the host is responsible for its implementation. Action reads bypass resource caching. They run in source order unless placed in a [parallel block](parallel.md). This preview covers the interpreter and web targets. The standalone demo supplies simulated providers. A plain HTML build has no application-specific provider for the book catalog.

## Verify both failure modes

Open [the demo](../demo/Lookup.html) and run the race twice. With cancellation disabled in the host, the old reply is marked **Ignored** when it arrives. With cancellation enabled, it is marked **Aborted**. Emma remains visible either way.

```sh
node bin/frame.mjs test tests/Lookup.test.frame
node bin/frame.mjs effects examples/Lookup.frame --strict
node bin/frame.mjs build examples/Lookup.frame --target react -o Lookup.mjs
node bin/frame.mjs build examples/Lookup.frame --target types -o Lookup.d.mts
node demo/build-lookup.mjs
```

The [test file](../tests/Lookup.test.frame) checks the signal with `expect slow.aborted == true` and then resolves that handle late. Those assertions test the cancellation request and the visible result independently.

For a source that declares a failure type, [typed recovery](recovery.md) runs inside the same latest action. Cancelling the action also stops any pending retry delay.
