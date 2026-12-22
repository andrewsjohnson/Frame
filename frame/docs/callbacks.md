# Callback effects

A helper can run in a render with one callback and need a host capability with another. Frame infers this dependency from the helper body. You can keep its ordinary arrow type.

```frame
fn score(sides: List<Int>, value: (Int) -> Int) -> Int =
    reduce(sides, 0, (total, n) => total + value(n))

fn draw(sides: Int) -> Int !{Random} =
    perform random.int(1, sides)
```

[Pool.frame](../examples/Pool.frame) uses both forms with the same list of dice.

| Expression | When it runs | Random reads |
|---|---|---|
| `let maximum = score(dice, n => n)` | Pure computation | Zero, even on repeated renders |
| `let next = perform score(dice, draw)` | Inside the roll action | Three, one for each of 4, 6 and 8 sides |
| `edit { total = next }` | State update using the captured total | Zero |

The action needs `Random` for the call and `State` for the edit. The maximum is always 18. Rewinding and restoring a roll uses the saved total.

## What the checker knows

- A function that performs host reads must declare them after its return type. Its declaration bounds the operations in its own implementation, including named helper calls. A callback parameter can contribute additional effects when a caller supplies it.
- Frame follows parameter use through other helpers, including generic ones, and through built-ins such as `map`, `filter`, `sortBy` and `reduce`. An unused callback parameter contributes no reads when given a function reference or lambda. Expressions that compute arguments can still do work.
- The checker considers possible reads across branches. An empty list can require permission even if applying the callback happens zero times. The audit reports a path per operation, not an invocation count.
- The checker requires a performed call in an action to return concrete data. You cannot save an effectful callback for later, pass it to a pure render calculation or run it inside an edit. An ordinary call with an effectful callback fails even if the helper would ignore it. Use the performed form to check such a call.
- The supported host effects are synchronous [Time and Random](capabilities.md) on the interpreter, HTML and React targets. Event handlers, asynchronous operations, storage and [unverified JavaScript](effects.md) keep their existing rules. An annotation on a Frame function cannot certify a JavaScript import.

## Check a program

```sh
node bin/frame.mjs effects examples/Pool.frame --strict
node bin/frame.mjs test tests/Pool.test.frame
node demo/build-pool.mjs
```

The audit traces `Pool.roll → score → draw → random.int`. To try the diagnostic, remove `Random` from the action declaration while keeping `State`. Frame reports the missing effect (E0413). Removing the declaration on the entire action enables inference. The runtime still checks host permissions at mount.
