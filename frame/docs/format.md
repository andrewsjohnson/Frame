# Format Frame code

From the SDK directory, try this on a fresh starter project.

```sh
node bin/frame.mjs init Practice
node bin/frame.mjs fmt Practice/App.frame
node bin/frame.mjs fmt --write Practice/App.frame Practice/tests/Counter.test.frame
node bin/frame.mjs fmt --check Practice/App.frame Practice/tests/Counter.test.frame
node bin/frame.mjs check Practice/App.frame
```

Use `frame format` as an alias for `frame fmt`. Give the CLI explicit file paths. A shell can expand a pattern such as `tests/*.test.frame` into a list of paths.

| Command | Result |
| --- | --- |
| `frame fmt App.frame` | Print the formatted copy of a single file to standard output. |
| `frame fmt --check App.frame tests/*.test.frame` | Leave files unchanged. Print each file that needs formatting to standard error. Exit with status 0 when all files are clean or 1 on differences or errors. |
| `frame fmt --write App.frame tests/*.test.frame` | Check the syntax of every input before writing. Replace only changed files and report their names. |

Both programs and `.test.frame` files are supported. Use `frame check` for linking, type and effect checks. The formatter can work on a standalone module before its imports are available.

## What changes

By default the formatter indents blocks with four spaces, separates statements, spaces operators and ends nonempty files with a newline. It uses a soft width of 100 UTF-16 code units to wrap argument lists, imports, lists and call chains. Long strings and individual expressions may exceed that width. The formatter keeps string literals, interpolation text, comments, trailing commas and the order of declarations. A blank line that separates a `///` note from a component stays in place. UTF-8 byte order marks and CRLF line endings are supported.

The formatter parses the result and compares it with the original syntax tree, ignoring source coordinates. A syntax error or a failed comparison stops the batch before any write. For a write, the CLI stages a sibling file, preserves basic permission bits, checks for intervening changes and renames the staged file into place. It refuses symbolic links and files with multiple hard links. Each replacement is independent. A later filesystem error can leave earlier replacements in place.

## Editors and tools

Use **Format Document** in a [connected editor](editor.md). The language server formats the open document and returns an edit for the client to apply. It respects the client's tab or space setting and accepts indent sizes from 1 to 16. Use four spaces to match the CLI.

For in-memory tools, import `formatFrame` from the SDK entry module. Call `formatFrame(source)` for a program or `formatFrame(source, { test: true })` for a test. The optional `indent` setting takes a space count or `'\t'`. The optional `lineWidth` is an integer of at least 20.

Run `node --test tests/format26.test.mjs` to exercise comment preservation, syntax checks, file handling, editor requests and the checked fingerprints of the SDK examples.
