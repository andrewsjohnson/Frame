# Direct React builds

Try Direct when a small control owns its state and you care about how much JavaScript reaches the browser. React still mounts the component, hydrates it and delivers events. Direct emits individual JavaScript handlers for the fields that can change, so an eligible control can skip shipping Frame’s expression evaluator. This experiment is opt-in for each build.

## Compare two builds

Save the following example as `Score.frame` in a React project.

```frame
component Score(start: Int = 9, ready: Bool = false) {
    state score = start
    state active = ready
    let doubled = score * 2
    let visible = (doubled >= 0 && !active) || score == 0

    action plus() { edit { score += 1 } }
    action flip() { edit { active = !active } }

    view {
        Column {
            Title("{score} / {doubled} / {visible}")
            Row {
                Toggle("On", bind active)
                Toggle("Mirror", bind active)
                Button("Add {score}", onPress: plus)
                Button("Flip", onPress: flip)
            }
        }
    }
}
```

Build the same source twice. Use your installed Frame CLI or replace `frame` with `node /path/to/frame/bin/frame.mjs`.

```sh
frame build Score.frame --target react -o Score.mjs
frame build Score.frame --target react --direct -o Score.direct.mjs
frame build Score.frame --target types -o Score.direct.d.mts
```

The second command should report **Direct · specialized React output**. The generated module has the same default component export. Import it from a TypeScript host.

```tsx
import Score from './Score.direct.mjs'

export default function Practice() {
  return <Score start={7} ready={false} />
}
```

At first the heading reads **7 / 14 / true**. Press **Add 7**. The compiler knows that changing `score` can change `doubled`, then `visible`. The handler computes both before it updates the heading and button caption. Click either checkbox to update both checkboxes and the final value in the heading. Each mounted component owns independent state. Changing the initial props later does not reset a mounted score.

## Which components qualify?

- One local component with integer or boolean state, literal prop defaults, and simple derived fields. A prop may initialize state. Live prop dependencies use the regular build.
- Plain text, titles, buttons, static-caption toggles and fixed integer sliders in an unstyled layout. A button may change its caption, and `enabled:` may turn it on and off. A parameterless action may edit up to 16 fields in one `edit`, with `=`, `+=`, `-=` and `*=`. The assignments run in order, and each reads what the ones before it wrote.
- Integer addition, subtraction, multiplication, negation, comparisons and boolean logic retain Frame’s scalar behavior. Signed integer math wraps at 32 bits.
- The emitter bounds its work to 128 views and 4,096 scalar expression visits. It checks the complete component before selecting Direct.

Try changing `score += 1` to `score = score / 2`. Rebuild with `--direct` and a fresh output name. A **Direct fallback** message means the same source compiled through the regular renderer, and it says why.

| Message | What to look for |
| --- | --- |
| division, which can fail | `/` or `%`. An edit must not be able to stop halfway |
| a value that is not an Int or a Bool | Text, a list, a record or a `Float` in state, a `let` or a caption |
| the input is not an Int or a Bool with a written default | Any other kind of input, or one without a default |
| a live binding reads a prop | A view or `let` that reads an input directly. Copy it into state first |
| a view that appears or repeats | `if`, `for` or `match` in the view |
| a styled view | A style block, a part or a mode on a control |
| the control, or the layout | A control outside the list above, or an argument Direct does not handle |
| the action takes an input or does more than one edit | An action with parameters, a branch, a server call or two `edit` blocks |
| an expression Direct does not write | A function call or a lambda |
| the component needs the general renderer | Keyed rows, data loading, several components, or anything the [local renderer](updates.md) also declines |
| the slider range must ascend | A range such as `9..1`. The regular build reports it with its source location |

A design system, server writes, more than 128 views or more than 4,096 expression steps also fall back. Source maps always select regular output. The CLI accepts the flag for `react` and `react-client`. The default build, Vite, RSC and the live editor keep their existing behavior.

## Check the tradeoff

Measure your production bundle after minification and compression. Alone on a page, Direct saved 6.3 to 6.6 KB of gzip in three small components. Beside a component that needs the regular renderer it saved 0.3 to 0.5 KB, because Frame's runtime was already there. Run the same interactions in each build and confirm the visible results. A small counter cannot establish how a whole app performs.

In one shared-machine run, a press in a small component with gated buttons took about 5 microseconds in Direct, 12 in the regular build and 11 in hand-written memoized React. Hydrating 300 copies took about 16, 27 and 13 milliseconds. Those differences are real but small next to the work a page usually does, and the size saving disappears beside any other Frame component. That is why Direct remains an opt-in experiment for the CLI and is not offered through Vite. The benchmark notes in the source archive have the method and the raw numbers.

For [expression and DOM profiling](profiling.md), keep a regular build. A specialized module rejects `configure({ onProfile })` so a missing trace cannot be mistaken for zero work. The regular [update plan](updates.md) still describes which fields can affect the view.
