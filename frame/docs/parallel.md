# Parallel reads

A sailing needs a departure time, a pier number and a seat count. All three services accept the same route, so each can start without waiting for another. The UI should only publish a sailing when it has all three answers.

The [Departures example](../examples/Departures.frame) uses one explicit block inside a latest action.

```frame
latest action load(route: String) !{Read, Async, Fail, State} {
    parallel {
        let next = try await ferry.departure(route)
        let pier = try await ferry.pier(route)
        let seats = try await ferry.seats(route)
    }
    edit {
        destination = route
        time = next
        gate = pier
        open = seats
    }
}
```

Each local keeps the return type of its source. Frame checks each reply as it arrives. Only after every read succeeds can the action use the results. The final edit publishes all four fields together and clears pending status in the same update.

## Try it

Open [Ferry departures](../demo/Departures.html) offline. Choose a route, then select **In order**. The controls switch between two separately compiled versions of the action. Expand **View the running Frame source** to compare them.

| Simulated operation | Delay |
|---|---:|
| Departure time | 1,800 ms |
| Pier number | 650 ms |
| Seat count | 1,150 ms |

The three waits total 3.6 seconds in sequence. With independent reads in parallel the longest wait is 1.8 seconds. Browser scheduling can add time to both runs. These are local demonstration delays. A real service can impose its own concurrency limits.

## When a request depends on another

Keep a dependent call after the block. If several reads require the same ID, await the ID first, then pass it into the group. Multiple groups can follow one another. A block can use locals from a completed group. Any use of a sibling result inside its own group is a compile error, even if the other read appears first.

All arguments use the environment at the start of the block. After suspension, the ordinary rule for action snapshots applies. Capture mutable component data in a local before the first await. You can read current state in the final edit.

## Cancellation and failure

- Each read has a unique request ID. The entire invocation shares one abort signal. Frame verifies the providers and evaluates the arguments before starting the group.
- The first observed error or invalid response stops the action. Frame signals cancellation, skips subsequent steps and exposes the failure through `load.error`. Unfinished providers cannot delay failure or overwrite it with a later error.
- A new invocation of the same action on the same instance, an explicit `load.cancel` event, disposal or a change of debugger checkpoint retires the group. Cancellation clears pending status without displaying an error.
- The host controls whether the underlying I/O stops. Forward `context.signal` to the transport. Frame discards replies from a retired invocation even if the provider ignores cancellation.
- The block accepts typed `source` reads in a `latest action`. Keep storage writes, mutations, direct JavaScript imports and intermediate edits out of it. Provider implementations must honor their read contract. A consistent UI update does not guarantee a transactional snapshot across services.

## Diagnostics

| Code | Correction |
|---|---|
| E2301 | Put the block in a latest action. |
| E2302 | Include at least one source read. Move other statements outside the block. |
| E2303 | Move a dependent request after the group or obtain the shared input before the group. |
| E2201 | Use a declared source for each read. |
| E0521 | Capture the required component value before the first suspension. |

## Verify the example

```sh
node bin/frame.mjs test tests/Departures.test.frame
node bin/frame.mjs effects examples/Departures.frame --strict
node bin/frame.mjs build examples/Departures.frame --target react -o Departures.mjs
node bin/frame.mjs build examples/Departures.frame --target types -o Departures.d.mts
node demo/build-departures.mjs
```

The [Frame tests](../tests/Departures.test.frame) claim all three requests before answering any of them. The [runtime tests](../tests/parallel23.test.mjs) also cover synchronous throws, invalid replies, model ownership, debugger replay, and new invocations triggered by an abort handler. The standard [source provider contract](cancellation.md) and the existing Read, Async and Fail effects apply to every group.
