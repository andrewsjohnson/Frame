# Direct React builds

Try Direct for a control with local state or a fixed checklist. React mounts the component, hydrates it and delivers events. Frame emits JavaScript handlers for the fields that can change, so an eligible component can skip shipping Frame’s expression evaluator. This experiment is opt-in for each build.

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

## Controls with derived values

Try adding `enabled: !active` to the Add button and `if active { Text("Paused at {score}") }` below the row. When you turn on either toggle, the button becomes disabled and the message appears. React handles mounting and removing the conditional content. The compiler keeps the other controls in place and synchronizes newly mounted controls with the latest state.

- A single local component can use integer and boolean state with derived `let` fields. Props with literal defaults may initialize state. A live prop dependency selects the regular build.
- A parameterless action can make several assignments in one `edit`. Later assignments see earlier state writes. An edit cannot read derived fields. The handler recomputes affected derived fields once in declaration order after the assignments finish.
- Arithmetic includes `min`, `max`, `clamp`, addition, subtraction, multiplication, negation, and division or remainder by nonzero integer literals. Signed integer math wraps at 32 bits. A variable divisor selects the regular build so an error can roll back the entire edit.
- Views can use comparisons, boolean logic, `if` and `else`, plain layouts, titles, text, buttons with changing captions or enabled state, static-caption toggles and fixed integer sliders.

## Fixed checklists

Pass a list of records as the only required prop. Use one immutable key per item. Direct maintains the checked value per row and updates the count by one when a checkbox changes. The initial mount validates and reads the whole list. An edit leaves the other rows alone.

```frame
record Issue { id: Int, title: String, closed: Bool }

component Issues(initial: List<Issue>) {
    state issues = initial
    let remaining = count(filter(issues, issue => !issue.closed))

    view {
        Title("{remaining} open")
        for issue in issues key issue.id {
            Row {
                Text("#{issue.id} {issue.title}")
                Toggle("Closed", bind issue.closed)
            }
        }
    }
}
```

The checklist path accepts one fixed list, one keyed loop and one static-caption toggle per row. Fields can be `Int`, `String` or `Bool`. Row captions may read immutable fields. The optional count can cover all rows, checked rows or unchecked rows. Duplicate keys and invalid input still produce runtime errors. Inserting, removing or reordering records, changing row captions, combining checklists with other state, and more complex filters select regular output.

## Recognize a fallback

Replace `score * 2` in the first example with `score / score`. Rebuild with `--direct` and a fresh output name. A **Direct fallback** message means the entire source compiled through the regular renderer. Frame checks the entire tree before emitting specialized code. It caps expansion at 128 view definitions and 4,096 scalar expression visits, with additional limits on the number and size of generated handlers.

Data loading, server actions, dynamic styles and source maps also select regular output. The CLI accepts the flag for `react` and `react-client`. The default build, Vite, RSC and the live editor keep their existing behavior.

## Check the tradeoff

Measure your production bundle after minification and compression. A standalone module and a host that already shares Frame code can yield different savings. Run the same interactions in each build and confirm the visible results. A small counter cannot establish how a whole app performs.

For [expression and DOM profiling](profiling.md), keep a regular build. A specialized module rejects `configure({ onProfile })` so a missing trace cannot be mistaken for zero work. The regular [update plan](updates.md) still describes which fields can affect the view.
