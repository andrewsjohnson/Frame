# Frame in a Vite app

Frame 1.2 pairs the language with Vite 7, React 19 and TypeScript 5.9. Use Node 22.12+ or Node 20.19+ from the 20.x line, with npm. The starter includes a private copy of the SDK.

## Start with a working counter

From the root of the source archive, create a new directory.

```sh
node frame/bin/frame.mjs init hello-frame --vite
cd hello-frame
npm install
npm run dev
```

If you already have the packaged SDK in your current directory, the equivalent first command is `npm exec --offline --yes --package=./frame-language.tgz -- create-frame hello-frame`. Installing the app still needs npm's public React, Vite and TypeScript dependencies or an existing cache.

Open the address that Vite prints. Press **Add 1** twice. In `App.frame`, change the title to `Title("You have {count}")` and save. The page should read **You have 2**. Revert that edit before running the original tests, which assert the exact title.

| While developing | What happens |
| --- | --- |
| Edit a component or a linked Frame file | The plugin compiles the affected entries. Compatible state stays with each mounted instance. A removed field or an incompatible type can reset. |
| Introduce a compiler error after a successful render | Vite shows a diagnostic. Dismiss it to keep using the last working UI. Saving a correction updates the preview. |
| Open **Frame** in the bottom corner | Select a mounted root, inspect state and derived values, and step through actions. Acting from an earlier step creates a branch. Reset starts that root over. Tick **Hide values** before you share your screen. |
| Run `npm test` | Frame runs the starter's interaction tests. |
| Run `npm run check` | Frame discovers imports, checks the entries and syncs declarations before TypeScript checks the host. |
| Run `npm run build` | Frame and TypeScript check the app before Vite builds the production modules. Serve the result with `npm run preview`. |

History is local to the open page. A logic edit can start new history while retaining compatible state. Rewinding cannot undo an external write. Frame disables seeking during non-interruptible operations. The inspector and its history are omitted from production. For a development session without recording, set `frame({ devtools: false })`. To keep values out of the inspector for everyone on a project, set `frame({ hideValues: true })`. Names, types and steps stay, and [every value is hidden](implementation.md#hide-every-value).

## Use an existing Vite project

Copy the starter's `vendor/frame-language.tgz` into your project's `vendor/` directory. Install it with `npm install -D ./vendor/frame-language.tgz`. Keep the tarball under version control for reproducible installs. Add the plugin alongside the React plugin in your Vite config.

```js
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import frame from 'frame-language/vite'

export default defineConfig({ plugins: [frame(), react()] })
```

Enable `"moduleResolution": "Bundler"`, `"allowArbitraryExtensions": true` and `"jsx": "react-jsx"` in the app's TypeScript configuration. Copy `App.frame` next to a TSX component, then import the Frame file directly.

```tsx
import Counter from './App.frame'

export function Dashboard() {
  return <Counter initial={12} />
}
```

The default export and the `configure` function follow the [React integration guide](react-start.md). Keep actual React components and effectful services in the host. The plugin compiles client entries. For a React Server Components server entry, use the [server build](server.md).

### From a clean checkout

Run `npx frame check` in the package containing the React app. It follows literal Frame imports in the configured JS and TS sources, compiles those entries and their linked Frame modules, writes declarations and runs the host's installed TypeScript compiler with `--noEmit`. Use `npx frame sync` for just the declaration step. The starter exposes both commands as `npm run check` and `npm run sync`. No Vite server needs to be running.

When adding a second entry, import it in the host. For example, put this in `Badge.frame`.

```frame
component Badge(label: String) { view { Text(label) } }
```

Then use it from a TSX file.

```tsx
import Badge from './Badge.frame'

export function Status() {
  return <Badge label="Ready" />
}
```

Both commands find the new entry. TypeScript can now catch a numeric `label`. If the import is removed, the next sync can remove the unmodified, automatically managed `Badge.d.frame.ts`. Handwritten and edited declarations are protected. Restore or move aside an edited declaration before regenerating it.

Discovery uses the project's TS or JS configuration, including supported path aliases, literal dynamic imports, re-exports and local project references. Run the command once per package in a monorepo. Symlinked trees, nested packages and dependency directories are outside the scan. Computed import paths need explicit entries, such as `npx frame sync src/Badge.frame`. The single-file commands remain available for explicit builds. If you disable Vite's own writes with `frame({ types: false })`, the CLI and editor sync are independent.

### Runtime and source locations

Vite shares the Frame runtime between entries. Production builds can drop unused helpers and reuse identical design data. State, props and external bindings stay with their own instances. Standalone CLI output stays self-contained apart from React and any declared host imports.

Development transforms include source maps for executable expressions. Production builds include them when Vite's `build.sourcemap` is enabled. Development maps use virtual `frame:///` names. Production maps use relative source paths. Both omit Frame source text because one file may contain both server and client implementations.

### Navigating in VS Code

To use the optional VS Code extension, run **Extensions: Install from VSIX…** and pick `frame-language.vsix`. Open a trusted local workspace. Frame files get syntax highlighting, completions, signatures, hover, definitions, diagnostics and formatting. Test files support diagnostics and formatting. Run **Format Document** to format the current file.

In a trusted workspace with a locally installed SDK, the extension syncs types on open and relevant saves. Set `frame.autoSync` to `false` to opt out. Run **Frame: Sync TypeScript Declarations** to refresh manually.

- Hover a directly imported component to see its signature and `///` documentation.
- Use **Go to Definition** on a JSX tag or prop. If TypeScript also lists a generated declaration, use **Frame: Go to Frame Source** for a direct jump.
- Use **Find All References** or **Frame: Rename Prop in Project** on a supported input. The extension checks direct references in TSX, JSX, Frame calls and test mounts. Review the changes and rerun the project check and tests. Dynamic usage and spreads can make a safe rename impossible.
- Start a JSX tag for a component you have not imported yet. Accepting the Frame completion adds its default import.

This distribution uses the local Frame 1.3.0 SDK and an unsigned VS Code extension. Use the matching tarball and extension when upgrading. See [Update impact](updates.md) for the production renderer and dependency information available on hover.
