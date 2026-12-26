# Test a component in Frame

[Host operation tests](capabilities.md) use a virtual clock and a fresh deterministic random sequence in each test case.

A test imports one Frame program. Each case starts with a fresh component tree, cache, set of pending requests and virtual clock. The application build never imports tests.

Save this as `tests/Quick.test.frame` in a copy of the SDK.

```frame
import "../examples/Counter.frame"

test "Adding one updates the derived value" {
    mount Counter()
    expect disabled Button("Reset")
    press "Add 1"
    expect Title("Count is 1")
    expect Text("Doubled = 2")
    expect enabled Button("Reset")
}
```

```sh
node bin/frame.mjs check tests/Quick.test.frame
node bin/frame.mjs test tests/Quick.test.frame
node bin/frame.mjs test --changed --explain
node bin/frame.mjs catalog tests/Quick.test.frame
```

The last command runs the suite and writes a [component catalog](catalog.md) to standard output. A failed assertion exits with status 1 and keeps its failure in the JSON. A parse or type error stops before execution. A clean `check` means the names, data and assertions type-check. It does not mean the assertions passed.

## Write a case

Choose a unique quoted title and start each case with one `mount`. Supply literal arguments by position or name. Omitted optional inputs use their defaults. Use typed data such as integers, booleans, colors, strings, records, lists and variant constructors. Write a `Date`, an `Instant`, a `TimeOfDay` or a `DateTime` as quoted text, the way a server sends it, and a `Duration` as `90min`. Wrap a component that expects callbacks or bindings in a small Frame component that supplies them. Each case needs at least one `expect`.

| Step | What it does |
| --- | --- |
| `mount Counter(initial: 7)` | Start a Frame client component with known inputs. |
| `mount Posted() at "2026-03-08T02:00:00Z" in "Asia/Tokyo"` | Start at a chosen moment, for a reader in a chosen zone. See [Dates and the present moment](#dates-and-the-present-moment). |
| `press "Add 1"` | Invoke one enabled button with this exact label. |
| `enter "sea" into "Search presets"` | Replace and commit one text field, including a field configured to commit on blur. |
| `choose "Utah" from "State"` | Choose one option of a `Select` by its visible text. Use the placeholder text to clear an optional field. |
| `advance 300ms` | Move the clock forward. Use a whole duration from 0ms to 24h in ms, s, min or h. |
| `let req = take api.search("sea")` | Claim the first pending call with this name and these arguments. |
| `expect req.aborted == true` | Check the captured request’s abort signal before resolving or rejecting it. See [Lookup.test.frame](../tests/Lookup.test.frame) for a late reply after cancellation. |
| `resolve req with []` | Supply a checked response to a read or write. |
| `reject req with "Offline"` | Supply an error to the same handle. |
| `expect Title("Count is 1")` | Find at least one matching widget in the rendered Frame tree, including nested components and slots. |
| `expect Time("3 minutes ago")` | Find a `Time` by the words a reader sees. |
| `expect absent Spinner()` | Require no spinner. Omit a widget label to match any label. |
| `expect disabled Button("Reset")` | Require exactly one matching control and check its state. `enabled` works too. This covers `Button`, `Select`, `TextField`, `Toggle`, `Slider` and `Palette`. A step cannot press, enter into or choose from a control that is off. |
| `expect ErrorText("Enter your full name")` | Find error text, including a field's own `error:`. |
| `press "Price"` | Press a table header that sorts. It reads as a button with the column's name. |
| `press "Select Amoxicillin"`, `press "Select all rows"` | Choose a table row, or every row shown. Check the result with `expect state.picked == [2]`. |
| `press "Next"`, `expect Text("Page 2 of 14")` | A `Pager` reads as its two buttons and the page between them. At either end, `expect disabled Button("Next")`. |
| `expect calls api.search == 1` | Count actual calls started since mount, including ones later canceled. |
| `expect state.count == 1` | Check a typed field on the mounted component. |
| `expect save.pending == false` | Read action status. Use `expect save.error == none` or a string to check its error. |

Every step processes due work at the current virtual time. Only `advance` moves that time forward. Each handle settles once. Answer every live request before the end of a case. A canceled call can still receive a late response if you captured its handle first. The host never talks to a real server.

In a parallel read test, take every request before resolving the first one. This proves that each provider started without waiting for its siblings. Resolve the replies in a different order and check state between replies. [Departures.test.frame](../tests/Departures.test.frame) also checks the sibling abort signals after a failure.

## Control time and reply order

This case from [Search](../tests/Search.test.frame) would fail if the request started even one millisecond early.

```frame
import "../examples/Search.frame"

test "The search waits until the last millisecond" {
    mount Search()
    enter "sea" into "Search presets"
    advance 299ms
    expect calls api.search == 0
    expect Spinner("Searching presets…")
    advance 1ms
    let lookup = take api.search("sea")
    resolve lookup with []
    expect Text("No matches. Try ocean, ember or iris.")
    expect absent Spinner()
}
```

[Rename](../tests/Rename.test.frame) captures two writes, resolves the second one, answers the refreshed read and rejects the first write late. It checks both the visible title and the save status. [Tasks](../tests/Tasks.test.frame) edits a filtered row. [Library](../tests/Library.test.frame) follows imports. [Styles](../tests/Styles.test.frame) checks a child event and the resulting text.

## Dates and the present moment

A test has its own present moment and its own reader. Neither comes from the machine that runs it, so a case gives the same result on a laptop in Sydney and a build server in Oregon.

Set them after `mount`. `at` takes a moment with `Z` or an offset. `in` takes a zone name such as `America/Los_Angeles`, an offset such as `+05:30`, or `UTC`. Leave either one out, and the case starts at the Unix epoch, 1970-01-01T00:00:00Z, read in UTC.

```frame
import "./fixtures/Posted.frame"

test "A reader in Los Angeles sees their own evening" {
    mount Posted() at "2026-03-08T02:00:00Z" in "America/Los_Angeles"
    let posts = take feed.posts()
    resolve posts with [Post(title: "Tide tables", sent: "2026-03-08T01:30:00Z", due: "2026-03-07")]
    expect Time("Mar 7, 2026, 5:30 PM")
    expect Time("30 minutes ago")
    expect Time("today")
    advance 30min
    expect Time("1 hour ago")
    expect absent Time("30 minutes ago")
}
```

This is [Posted.test.frame](../tests/Posted.test.frame). The same post reads "yesterday" to a reader in Tokyo, and the file checks that too.

- `expect Time("…")` matches the words a reader sees. That covers the two kinds only a browser writes, which are a relative time and an `Instant` with no `zone`.
- `advance` is the only thing that moves the moment. Relative words follow it at once. A test does not wait for the ten-second check a page uses.
- `perform clock.instant()` and `perform clock.now()` return the same moment, so a value the program stamps agrees with the words on screen.
- Some languages put a narrow space inside a date, such as the one before AM. Write an ordinary space. A `Time` matches either.
- A recorded view keeps the words the run saw, so a trace or a [catalog](catalog.md) is the same on every machine.

## Debug a failure

In the playground, choose **Tests** for any of these examples. The test editor has its own drafts, completions and diagnostics. Edit one expected title and press **Run tests** or Ctrl+Enter. **Go to failure** selects the failing instruction. Select a case to see its trace and choose any step to jump to source. On a phone use **Test source**, **Results** and **Catalog**. Changes clear previous results. Restore test source to return to the example.

Tests run the current compiled version in isolation. Existing preview state and local writes stay separate. The test host covers the Frame widget tree, bindings, keyed children, slots, typed reads and writes. Use browser and host integration tests for CSS layout, focus, real React adapters, external storage, server rendering and authorization. The host cannot press arbitrary DOM nodes or mount a server page.

## Run from a project

Run at the project root. The relative import must resolve to a regular `.frame` file inside the project. Use `tests/**/*.test.frame` for discovery. An explicit file can also be run by path. The change detector follows the target's imports and runner dependencies automatically. [Additional Node inputs](implementation.md#test-inputs) belong in `tests/inputs.json`.

The SDK exports `parseTests(text)`, `checkTests(text, ir)` and `await runTests(text, ir, { trace: true, signal })`. Supply the compiled target for the import. The CLI resolves it for you. The report includes counts and one result per case. A trace adds source offsets, virtual times, visible widget summaries and mutation events. Steps that can change the screen also carry a read-only rendering of the widget tree. Keep traces local if inputs are sensitive.


## Testing typed recovery

For sources with a declared failure type, use a case of that type when rejecting a captured handle. For example, `reject first with Delayed(12)` supplies an integer payload. Untyped sources still accept error strings. Use `advance` to cross a retry delay and `take` to capture the next attempt. Each attempt has its own handle. See [Arrivals.test.frame](../tests/Arrivals.test.frame) for timing, cancellation and exhausted retries.

## Frame tests inside a React application

A test can explicitly omit external React controls while keeping Frame state, bindings, actions and widgets live. Append `stub react` to the mount step. The test runner skips each React control and any content owned by that control. Recorded views omit those controls too. A normal mount still reports an error if a React host is required.

See [the print editor tests](../tests/Tidepress.test.frame). They check typed refusal, a new draft during an in-flight save and bounded read recovery. [The browser checks](../examples/tidepress/verify-browser.mjs) exercise the real controls, graphics, focus and exports.
