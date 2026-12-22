# Use Frame in an editor

The Frame language server runs locally. Your editor launches it as a child process and communicates using JSON-RPC over standard input and output.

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

## Editor scope

The server supports completion, signature help, hover, definition lookup for top-level declarations and imported functions, and the first compiler diagnostic per entry. It uses file URIs and checks each open file as an entry rooted at its own directory. A nested module importing a parent path may need to be checked through the parent entry. Saved TypeScript declarations are re-read on the next check. Clients can send workspace/didChangeWatchedFiles notifications to refresh them immediately.

Test files support syntax diagnostics and whole-document formatting. Use `frame check file.test.frame` for test type checks. Untitled buffers, rename, local-variable navigation and workspace-wide indexing are outside this release. The server leaves file writes to the editor. Run the protocol tests with `node --test tests/lsp18.test.mjs tests/format26.test.mjs`.
