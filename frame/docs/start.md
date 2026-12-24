# Your first Frame app

Frame compiles typed components into React applications. You can try the starter in this guide, then create the same project on disk, run its tests and embed it in an existing React app.

## Try the starter

Move **Step** to 3 and press **Add 3** twice. The count should reach 6 and the doubled value should reach 12. **Reset** restores the initial count and leaves the step at 3.

<!--counter-->

## Create a project

Extract **Frame-1.4.0-preview.1.zip**. Open a terminal in the folder containing `frame` and `Relay`. The CLI needs Node 20 or newer. Node 22 or 24 also works for the two reference apps. The starter uses the compiler and React runtime bundled in the archive.

```sh
node --version
node frame/bin/frame.mjs --version
node frame/bin/frame.mjs init hello-frame
cd hello-frame
```

The second command should print `1.4.0-preview.1`. The initializer needs a new directory and creates three files.

| File | Purpose |
| --- | --- |
| `App.frame` | The Counter component, its helper function and its view |
| `tests/Counter.test.frame` | Two behavior tests covering updates and reset |
| `AGENTS.md` | Project guidance you can extend with local conventions |

All remaining commands in this chapter run inside `hello-frame`. Other chapters use `frame` as shorthand for the CLI. From this starter folder you can replace it with `node ../frame/bin/frame.mjs`.

## Check, test and open

```sh
node ../frame/bin/frame.mjs check App.frame
node ../frame/bin/frame.mjs test
node ../frame/bin/frame.mjs build App.frame --target html -o index.html
```

Expect one component and two passing tests with seven assertions. Open `index.html` directly in your browser. The file contains its own React runtime. Rebuilding over an existing output requires `--force`.

For live editing, run the following command, open the local address printed in your terminal, and leave that terminal running. Use Ctrl+C to stop the server.

```sh
node ../frame/bin/frame.mjs dev App.frame --port 4141
```

## Read the code

The starter has one component. Compare the state fields to the slider, label and buttons they drive.

```frame
fn double(n: Int) -> Int = n * 2

/// A small readout with a variable step. Reset restores the initial count.
component Counter(initial: Int = 0) {
    state count = initial
    state step = 1
    let twice = double(count)

    action increment() {
        edit {
            count += step
        }
    }

    action reset() {
        edit {
            count = initial
        }
    }

    view {
        Title("Count is {count}")
        Text("Doubled = {twice}")
        Slider("Step", bind step, 1..10)
        Row(gap: 12px) {
            Button("Add {step}", onPress: increment)
            Button("Reset", onPress: reset, enabled: count != initial)
        }
    }
}
```

- `initial` is an input. Its default lets the standalone app mount without a host supplying props.
- `state` holds local values. The slider writes to `step` through a binding.
- `let` derives a value. The view sees the updated `twice` after the action commits its edit.
- `action` handles a user event. The `edit` block applies related state changes together.

## Change one behavior

In `App.frame`, change `state step = 1` to `state step = 2`. The live button should now read **Add 2**. The original tests press **Add 1**, so running them demonstrates a failure. Update both button names in `tests/Counter.test.frame`, then change the first test to expect **Count is 2** and **Doubled = 4**. Rename the test to describe adding two.

```sh
node ../frame/bin/frame.mjs test --changed --explain
node ../frame/bin/frame.mjs fmt --check App.frame
```

Both tests should pass. To keep the standalone page in sync, rebuild with `--force`. Changing a source file does not rewrite previously exported files.

## Where to go next

- [Use React and TypeScript](react-start.md) to render the component in a host and check its props.
- [Read the language guide](language.md) for data types, styling and component rules.
- [Find the right CLI command](cli.md) for diagnostics, formatting and change impact.
- [Troubleshoot common problems](troubleshooting.md) if the starter behaves differently.
