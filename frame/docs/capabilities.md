# Time and randomness

Frame 0.20 introduces two built-in operations for capturing a value at a specific point in an event. The compiler knows their signatures and effects. Both work in the interpreter, React builds and standalone HTML. They require no imports.

[Dice.frame](../examples/Dice.frame) records a roll and the time it happened in the same state update.

```frame
action roll() !{Random, Time, State} {
    let value = perform random.int(1, 6)
    let stamp = perform clock.now()
    edit {
        face = value
        lastRoll = stamp
    }
}
```

| Operation | Result | Effect | Default |
|---|---|---|---|
| `clock.now()` | `String` | `Time` | UTC timestamp such as `1970-01-01T00:00:02.050Z` |
| `clock.instant()` | `Instant` | `Time` | The same moment as a typed [exact moment](language.md#dates-and-moments) |
| `random.int(min, max)` | `Int` | `Random` | Random integer from min through max, both inclusive |

## Why perform is a separate step

A render can repeat. A pure helper can be called by a render, and an edit can be reapplied against a different pending state. A direct `let name = perform operation(...)` step makes the read occur once when dispatch reaches that step. Use the captured data as often as needed. A component that needs to refresh over time still needs an event. Reading the clock creates no timer or subscription.

- Each operation is synchronous. A normal action can perform it. An effect annotation is optional and must include the operation's effect if present.
- Arguments are ordinary expressions checked against the event snapshot. The usual restrictions on reading state after suspension still apply. A server mutation can capture these values before its optimistic block.
- The checker rejects host reads in views, initializers, pure helpers and edits. In 0.21, [performed helpers](callbacks.md) can use callbacks that read from the host. A function named `perform` can still be called normally.
- Unknown operations produce E2001. Inverted literal bounds produce E2002. Invalid bounds computed at runtime fail before drawing a number.
- Standalone HTML works offline. Native terminal builds reject these operations. Only the client side of a React Server Components tree can own actions.

## Replay and tests

Open [Dice.html](../demo/Dice.html) locally. Roll twice, go back one step and compare the read counts. Going forward restores data without another clock or random read. Rolling from an older snapshot starts another branch. Future events sample the providers again. Rewinding restores Frame state, leaving provider state alone.

The Frame test runner starts each case with a virtual clock at the Unix epoch. Advancing time moves the same clock used by resources. Each case has a deterministic random sequence seeded with 1 and shared by its components. The [Dice tests](../tests/Dice.test.frame) check two rolls and a fresh start.

```sh
node bin/frame.mjs docs capabilities
node bin/frame.mjs effects examples/Dice.frame --strict
node bin/frame.mjs test tests/Dice.test.frame
node bin/frame.mjs build examples/Dice.frame --target html -o dice-app.html
node demo/build-dice.mjs
```

The HTML build creates the standalone component. The last command rebuilds the separate demonstration with the history controls and read counts.

## Host configuration

The default providers use `Date.now` and `Math.random`. Use random integers for UI behavior such as samples or shuffling. The React module's `configure` function and the interpreter's `mount` accept the following options.

```ts
const App = configure({
  capabilities: {
    time: () => 2050,
    random: () => 0.5
  }
})
```

The time provider returns integer Unix milliseconds in the JavaScript Date range. The random provider returns a finite number at least zero and less than one. The example yields a roll of 4 and the timestamp `1970-01-01T00:00:02.050Z`. Both providers are synchronous. Invalid results and inverted runtime bounds raise R2002. An earlier committed edit is preserved if a later read fails.

Pass `false` for either provider to deny that capability. Mounting a component whose actions require the disabled operation raises R2001, even before any interaction. The host chooses the providers at mount time. The debugger and tests can supply replacements without changing Frame source.

The strict audit labels these operations `builtin` and reports the paths through component and model actions. It checks which operations Frame code can invoke. Host-supplied callbacks and the host environment remain trusted. Disabling a built-in has no effect on arbitrary JavaScript imported separately. The [JavaScript effect rules](effects.md) still apply to those imports, including the explicit Foreign requirement for unknown calls.
