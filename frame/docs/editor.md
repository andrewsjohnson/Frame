# Use Frame in an editor

The Frame language server runs locally. Your editor launches it as a child process and communicates using JSON-RPC over standard input and output.

## VS Code extension

Install the bundled `frame-language.vsix` in a trusted local workspace. It includes the language server and adds [navigation between Frame and JSX](vite.md#navigating-in-vs-code), project declaration sync, component imports and data prop rename. These project features are specific to the extension.

## Connect a language client

Set these values in an editor that supports custom language servers. Replace the sample path with the absolute path where you extracted Frame.

| Client setting | Value |
|---|---|
| Language ID | `frame` |
| File pattern | `*.frame` |
| Executable | `node` |
| Arguments | `["/absolute/path/to/frame/bin/frame.mjs", "lsp"]` |
| Transport | stdio |
| Document updates | Full text, UTF-16 positions |

If the SDK bin directory is on PATH, use the executable `frame` with the single argument `lsp`. Start one server per workspace. The server waits for the editor's initialize request and does not print an interactive prompt. No editor extension is required when your client already supports configuring a language server and a file association.

## Try the included example

1. Open [Inferred.frame](../examples/interop/Inferred.frame). Hover over title in the greeting body. The imported signature is `title(text: String) → String`. Hover also identifies the purity assumption. Remove `assume pure` to see E1901 at the call, then restore it.
2. Use Go to Definition on title. It should select titleCase in [text.d.mts](../examples/interop/text.d.mts).
3. Replace `name.trim()` with `true`. The editor should underline true and report E0301. Undo the change. The diagnostic should clear before saving.
4. In the import list type `tit` and request completion while keeping the module path. The editor can offer titleCase. Within the function body, it offers the alias title.
5. In [Search.frame](../examples/library/Search.frame), jump from PresetCard to its Frame module. Changes in open, imported Frame files are checked in memory. Closing an unsaved dependency restores the disk version.
6. Use **Format Document** on the open editor buffer. Repeating it with the same settings produces no further edit. See the [formatter guide](format.md) for CLI and CI usage.

## Explore a local update

1. Open [Counter.frame](../examples/Counter.frame). Hover over `count` in its declaration or inside the title string. The hover shows the checked type and the production update plan. The listed dependencies describe what can change. Actual work depends on values and visible branches.
2. Use **Go to Definition** on `count` inside the title. **Find All References** includes the binding, reads in interpolations, and writes in actions.
3. Change `Title` to `Ttile` and `twice` in the next line to `twcie`. Both controls should be underlined. Use **Quick Fix** on each misspelling and review the edits.
4. Open [Tasks.frame](../examples/Tasks.frame). Rename the `task` binding in the `for` loop to `row`. The references inside the loop change together. The separate filter callback still uses `task`.

## Editor scope

The server provides completions, signature help, hover, definitions, references to local bindings and quick fixes for unambiguous spelling errors and missing delimiters. It reports up to twelve independent problems, the same ones as the CLI and playground. See [Several problems at once](#several-problems-at-once).

### Several problems at once

A check continues past a problem to the next independent one. This file has four:

```text
fn total(price: Int) -> Int = price * quantity

component Cart() {
    state count: Int = "2"
    let shown = total(cuont)
    view {
        Text("{shown}")
        Text(coupon)
    }
}
```

```text
Cart.frame:1:39  E0202  Unknown name quantity
  fn total(price: Int) -> Int = price * quantity
                                        ^

Cart.frame:4:24  E0301  Expected Int, found String
      state count: Int = "2"
                         ^

Cart.frame:5:23  E0202  Unknown name cuont
      let shown = total(cuont)
                        ^

Cart.frame:8:14  E0202  Unknown name coupon
          Text(coupon)
               ^

4 errors
```

`Text("{shown}")` is not listed. Its value depends on a `let` that already failed, so it is likely to be correct once that line is fixed. A field with a type annotation keeps its type after a bad value, and later uses of it are still checked.

| Where | What is reported |
| --- | --- |
| Syntax | One problem per top-level declaration. Checking resumes at the next declaration that starts a line |
| Text that cannot be read, such as an unclosed string or a stray character | That text, once for the declaration that holds it, and nothing else from that declaration. The first one in the file is listed first. An unclosed string ends at the end of its line |
| Imports and exports | Each import that fails, and problems in every file that can be read |
| Functions, parameters and fields | One problem per function, declaration signature, field and `let` |
| Actions | One problem per `let`, condition, assignment and branch step. For a call, one in its arguments and one for a missing or wrong `recover` |
| Views | One problem per control, including controls inside `if`, `for` and layouts |

Types are checked after every file parses and links. Fixing a syntax error can therefore reveal type errors. Checks that need a valid program, including dependency cycles and server placement, run last.

Local rename covers lambda parameters, loop variables, action captures, and bindings in `if let` and match cases. It checks a temporary copy to catch invalid names and accidental capture. State, actions, parameters and top-level declarations can affect callers or test files. Use the VS Code project command for supported prop renames. The server leaves all edits to the client.

Each open file is an entry rooted at its own directory. The server retains parsed modules and can reuse checked bodies of ordinary functions and components after an edit. A signature change invalidates the body cache. Styles, resources, model expansion and effectful operations can require fresh checking. Global checks still run, including dependency cycles and client/server placement.

The server tracks saved TypeScript declarations, package metadata, and import candidates. Clients can send `workspace/didChangeWatchedFiles` notifications to refresh affected entries immediately. Changes to open Frame dependencies are read from the editor, including unsaved changes.

Use file URIs. A nested module importing a parent path may need to be checked through the parent entry. The standalone server does not index unopened callers across a workspace. Test files support syntax diagnostics and whole-document formatting. Use `frame check file.test.frame` for test type checks. Run the protocol tests with `node --test tests/lsp11.test.mjs tests/lsp18.test.mjs tests/format26.test.mjs`.
