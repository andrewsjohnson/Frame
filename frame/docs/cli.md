# Command guide

Run project commands from the project directory. For the starter, substitute `node ../frame/bin/frame.mjs` for `frame`. From the SDK root use `node bin/frame.mjs`. The CLI also accepts `--help` and `--version`.

## During development

| Command | What to look for |
| --- | --- |
| `frame docs --primer` | A compilable example of state, actions and a view |
| `frame docs arguments` | A working example of labels, shorthand and children |
| `frame init my-app --vite` | A [Vite starter](vite.md) with React, TypeScript and the local Frame SDK |
| `frame sync` | Discover project entries and refresh generated declarations |
| `frame sync App.frame Badge.frame` | Generate types for specific entries |
| `frame check` | Sync the package's Frame imports and check configured TypeScript sources |
| `frame inspect Counter App.frame` | [Production renderer, possible updates and reasons for fallback](updates.md) |
| `frame check App.frame` | Type checks, imports and effect errors, with [every independent problem in one run](editor.md#several-problems-at-once) |
| `frame dev App.frame --port 4141` | A local URL and a live preview |
| `frame fmt App.frame` | Formatted text on stdout with no file changes |
| `frame fmt --check App.frame` | A nonzero exit if formatting differs |
| `frame fmt --write App.frame` | Rewrite a file after reviewing the proposed formatting |
| `frame test` | Tests discovered under `tests/` |
| `frame test --changed --explain` | Reuse passing checks when tracked inputs match, with reasons |
| `frame test tests/Counter.test.frame` | Run a single Frame suite |
| `frame effects App.frame --strict` | Check trust claims at JavaScript imports |
| `frame lsp` | Language server over standard input and output |

## Understand a codebase

```sh
frame context App.frame --json > before.json
frame inspect Counter App.frame
frame impact Counter App.frame
frame catalog App.frame
```

After editing, run `frame context App.frame --since before.json`. Use a full snapshot from the same entry and compiler. Impact reports reachable users of a component and candidate tests. A candidate test might not exercise every affected path. Keep snapshots private if they include project guidance.

## Build targets

Start with `frame build App.frame --target html -o index.html`. Use `--force` only when you intend to replace the previous output.

| Target | Output |
| --- | --- |
| `html` | A standalone page for a client component with defaults and supported controls |
| `react` | An ES module using host React |
| `react-client` | A client entry for use across an RSC boundary |
| `types` | The matching TypeScript declaration file |
| `rsc` | Server and client modules, declarations and a manifest in one directory |
| `js` | A directory of exported library functions with declarations |
| `css` | Generated styles |
| `ir` | Internal compiler representation for inspection |

Use `--source-map` with `react`, `react-client` or `rsc` for source locations. Terminal, C and scalar WebAssembly targets remain experimental. See [compatibility](compatibility.md) for the stable surface.

### Share the runtime between modules

A React module built with the commands above carries its own copy of Frame's runtime, trimmed to what it uses. That is the best build for one module. When a page holds two or more separately built modules, or an app has one on every route, each copy is loaded and compiled again. Add `--shared-runtime` to import the runtime from the installed `frame-language` package instead:

```sh
frame build Cart.frame --target react-client --shared-runtime -o Cart.mjs
frame build Page.frame --target rsc --shared-runtime -o generated
```

The module then holds only your program. Your bundler resolves `frame-language/runtime/…` from `node_modules` and keeps one copy for every such module. It works with `react`, `react-client` and `rsc`, and with `--source-map`. It does not combine with `--direct`, whose modules carry almost no runtime.

- Install the same `frame-language` in the app that bundles the modules. A module checks the version when it loads, and stops with a message naming both versions if they differ. Build again after every upgrade.
- The paths under `frame-language/runtime/` are for generated modules. Do not import them from your own code. Their names and contents can change in any release.
- Behavior is the same either way. Only where the runtime comes from changes.

The [measurements](../../benchmarks/react/measurements/runtime-2.0/README.md) show the difference. Six components that need the full runtime were 456 KB minified built alone and 148 KB sharing it.
