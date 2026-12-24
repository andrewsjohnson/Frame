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
- Plain text, titles, simple buttons, static-caption toggles and fixed integer sliders in an unstyled layout. Buttons may change their caption. A parameterless action may edit one field.
- Integer addition, subtraction, multiplication, negation, comparisons and boolean logic retain Frame’s scalar behavior. Signed integer math wraps at 32 bits.
- The emitter bounds its work to 128 views and 4,096 scalar expression visits. It checks the complete component before selecting Direct.

Try adding `enabled: score > 0` to the Add button. Rebuild with `--direct` and a fresh output name. A **Direct fallback** message means the same source compiled through the regular renderer. Conditional views, keyed lists, data loading, server actions, dynamic styles and potentially failing arithmetic such as division also take that path. Source maps always select regular output. The CLI accepts the flag for `react` and `react-client`. The default build, Vite, RSC and the live editor keep their existing behavior.

## Check the tradeoff

Measure your production bundle after minification and compression. A standalone module and a host that already shares Frame code can yield different savings. Run the same interactions in each build and confirm the visible results. A small counter cannot establish how a whole app performs.

For [expression and DOM profiling](profiling.md), keep a regular build. A specialized module rejects `configure({ onProfile })` so a missing trace cannot be mistaken for zero work. The regular [update plan](updates.md) still describes which fields can affect the view.
