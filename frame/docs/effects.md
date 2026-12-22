# JavaScript effects in Frame 0.19

Use a Frame function for deterministic calculations, a resource for a render-driven asynchronous read, and an action for work started by an event. Keep the result of external work as data. That lets the UI render again and the debugger restore state without repeating the external call.

## What changed

In 0.18, a synchronous JavaScript signature was enough to call a function from a view. A function returning a string could also read the clock, write to storage or do both. A package can execute code at module initialization, even when its exported function is never called. Both stages matter.

Frame now tracks the **type**, **possible effects** and **evidence for the claim** separately. The default applies equally to inferred TypeScript signatures and explicit `js fn` declarations. Existing programs that rely on implicit purity need a migration.

| Import clause | Where it can run | How Frame handles the implementation | Strict audit |
|---|---|---|---|
| `now` | A direct action step with explicit `Foreign` | Unknown behavior. Load on demand. | Pass |
| `now !{Time}` | A direct action step with `Time` | Developer declares an upper bound. Load on demand. | Fail until the full `Foreign` effect is retained or the dependency is removed |
| `label pure` | Any ordinary expression | Check and embed a small local expression. Fail if unsupported. | Pass |
| `titleCase as title assume pure` | Any ordinary expression | Developer vouches for both the function and module startup. Use a static import. | Fail |

The strict policy rules out relying on narrower, unverified claims. It permits arbitrary external work when the caller explicitly accepts the full `Foreign` effect. It does not provide process isolation. A policy that bans arbitrary external code can additionally reject entries with `Foreign` in the JSON report.

## Read once per event

[Clock.frame](../examples/interop/Clock.frame) uses a module that reads the clock and a checked label formatter. TypeScript supplies both signatures.

```frame
import { now } from "./clock.mjs"
import { label pure } from "./label.mjs"

component Clock() {
    state stamp = "No reading yet"

    single action sample() !{Foreign, Async, Fail, State} {
        let reading = try await now()
        edit { stamp = label(reading) }
    }

    view {
        Text(stamp)
        Button("Read clock", onPress: sample)
    }
}
```

From the SDK root, run the following commands.

```sh
node bin/frame.mjs docs effects
node bin/frame.mjs effects examples/interop/Clock.frame --strict
node bin/frame.mjs effects examples/interop/Inferred.frame --json
node bin/frame.mjs build examples/interop/Clock.frame --target react -o Clock.mjs
```

The clock module loads when the action reaches the step, even though the function itself is synchronous. Module loading can suspend and fail, so Frame always adds `Async` and `Fail`. A supported TypeScript `Promise<T>` becomes a result of type `T` at this step. For explicit signatures, declare the resolved result. Frame validates the inputs and the resolved value even if the caller discards it.

A second dispatch of the same `single action` while it is pending returns false. On error, the action records the failure in its status and skips later steps. Already completed external work and earlier edits are not rolled back. Disposing a component suppresses a late result. It cannot cancel arbitrary JavaScript that has started. History navigation waits for pending work. It restores state snapshots and never dispatches the action as part of a seek. A new press is a new event.

## How to choose a contract

1. Start with the plain import. Calls belong directly after `try await` in a `single action`. Include `Foreign` in the action's allowed effects. An unused import needs no permission. A normal function, initializer, render expression, action argument, callback or edit cannot invoke or capture this function. Aliases and chains follow the same rules.
2. If your team maintains a narrower contract, write it on the imported name. An explicit signature can use `js fn now() -> String !{Time} from "./clock.mjs"`. The supported external names are `Time`, `Random`, `Storage`, `Network`, `Log`, `DOM` and `Foreign`. Include module startup and transitive calls. Frame checks action annotations against that set. Without an action annotation, it infers the set unless it contains `Foreign`. An empty import set is an error. Add `Foreign` alongside known effects to keep uncertainty explicit.
3. For a small local deterministic adapter, request `pure`. For richer logic, prefer implementing it in Frame. A statement about purity in a declaration file, package metadata or a passing test never earns checked status.
4. Use `assume pure` only after reviewing the function, initialization and dependencies for determinism, observable writes and hidden inputs. A false claim can cause repeated side effects during rendering. Revisit it after upgrades. Frame rejects an action call from the same directly identified module as an eager assumption. It cannot find every runtime alias or transitive dependency of a trusted package.

A JavaScript step follows the ordinary action snapshot rules. Capture pre-event values before suspension and apply returned data to the latest state inside an edit. Server mutations retain their separate optimistic protocol. A single action cannot mix that protocol with JavaScript steps.

## What the verifier checks

The Node compiler parses one local `.mjs` module up to 64 KiB, using the SDK's TypeScript parser without executing the file. The file must contain exactly one named exported synchronous function with simple parameters matching the declared arity. All declared arguments and the result must be `String`, `Int` or `Bool`.

The body must be a single return expression with parameters, string, boolean or safe integer literals, parentheses, conditional expressions and the operators `+`, `-`, `*`, `===`, `!==`, `<`, `>`, `<=` and `>=`. The checker visits both branches. It rejects imports, top-level work, global names, property access, calls, writes, defaults and unsupported syntax. It limits expressions to 128 nodes and nesting depth 32.

Frame lowers the expression to data and evaluates it with normalized primitive inputs. The emitted program never imports the original checked file. Rebuild to pick up source changes. This makes the checked behavior stable even if the original module is replaced. Result range, size and type errors remain possible. Purity concerns observable effects and determinism, not a guarantee of successful evaluation.

## Review and migration

`frame effects App.frame` checks the project, lists resolved imports and shows paths from components, actions and exported functions. Use `--json` for tooling. `--strict` exits unsuccessfully for every assumed pure import and every declared effect set that omits `Foreign`, even for unused declarations. The report covers imports in the linked project. It does not inspect an installed package's internal dependency graph. A program with an illegal call fails compilation first.

| Diagnostic | Remedy |
|---|---|
| E1901 | Move an unknown or effectful call to an action or supply evidence for a pure adapter. |
| E1902 | Correct the contract, use the right call form, or await a promise in an action. |
| E1903 | Simplify the local adapter, express it in Frame or keep its effects unknown. |
| E1904 | Explicitly allow `Foreign` on this action. |
| E1905 | Separate the eagerly loaded dependency from the action module. |

A runtime probe can refute a claim on a particular execution. It cannot certify all branches. Frame 0.20 adds [built-in time and random reads](capabilities.md) with host controls. Frame 0.21 propagates those built-in effects through [Frame callbacks](callbacks.md). Broader JavaScript inference remains a proposal.

## Design references

- [React's rules for components and Hooks](https://react.dev/reference/rules/components-and-hooks-must-be-pure) explain repeated rendering and event handlers.
- [TypeScript declaration files](https://www.typescriptlang.org/docs/handbook/2/type-declarations.html) describe a module's public types.
- [ES module imports](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Statements/import) explain evaluation order and module side effects.
- [Koka's book](https://koka-lang.github.io/koka/doc/book.html) illustrates how higher-order functions can carry callback effects. Frame currently accepts only pure callbacks in ordinary computations.
- [Flix's unchecked casts](https://doc.flix.dev/unchecked-casts.html) illustrate making trust decisions visible at the point of use.
