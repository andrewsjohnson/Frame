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

The server provides completions, signature help, hover, definitions, references to local bindings and quick fixes for unambiguous spelling errors and missing delimiters. It can report up to twelve independent problems in sibling views or declarations. Parser errors and errors in prerequisites may stop the check earlier. The CLI still stops at the first compiler error.

Local rename covers lambda parameters, loop variables, action captures, and bindings in `if let` and match cases. It checks a temporary copy to catch invalid names and accidental capture. State, actions, parameters and top-level declarations can affect callers or test files. Use the VS Code project command for supported prop renames. The server leaves all edits to the client.

Each open file is an entry rooted at its own directory. The server retains parsed modules and can reuse checked bodies of ordinary functions and components after an edit. A signature change invalidates the body cache. Styles, resources, model expansion and effectful operations can require fresh checking. Global checks still run, including dependency cycles and client/server placement.

The server tracks saved TypeScript declarations, package metadata, and import candidates. Clients can send `workspace/didChangeWatchedFiles` notifications to refresh affected entries immediately. Changes to open Frame dependencies are read from the editor, including unsaved changes.

Use file URIs. A nested module importing a parent path may need to be checked through the parent entry. The standalone server does not index unopened callers across a workspace. Test files support syntax diagnostics and whole-document formatting. Use `frame check file.test.frame` for test type checks. Run the protocol tests with `node --test tests/lsp11.test.mjs tests/lsp18.test.mjs tests/format26.test.mjs`.
