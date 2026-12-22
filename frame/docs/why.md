# Why Frame?

**Write less wiring for everyday controls. Catch more mistakes when requests overlap.** Frame gives React developers a compact way to describe how a screen looks, what changes it, and what happens when a change fails.

## A slider in one line

Move the slider. Then switch between Frame and React with TypeScript to compare the code for the same labeled range input, state and live readout.

<!--step-->

The Frame control owns the label, bounds, event handling and numeric conversion. A binding says exactly which state the control can update. In TypeScript a reusable design-system component can also hide this wiring. Frame gives you that vocabulary from the first component. [Build a counter with this control](start.md).

## Try a save that arrives late

Press **Save**. While the request is pending, change the draft to *After the rain*. Now reject the original save. Watch the heading roll back and the new draft stay where you typed it. Save again and accept the change.

<!--save-->

The two reply buttons stand in for a server. The editor above runs compiled Frame. Both outcomes are covered by [executable tests](Save.test.frame).

## What the compiler checks

```frame
single action save() {
    let proposed = draft.trim()
    optimistic {
        title = proposed
    }
    let accepted = try await titles.save(proposed) recover {
        Conflict => fail "The title changed elsewhere. Your draft is still here."
        ReadOnly => fail "The document is read only."
    }
    edit {
        title = accepted
    }
}
```

The optimistic edit owns the heading. The draft stays outside that edit. The runtime restores the prior heading after a refusal. A successful response updates only the heading, leaving newer typing untouched. The separation of those two fields is a design decision the developer makes.

Change the refusal type to add a third case, `Archived`. The compiler flags the incomplete `recover` block with `E0604 Missing case Archived`. It also refuses to let a write use an automatic retry policy intended for reads. The runtime cannot tell you whether a server really saved the change. The host is responsible for that contract.

See the [complete component](Save.frame) and [recovery guide](recovery25.md). Run the example from the SDK directory with `node bin/frame.mjs test docs/Save.test.frame`.

## Why not just TypeScript?

A well-designed TypeScript app can do all of this. A discriminated union and an exhaustive switch can already catch a missing refusal. Frame makes the same rules apply across your components, the generated host types, the test runner and the debugger.

| Question | A React and TypeScript approach | What Frame supplies |
| --- | --- | --- |
| Can this helper read the clock during render? | Follow the implementation, lint rules and team conventions. | Unverified imports require explicit effects and stay out of ordinary view expressions. |
| What happens if the older search finishes last? | Use a query library or coordinate abort signals and request IDs. | A latest read owns cancellation and discards superseded results. |
| Which optimistic changes should roll back? | Use a mutation handler with a snapshot or a reducer. | Declare the fields in the optimistic edit. Frame tracks overlapping changes to those fields. |
| How do I reproduce a rejected save? | Mock the transport and coordinate the timing with the UI test. | Capture the pending operation in a Frame test and choose exactly when to reject it. |
| Can I inspect the intermediate state safely? | Instrument the store and separate I/O from state replay. | Seek through recorded Frame checkpoints without repeating host effects. |

## Where it earns its keep

A search page, issue editor or checkout with several pending states gives Frame room to help. Start with one such component inside an existing React host. Measure how easily a teammate can add a new error case and reproduce a race. Relay and Tidepress are two examples in the SDK archive.

Once Frame is in a project, its built-in controls can pay off even in small components. For a single static card or a team with an established design system, adding a new language and build step may cost more than it saves. Frame ships runtime code and has a smaller ecosystem. React controls, network adapters, authorization and durable storage still need conventional implementation and testing. The candidate makes no blanket speed or bundle-size claim.

[Build your first app](start.md) or [integrate a Frame component with React](react-start.md).
