# Recovering shared reads and rejected writes

A search can recover from an outage by reading again. Repeating a rename can create another write. Frame allows bounded retries for typed reads and requires a public failure message for each rejected write.

## Use a single error contract on both sides

The following example keeps the draft and the last confirmed title separate. Try a conflict after entering a new title. The optimistic heading rolls back, the draft remains editable and a message names the conflict.

```frame
type ReadIssue = Offline | Missing(String)
type WriteIssue = Conflict(String) | Denied

source api.title(id: Int) -> String throws ReadIssue

server action api.rename(id: Int, title: String) -> String throws WriteIssue
    invalidates api.title

client component Editor() {
    state title = "Original"
    state draft = "Blue"

    resource saved = api.title(2).cacheFor(1min).staleAfter(1s).latest() recover {
        Offline => retry 1 after 100ms else fail "Still offline"
        Missing(label) => "No {label}"
    }

    action save() {
        let next = draft.trim()
        optimistic { title = next }
        let accepted = try await api.rename(2, next) recover {
            Conflict(reason) => fail "{next} conflicts with {reason}"
            Denied => fail "Read only"
        }
        edit { title = accepted }
    }

    view {
        Title(title)
        TextField("Draft", bind draft)
        Button("Save", onPress: save)
        if let message = save.error { ErrorText(message) }

        if saved.refreshing { Spinner("Refreshing…") }
        if let notice = saved.refreshError {
            ErrorText(notice)
            Button("Retry refresh", onPress: saved.retry)
        }
        match saved {
            Loading => Spinner("Loading")
            Ready(value) => Text(value)
            Failed(problem) => {
                ErrorText(problem)
                Button("Retry", onPress: saved.retry)
            }
        }
    }
}
```

In a module, export the error type along with its provider. Import both to use the case names. For an application using the full pattern, see [Tidepress](../examples/tidepress/Studio.frame) and its [catalog declarations](../examples/tidepress/Catalog.frame).

## Read guarantees

Write the exhaustive recovery block after the final read modifier. A case can use its payload and pure helpers. Shared recovery cannot capture a component's local state or inputs. A provider receives a one-based attempt count and a fresh request ID each time. Report an expected failure with the current attempt's `fail` function. Raw exceptions and malformed replies become `Request failed` and skip retries.

- Matching reads share one request and one retry budget. The key includes the provider, source, arguments, schema and recovery policy. Changing a handler or retry delay separates requests. Leaving one reader mounted keeps its request alive. The last detach, a superseding request or invalidation can stop the outstanding wait.
- A fallback becomes `Ready` for the affected readers. Only successful provider replies can populate the shared cache. During hydration a fallback carries a marker so it can appear immediately without priming the cache or duplicating the initial read.
- An initial `fail` produces `Failed`. A failed background refresh keeps the accepted `Ready` value. Use `.refreshing` for a progress indicator and `if let` with `.refreshError` for an optional message. In a view observing refresh status, manually retrying a ready resource preserves its current value and clears the previous warning.
- A server may prefetch a client resource. A failed server read exposes only the generic message to the browser. A fallback value can cross the boundary, so only put public data in it. Private server sources cannot declare typed recovery.

## Write guarantees

The server validates the input and checks authorization before invoking the handler. In a typed handler, call `api.fail({ tag: 'Conflict', values: ['another title'] })` to report a public domain error. As with a read, let that exception propagate to Frame. The host uses `reject(message)` only for contracts without `throws`. Keep authorization and persistence in the host.

| Transport reply | Client behavior |
| --- | --- |
| `{ ok: true, value }` | Validate the result, reconcile the edit, invalidate matching resources. |
| `{ ok: false, failure: { tag, values } }` | Validate the variant again, evaluate the corresponding message and roll back the rejected layer. |
| `{ ok: false, error: string }` | Roll back and surface an explicit public host message, such as permission denial. |
| Thrown transport error or invalid failure data | Roll back with the generic message `Action failed`. |

Every write recovery branch must use `fail` and produce a String. Automatic retries report E2501. Substituting a success value reports E2502. A rejection cannot confirm a proposed value, invalidate a read, or undo a newer successful edit. The error belongs to the current action invocation. Confirmation and rejection follow the existing [optimistic update rules](actions.md).

The generated TypeScript declarations include `ActionFailures` alongside `ActionInputs` and `ActionResults`. A typed transport uses `ActionReply<T, E>`. Existing untyped transports retain `ActionReply<T>`. See the [source recovery guide](recovery.md) for the typed provider context.

## Verify the contract

Frame tests use `reject first with Offline` for a typed read and `reject saveCall with Conflict("another title")` for a typed mutation. The test compiler checks the case and payload before execution. Use the virtual clock to advance across each delay. The SDK checks [both paths](../tests/recovery25.test.mjs), including concurrent writes and server rendering.

```sh
node --test tests/recovery25.test.mjs
```
