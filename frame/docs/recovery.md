# Typed failures and recovery

A train can be late, the line can be closed, or the network can be down. The provider reports which happened. The caller decides how to respond. Open [the offline example](../demo/Arrivals.html) and try **Brief outage**, **Train delayed**, then **Line closed**. The closure preserves the last delay message.

## Declare expected failures

The [Arrivals example](../examples/Arrivals.frame) uses an ordinary Frame variant type. Adding a new case makes every incomplete recovery block a compile error.

```frame
type ArrivalError = Offline | Delayed(Int) | Closed(String)

source transit.arrival(line: String) -> String throws ArrivalError

component Arrivals() {
    state board = "No update yet"

    latest action refresh() {
        let arrival = try await transit.arrival("Coastal") recover {
            Offline => retry 2 after 500ms else fail "Still offline. Try again later."
            Delayed(minutes) => "Delayed by {minutes} minutes"
            Closed(reason) => fail "Line closed. {reason}"
        }
        edit { board = arrival }
    }

    view {
        Title("Coastal Line")
        Text(board)
        Button("Refresh", onPress: refresh)
        if refresh.pending {
            Spinner("Checking arrival…")
            Button("Cancel", onPress: refresh.cancel)
        }
        if let message = refresh.error { ErrorText(message) }
    }
}
```

Each case must appear once. Bind its payload as in a match. The recovery expression supplies a value of the source's return type or uses `fail` with a String to stop the action. Stopping skips the remaining steps and exposes the public message through the existing action error. Capture needed state in a local before the first await. Recovery runs after suspension.

A retry count specifies extra attempts. The example allows three calls in total when every reply is Offline. The count and delay must be positive integer literals, with a delay in `ms` or `s` that fits in a signed 32-bit millisecond count. An explicit `else` supplies the final response. Each case has its own finite budget per read. Alternating failures never reset a spent budget. The maximum call count is one plus the sum of all retry counts for that read.

The pending flag stays set throughout the wait. Cancellation, replacement, disposal and moving to another history step retire the read and clear the timer. In a [parallel group](parallel.md), only the failed read retries. A terminal failure stops the other reads and leaves the previous state intact. The last edit still happens at most once. Use providers that can safely repeat a read.

## Supply a React provider

Build the React module and its matching declarations in the same directory.

```sh
node bin/frame.mjs build examples/Arrivals.frame --target react -o Arrivals.mjs
node bin/frame.mjs build examples/Arrivals.frame --target types -o Arrivals.d.mts
```

```ts
import { configure } from './Arrivals.mjs'

export const Arrivals = configure({
  sources: {
    'transit.arrival': ({ line }, { attempt, signal, fail }) => {
      signal.throwIfAborted()
      if (line === 'Downtown') return fail({ tag: 'Closed', values: ['Track repairs.'] })
      if (attempt === 1) return fail({ tag: 'Offline', values: [] })
      return '10:42'
    }
  }
})
```

Each attempt receives the same frozen input and abort signal, a new request ID and a one-based attempt number. Pass the signal to underlying work. Call `fail` in the provider's return path, including after an await. It throws a private marker associated with that attempt. Let it propagate to Frame. Put the call outside broad exception handlers. Only pass payloads suitable for display.

| Provider outcome | What the caller sees |
| --- | --- |
| Valid return or resolved result | The checked result |
| Valid case reported through this attempt's `fail` | The corresponding recovery case |
| Unexpected exception or rejection, including a plain object with a tag | Request failed |
| Malformed payload passed to `fail` | Invalid failure from transit.arrival |
| Invalid success value | Invalid response from transit.arrival |

Unexpected or malformed outcomes terminate the action without automatic retries. Frame cannot verify which operations a host performs. The source contract describes the values and expected failures it can report. It does not grant purity to arbitrary JavaScript. The [effect audit](effects.md) still reports a read.

## Scope and checks

This preview supports client source reads inside `latest action`, including [linked modules](modules.md) and owned models. Existing sources without `throws` keep their behavior. Client resources support bounded retries. A typed server action requires an exhaustive refusal message for each case. See [shared reads and rejected writes](recovery25.md). Private server sources, writes and arbitrary imported JavaScript functions have no automatic retry policy. A host using an imported library can translate known failures into cases at its source boundary.

| Code | Action |
| --- | --- |
| E2401 | Declare a variant type on a client source or server action. |
| E2402 | Use recovery on a typed resource, latest read or server action. |
| E2403 | Add the required recovery block. |
| E2404 | Choose a positive retry count and a valid delay. |
| E0603 or E0604 | Check case names, payload bindings and coverage. |
| E0301 | Return the required data type or fail with a String. |

Run the [Frame tests](../tests/Arrivals.test.frame) with a controlled clock and the runtime checks with Node.

```sh
node bin/frame.mjs test tests/Arrivals.test.frame
node --test tests/recovery24.test.mjs
node bin/frame.mjs effects examples/Arrivals.frame --strict
```
