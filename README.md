![Frame](media/frame.svg)

# A programming language built around React

**[1.0.0 stable](frame/docs/compatibility.md)** · [Get started](#get-started) · [↓ Playground](https://github.com/andrewsjohnson/Frame/raw/refs/heads/main/frame/demo/Playground.html) · [↓ Handbook](https://github.com/andrewsjohnson/Frame/raw/refs/heads/main/frame/demo/Handbook.html) · [Add to React](frame/docs/react-start.md)

Frame turns typed components into React 19 modules with TypeScript declarations. Write a slider in one line. Give a save button a rollback policy. Let the compiler tell you when you’ve missed a way the server can say no.

```frame
component Counter(initial: Int = 0) {
    state count = initial
    state step = 1

    action increment() {
        edit { count += step }
    }

    view {
        Title("Count is {count}")
        Slider("Step", bind step, range: 1..10)
        Button("Add {step}", onPress: increment)
    }
}
```

`bind step` connects the labeled slider to numeric state. Move it to 3 and the button reads **Add 3**. Press it twice and the title reads **Count is 6**.

**Try it without installing anything.** [Download the playground](https://github.com/andrewsjohnson/Frame/raw/refs/heads/main/frame/demo/Playground.html), open the HTML file in a desktop browser and select **Counter**. The playground version also has a doubled readout and a reset button.

## Why a language?

A good React component library can give you a slider this concise. The case for a language gets stronger when two things happen at once.

Suppose you save **Blue hour** and keep typing **After the rain**. The server rejects the first save. Which changes should the editor undo?

![The heading reverts to High tide after a rejected save. The draft still says After the rain, and the next save succeeds.](media/save.gif)

In Frame, you choose what rolls back by choosing what goes inside `optimistic`. Here the action changes the heading and leaves the draft alone. The handbook runs the compiled editor with two buttons standing in for the server.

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

Add `Archived` to the server’s refusal type and the compiler points to this action with **`E0604 Missing case Archived`**. You can also test the timing directly. Frame’s test runner lets you hold a request open, type into the editor and reject that exact request.

[Read the component](frame/docs/Save.frame) · [See both tests](frame/docs/Save.test.frame) · [Download the interactive handbook](https://github.com/andrewsjohnson/Frame/raw/refs/heads/main/frame/demo/Handbook.html)

### What changes for a TypeScript developer?

| When you want to… | In Frame |
| --- | --- |
| Compose a layout | Pass a label as the first argument or put children in braces. [Named slots](frame/docs/arguments.md) give a card separate areas for a header, body and tools. |
| Handle overlapping searches | A [latest read](frame/docs/cancellation.md) cancels superseded work and ignores stale results. |
| Call a JavaScript helper during render | The compiler treats unknown code as effectful by default. It can check a small local helper, and [strict audits](frame/docs/effects.md) flag unverified purity claims. |
| Debug an interaction | Step back through state changes in the [playground](frame/demo/Playground.html) without repeating external calls. |

[Compare the same slider in Frame](frame/docs/Step.frame) and [React with TypeScript](frame/docs/Step.tsx), or read [the design rationale](frame/docs/why.md).

## Get started

Use **Node.js 20+** for the CLI. The repository includes the compiler and the standalone React runtime.

```sh
git clone https://github.com/andrewsjohnson/Frame.git
cd Frame
node frame/bin/frame.mjs init hello-frame
cd hello-frame
node ../frame/bin/frame.mjs test
node ../frame/bin/frame.mjs dev App.frame --port 4141
```

Expect two passing tests and seven assertions. Open the address printed by the dev server and edit `App.frame`. The starter includes [project guidance for coding agents](frame/docs/starter-agents.md).

### Bring one component into an existing app

From `hello-frame`, build the starter as a React module and a matching declaration file.

```sh
node ../frame/bin/frame.mjs build App.frame --target react --source-map -o Counter.mjs
node ../frame/bin/frame.mjs build App.frame --target types -o Counter.d.mts
```

Copy both files into your app’s `src/frame/` directory. In `src/Dashboard.tsx`, use the generated component like any other React component.

```tsx
import Counter from './frame/Counter.mjs'

export default function Dashboard() {
  return <Counter initial={12} />
}
```

[First app walkthrough](frame/docs/start.md) · [React integration](frame/docs/react-start.md) · [TypeScript interop](frame/docs/typescript.md) · [Server rendering](frame/docs/server.md)

## Built with Frame

Open either app from your clone or download the standalone HTML file. Both include sample data and run locally.

| [Relay](Relay/README.md) · Issue tracker | [Tidepress](frame/examples/tidepress/README.md) · Print studio |
| --- | --- |
| [![Relay issue list with filters, owners and priorities](media/relay.png)](media/relay.png) | [![Tidepress wave print with palette and density controls](media/tidepress.png)](media/tidepress.png) |
| [Download Relay](https://github.com/andrewsjohnson/Frame/raw/refs/heads/main/Relay/Relay.html) · Press **J** or **K** to move, **Enter** to edit and **X** to select issues for a bulk change. | [Download Tidepress](https://github.com/andrewsjohnson/Frame/raw/refs/heads/main/frame/demo/Tidepress.html) · Start a 4000 × 2160 PNG export, then change the palette. The export keeps the colors you chose at click time. |

<details>
<summary>Try a two-tab conflict in Relay</summary>

From the repository root, serve Relay locally so both tabs share browser storage.

```sh
python3 -m http.server 8180 --bind 127.0.0.1 --directory Relay
```

Open [Relay](http://127.0.0.1:8180/Relay.html) twice. Start a new issue in each tab before saving either. Save the first, then choose **Review changes** and **Keep my draft** in the second. The second draft gets the next available issue number. For an existing issue, the same choice preserves your draft for review and an explicit save.

</details>

## Explore the project

- **Learn the language** with the [language guide](frame/docs/language.md), [editor setup](frame/docs/editor.md) and [testing guide](frame/docs/testing.md).
- **Explore the implementation** in the [SDK](frame/README.md) and [compiler notes](frame/docs/implementation.md). To work on the compiler, use Node 22 or 24 and run `npm test` inside `frame/`. Relay has its own lockfile. Run `npm ci` and `npm test` inside `Relay/`.
- **Upgrade to 1.0.0** using the [1.x compatibility contract](frame/docs/compatibility.md). RC4 projects need only a rebuild. Keep the compiler, generated modules, declarations and runtimes together.
- **Review release coverage** in the [verification record](frame/docs/roadmap.md). [Manual device checks](frame/docs/device.md) remain for Safari on Apple hardware, VoiceOver, high zoom and native input. Tidepress can pause during PNG encoding if the browser blocks workers.
