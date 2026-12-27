# Implementation notes

## A small API

The dependency-free core can run inside Node or a browser bundler. For example, run the following code in a module at the project root.

```js
import { readFileSync } from 'node:fs'
import { compile, mount } from './src/index.mjs'

const source = readFileSync('examples/Trails.frame', 'utf8')
const ir = compile(source)
let finish
const store = {
  write: () => new Promise(resolve => { finish = resolve })
}
const editor = mount(ir, { store })
const saving = editor.dispatch('save')
editor.bind('draft.ink', '#ff8878')
finish()
await saving

const { state, derived, metrics } = editor.getSnapshot()
console.log(state.saved.ink, state.draft.ink, derived.dirty)
console.log(metrics.paths)
editor.dispose()
```

Expected values are mint (`#67e8cb`), coral (`#ff8878`), and `true`. The paths calculation should run once, with a single dependency on `draft.trails`.

### Host contract

- `compile(source)` returns a JSON-compatible typed tree. A `FrameError` carries a stable category code, a UTF-16 source offset, and methods `location(source)` and `format(source, filename)`.
- `mount(ir, {name, props, store, sources, previous})` creates one instance. All options are optional for a root with default inputs and no storage. A previous snapshot preserves compatible fields by component name, field name and type. Validate a replacement before disposing the old instance.
- `getSnapshot()` returns state, input props, derived values, resource data, action status, view descriptions, revision and evaluation counts. Treat these as read-only. `subscribe(callback)` returns an unsubscribe function.
- `dispatch(name, ...args)` returns a promise. Handlers with no suspension apply their edits synchronously. A single action already in flight returns false on a second dispatch. `bind(path, value)` checks the field type. Host code should respect the UI range.
- `cancel(name)` stops a pending latest action on this machine. It returns false for an idle or non-cancellable action. Each source called by the action receives its shared signal and a fresh request ID. The host’s promise can settle after cancellation. The machine stops waiting immediately and discards late replies. See [cancellation](cancellation.md).
- `actions` maps public write names to transports. `onMutation` receives pending and final events. `createServerActions(ir, options)` validates payloads and replies on the host and checks its authorization policy. See [server actions](actions.md).
- `getConfirmedState()` returns the latest state without outstanding proposals. A behavior-changing hot reload uses this value. History records visible values and public server action errors and can restore them without a transport call.
- `store.write(value, {signal, action})` is injected. The host controls storage, timing, cancellation and errors.
- `createReactHost(React, ir, options)` exposes `App` for normal React ownership and `Render` for a caller-owned interpreter instance. External hosts that own a machine also own its disposal.

## React interop

`hostRequirements(ir)` walks the checked tree from the entry, including conditional arms and supplied slot bodies. `emitDeclarations(ir)` uses the same reachable controls as the runtime. To use a host component, set `components` on the root or in the options passed to `createReactHost`. The registry expects a component type for each original declaration name. A declaration cannot itself be mounted by `mount`.

The machine builds slot fragments in the supplying scope. The renderer uses their original dispatch and binding functions, while the placement path distinguishes repeated child instances. React elements stay opaque. The history graph stores only typed data. A live preview stages Frame-owned children. For children beneath a React wrapper, it offers saved state until the first root commit so that hidden children never start reads and visible children can replay data without fetching. React can defer or duplicate JSX. For stable history, use a distinct Frame slot per placement and keep state to rewind in Frame.

The [composition guide](composition.md) covers the syntax and limitations. [TypeScript](typescript.md) describes the generated module surface.

## React client entries

```sh
node bin/frame.mjs build examples/library/Search.frame --target react-client -o Library.mjs
```

In an RSC host, a page can import the generated default component.

```jsx
import Library from './Library.mjs'

export default function Page() {
  return <main><Library /></main>
}
```

This build prefixes the React module with `'use client'`. Keep host callbacks and calls to `configure` in a client module. Only pass serializable data from a server page. The ordinary `react` target leaves boundary placement to the host. A production Next.js build exercised the import, initial props and loading UI. In Chrome the hydrated client accepted a search and an edit to the separate Styles component. For `react-client` alone the resource starts after mount. The [`rsc` target](server.md) emits a server entry and separate browser code, streams loading states through Suspense and transfers the initial results.

## Resource sharing

Each generated app and live preview has a separate cache by default. To share between low-level mounts, supply one explicit pool and the same provider function.

```js
import { createResourceCache, mount, searchPresets } from './src/index.mjs'

const options = {
  resourceCache: createResourceCache({ limit: 128 }),
  sources: { 'api.search': searchPresets }
}
const a = mount(ir, options)
const b = mount(ir, options)
// Dispose each machine when its host unmounts.
```

The checked source must opt in with [a sharing policy](language.md#freshness-and-retention). Each key contains the provider identity, source name, declared parameter and response shapes, and evaluated argument values. Use a separate cache or provider when the user or dataset changes. Never share a pool between server requests. The pool coalesces overlapping reads, validates before storing, retains at most 128 successful keys by default and evicts the oldest stored entry first. Its capacity can be set to 1 or more. Expiration is checked on access. The host may supply a millisecond `now` function for tests.

Use `getSnapshot().resources[name]` to read `refreshing` and `refreshError`. `onResource` receives `hydrated`, `network`, `joined` and `cached` phases in addition to ordinary lifecycle events. A shared operation has one provider signal and individual consumer identities. A host can provide `focusTarget` or call `machine.focus()`. The browser listens on the window while an opted-in machine is active. Replaying a checkpoint never consults or updates a live provider cache.

## Connecting sources

`source api.search(query: String) -> List<Preset>` defines a contract. The host maps the exact name to a function. For an offline run, try this at the project root.

```js
import { readFileSync } from 'node:fs'
import { compile, mount, findPresets } from './src/index.mjs'

const ir = compile(readFileSync('examples/Search.frame', 'utf8'))
const m = mount(ir, {
  sources: {
    'api.search': async ({ query }, { signal }) => {
      signal.throwIfAborted()
      return findPresets({ query })
    }
  },
  onResource: event => console.log(event.name, event.phase)
})
m.bind('query', 'ocean')
const done = new Promise(resolve => {
  const unsubscribe = m.subscribe(() => {
    const result = m.getSnapshot().derived.results
    if (result.tag === 'Loading') return
    unsubscribe()
    resolve(result)
  })
})
try {
  const { tag, values } = await done
  if (tag === 'Failed') throw Error(values[0])
  console.log(values[0].map(row => row.title)) // Tidal glass, Blue hour
} finally {
  m.dispose()
}
```

For an HTTP endpoint, run `node bin/frame.mjs build examples/Search.frame --target react -o Search.mjs`. Configure the generated component once in your React application.

```js
import { configure, jsonSource } from './Search.mjs'

export const Search = configure({
  sources: { 'api.search': jsonSource('/api/search') }
})
```

The adapter issues GET requests to the URL chosen by the host, encoding each scalar argument by name. An input of `blue hour` produces `/api/search?query=blue+hour`. It sends `Accept: application/json` and forwards the cancellation signal to fetch. Use an absolute URL in Node. This example expects a JSON array, with one object per preset.

```json
[{"id":19,"title":"Blue hour","palette":"Ocean","ink":"#6eafff","trails":172}]
```

The SDK does not supply that server. A host can pass its own `fetch` function as the second argument in `jsonSource(url, { fetch })`, or register a custom provider to handle another wire format. The standalone example, default generated Search component, development server and playground each include the local preset provider. Passing `sources` to `configure` replaces the default mapping.

### Lifetime and inspection

- Providers receive `(args, {signal, id, resource})`. Arguments are keyed by parameter name. Return data or a promise. A thrown error, rejected promise, failed HTTP status or invalid result reaches `Failed(message)`. Keep error messages suitable for display.
- Frame validates and copies returned data. The scheduler compares evaluated arguments and assigns each new operation a unique identity. It retires the old timer or aborts the active request only after the replacement state and view validate. A late reply cannot commit, including when two requests have identical arguments. A disposed instance cannot publish results.
- `onResource` receives the opaque operation `id`, `phase`, field `name`, `source`, `args`, instance `path` and `debounce`. The playground uses these to distinguish a cancelled timer, an aborted read and an ignored reply. The Requests log shows up to 16 recent operations.
- `m.getSnapshot().resources.results` holds `args`, `value` and `paused`. The derived value exposes `tag` and `values` for matching. Call `m.retry('results')` to replace the current read immediately. `m.dispose()` releases the instance.
- The browser interpreter handles reads for HTML and React. An RSC build can resolve the first read on the server. The native terminal and standalone Wasm targets do not execute resources.

### Shared reads in a React host

If an app already owns a TanStack Query client, `querySource` can use that client for selected reads. Build Search with the React target and supply the client when configuring the component. Use an opaque scope per account and data set. Create a new binding when the account changes. A server rendering multiple requests should isolate each request’s client.

```js
import { configure, jsonSource, querySource } from './Search.mjs'

export function withCatalog(client, scope) {
  const read = querySource(client, jsonSource('/api/search'), {
    scope, staleTime: 30_000
  })
  return configure({ sources: { 'api.search': read } })
}

export function invalidateCatalog(client, scope) {
  return client.invalidateQueries({
    queryKey: ['frame', scope, 'api.search']
  })
}
```

The full key is `['frame', scope, 'api.search', { query: 'ember' }]` for the Ember search. Include dataset or schema versions in the scope if they change what the same arguments mean. Do not put credentials in keys. The provider receives the query client’s signal. Retiring one Frame consumer prevents late commits there, while other readers can still receive the shared reply. The adapter checks returned data before insertion and on each delivery, and disables automatic retries. The default stale time is zero. Explicit Frame retry or Refresh requests zero stale time for that read.

The adapter performs a one-shot read with `client.query`, falling back to `fetchQuery` on clients that provide only the older method. Invalidation makes the next read consult the provider. A currently displayed result updates on a new read, argument change or explicit retry. There is no live query observer, focus refetch, optimistic write or persistent cache in Frame. History restores its recorded data independently. The core, HTML target and default host require no TanStack dependency.

The adapter was exercised with `@tanstack/query-core` 5.108.9. The portable suite also tests both method shapes without external packages. For client semantics see the [QueryClient reference](https://tanstack.com/query/latest/docs/reference/QueryClient), [query keys](https://tanstack.com/query/latest/docs/framework/react/guides/query-keys) and [cancellation](https://tanstack.com/query/latest/docs/framework/react/guides/query-cancellation).

## Functions and binding ownership

The checker represents each function signature with a canonical type string and unifies type variables through argument and result positions. Lambda nodes carry their typed parameters and a list of free paths. Evaluating one captures only the needed roots and records field dependencies before returning the closure. This also works when an empty list never calls the callback. Function values are rebuilt from typed instructions on reload or restore. Stored state contains no callbacks.

A child input of type `Binding<T>` receives a descriptor with `value` and a field-specific `write` function. A host may supply `current()` to resolve the latest value inside an edit. For a primitive field, pass a descriptor such as `{ value: query, write: setQuery }`, then pass back the new value on the next render. Nested forwarded writes use a third path argument after the optional gesture ID. Frame-created owners handle those paths internally. A native control calls `instance.bind` with its opaque path from the view. Never save the runtime path in an application record.

The checker records the original writable source and the stable key field on editable loops. At render time, the runtime checks the complete source for duplicate keys, including filtered rows. On each write it looks up the key again, validates the result, and commits to the owner only after rebuilding the view. The history label `tasks[3].title` identifies the task with ID 3. The debugger records only the changed field in that event’s description, while retaining the usual immutable checkpoint.

## The compiler has no size limits

The compiler does not refuse a program for its size. There is no limit on the length of a source file or a test file, the number of files, the size of a project, the length of a module path, the items in a list written in source, the members of a model, the instances in a component tree, the depth of style conditions, the size of a checked host function, or the text inside a string. A larger program takes longer to compile, in step with its size.

`node benchmarks/react/compiler-scale.mjs` builds programs that grow in one way at a time and times them at 2,000, 4,000, 8,000 and 16,000 of that thing. Time that doubles when the size doubles is in step. The results are in `benchmarks/react/measurements/compiler-scale`. When a case grows faster than that, the fix is the algorithm, not a limit.

Two things are not size limits and still stop a program:

- **Depth.** A run of operators such as `a + b + c` and a text match that produces a value are held as lists, so they can be any length. Code that is truly nested is followed on the JavaScript call stack by each pass of the compiler and the runtime: parentheses, a call inside a call, a chain of method calls, a container inside a container and an `else if` ladder. Past the depth the host allows, the compiler reports `Expression nesting limit exceeded` in place of a crash. The measured depths are in the same folder.
- **Runtime bounds.** One update's work, a list, a text and a view each have a [bound that keeps an update short](language.md#long-lists). Those belong to the running program, not to the compiler.

## Verification

The release was exercised with Node 24, GCC 14 on Linux and React 19.2.3. Run `node bin/frame.mjs test` for the Node and Frame regression suites. The C backend uses C11 and was tested on Linux. Other OS toolchains have not been verified.

The browser workflow was checked separately with a real React render. The hosted workbench is a separate application. It uses this same compiler and runtime and adds source highlighting, example selection, live recompilation with compatible root and keyed child state, local writes, a manual failure switch and a computation inspector.

1. Open Trails and select Computations. Change ink, then trail count. The first interaction should only repaint the plot. The second should also recalculate the paths.
2. Enable Pause writes. Save, edit ink and finish. Verify that the old color went to the saved field. Fail a subsequent write, then retry.
3. Open Counter, increment once, and change the action to `count += step * 2`. Recompile and add again. Expect 3. A deliberately invalid `count += true` should retain the previous preview and locate the mismatch.
4. Open Components, adjust a score and advance a round. Both keyed children should restart at zero.
5. Open Tasks, sort and search for keyboard. Rename the one result, then mark it done. History should show changes to ID 3. Step back and choose a different edit. Check that both outcomes are available.
6. Open Search. Hold replies, search for ocean and then ember, then release the most recent reply followed by the older one. The two Ember presets should stay on screen. Fail a refresh, retry it and step through the result in History.
7. In Styles press Remix, pick the same button and change its radius. The seed should change only on the first press. Switch Compact and check which arm supplies padding. Inspect a dark color and undo a shared edit.
8. While an Ember reply is held, change the heading color. Release the same request and verify both results. Rewind without starting another read.
9. In Library hold an Ember response, change the card caption and release. Check that the request number survives and the new caption appears. Break an export and follow the related location. Restore the export.
10. In Chains check the shared count and toggle the summary off and on. Switch from Ember to Ocean and back while fresh. Verify the last change does not add a provider request.
11. Open a generated HTML file. It should render without a network connection. Browser policies may limit storage when loading files directly.

## Release gates

Hosted CI runs on every pull request and on every push to main. A pull request is tested as it would be after merging into its base. The repository rules require every job to pass before a merge. Check that main is passing before you tag a release.

| Job | What must pass |
| --- | --- |
| Compiler and runtime, on Node 22 and on Node 24 | `npm test`, `npm run test:node`, `node tools/verify-rc.mjs`, `node tools/release-check.mjs` and `node tools/rebuild-seed.mjs --check` |
| VS Code integration | `npm ci` from the lockfile, then `npm test` |
| Relay React integration and browser smoke | `npm ci` from the lockfile, `npm test`, a fresh `Relay.html` identical to the checked-in file, then the keyboard and reflow checks in Chrome |
| Handbook, playground and Tidepress smoke | `npm ci` from each lockfile, `npm audit` with no high finding, fresh handbook, playground and Tidepress files identical to the checked-in ones, then the browser checks |

`verify-rc` also holds each generated module to 50 KiB of gzip. A generated module carries the runtime without its comment lines, which a test compares with the original token by token. The [recorded sizes](../../benchmarks/react/measurements/runtime-2.0/README.md) show what that leaves to spare.

Three things are outside CI and are checked by hand before a release:

- The [device checklist](device.md): Safari on Apple hardware, a screen reader, a native input method and high zoom.
- Timing comparisons, which need a quiet machine. See the benchmark guide in the source archive.
- `npm run test:direct` in the benchmark folder, for the [Direct](direct.md) experiment.

A check that was not run is reported as not run. It is never recorded as passed.

## Test inputs

`node bin/frame.mjs test --changed --explain` discovers `*.test.frame` and `*.test.mjs` files recursively under `tests/` from the current directory. Frame suites automatically track the imported target, its module graph, the checker and the runner. Each case gets a new runtime and virtual clock. Node files run in separate Node test processes on a miss. Reuse for Node files is opt-in. A Node file with no manifest entry always runs.

```json
{
  "card.test.mjs": { "inputs": ["examples/Card.frame", "fixtures/cards"] },
  "math.test.mjs": { "inputs": [] }
}
```

Use this shape in `tests/inputs.json`. A key is relative to `tests/`. An input path starts at the project root. Declare every file or directory read outside the static module graph, including fixtures, generated demos, subprocess scripts and assets. Use `"cc": true` to track the selected C compiler and its version. Keep nondeterministic tests or suites with undeclared external state out of the manifest.

The runner uses Node’s module parser in a separate VM-enabled process. It follows static relative `.mjs` imports and re-exports, including cycles, without executing the modules during discovery. For declared `.frame` entries it follows the same relative imports as the compiler, transitively. It includes file paths and SHA-256 content hashes, manifest entry, runner, package files, Node versions and platform. The optional C fingerprint also includes the command search path. It does not rely on modification times. Unsupported imports, missing inputs, `NODE_OPTIONS` overrides, tests that skip or fail, and changes detected between the pre-run and post-run snapshots prevent reuse. A declared suite still needs an accurate input list. Changes in services, unlisted environment variables and external tools cannot be inferred from source.

`.frame-cache/tests-v1.json` holds the latest local successful fingerprint and pass count per file. A forced `node bin/frame.mjs test` reruns everything and refreshes the cache. `npm run test:node` runs the Node tests alone and bypasses the cache. Run both kinds of tests for a release. The test cache has no connection to the running app’s data cache or history.

### Fingerprints

`check --fingerprint` prints a SHA-256 digest of `semanticProgram(ir)`, a deterministic serialization of checked code including styles and policies, excluding source offsets, file navigation metadata and accelerator bytes. A receiver call and its equivalent first-argument call lower to the same form. Internal declaration names and order can still affect this fingerprint. It is a program comparison within this version, with no guarantee of equivalence across compiler releases. Tests hash source **bytes**, so even changes to comments and diagnostic positions can rerun the suites that depend on them.

## Style compilation and editing

`compile` checks the control type of each style, validates tokens and lowers properties and exhaustive match arms to rule references. `ir.design` carries the scope, token tables, source rules and generated sheet. `emitCSS(ir)` returns the layout defaults and scoped CSS. Identical property, condition and value triples share a selector. A dynamic declaration updates a per-element custom property. The runtime merges by condition and expanded property name before emitting classes, so source composition works independently of class string order.

The inspector reads `styleRows(node, source, ir, theme, mode)`. It maps the chosen branch to a source interval, checks the current token against inherited themes and distinguishes an authored literal from a formula. `styleReplacement` checks the original text before proposing a replacement. `addStyle` uses the checked call’s insertion offset. The playground compiles the proposed edit before changing the draft. Source changes and application events have separate undo paths.

## Reload protocol

`serve(file, port)` in `src/dev.mjs` binds to the loopback interface. It watches the entry and imported files, survives atomic saves, and tracks missing files after an import fails. A read-only EventSource stream at `/events` carries JSON with an `ir` or `error` property. Each browser tab owns its own state. The [project compiler](modules.md) reuses unchanged parses, then links and checks the full graph. The client receives complete typed programs. On reconnect during a broken edit, it also receives the last working program when available.

`createLivePreview(React, ir, options, prior)` stages an entire visible tree before replacing the previous session. It walks every component instance in the tree. The newly created host adopts those instances during mount. The caller owns disposal of the prior session once staging succeeds. Invalid edits leave the prior session running. For example, with a React root that the host already created, use the following function for each valid source edit.

```js
let live
function update(source) {
  const ir = compile(source)
  if (live?.restyle(ir)) return
  const next = createLivePreview(React, ir, { store }, live)
  live?.dispose()
  live = next
  root.render(React.createElement(next.Render, { instance: next.m }))
}
```

`restyle(ir)` compares the executable program after stripping styling and source offsets. A style-only change stages every active instance, reuses existing plot geometry and event arguments, and installs the new snapshots before notifying subscribers. An evaluation error leaves the prior program running. `debug.restyle(ir)` also remaps source positions and retains history. A boolean false result asks the host to follow the ordinary replacement path. In linked projects, a change to a leaf caption, label or placeholder also follows this path. This includes private helper functions used only to compute those arguments. The runtime checks transitive dependencies of non-display expressions. Changing a function used for a query, a key or control flow takes the normal replacement path.

Identity uses the path from the root through parent components, control-flow branches, same-kind sibling ordinals and keys. Renaming an ancestor or moving a child into a different group changes that path. A key must be stable and unique within its list. Switching a list item off and back on mounts a new instance.

Each state slot has a name, type, value and prior initializer result. A value equal to that result takes its new default. A changed value survives if the field name, type and runtime shape remain compatible. Records and lists transfer as whole fields. A reordered state list can therefore retain its old contents even if its initializer changes. Use reset to deliberately reapply all defaults. On the replacement path, computed values, transient action status, DOM nodes and subscriptions are rebuilt. A successful behavior change starts a new read for each mounted resource, even if the query survived. For ordinary runtime use, `mount(ir, { previous })` retains compatible state without comparing defaults. Passing `hot: true` opts into the live behavior.

## WebAssembly

The `seed/` directory contains the separate Frame Seed bootstrap dialect, implementation and compiler. The bootstrap interprets the compiler once, then recompiles it twice and compares bytes. `tools/rebuild-seed.mjs` uses the resulting stage to build a compiler variant with named exports and no input-module imports. The variant can call index zero because it has no reserved string import. The checked-in output is `src/seed-bytes.mjs`.

The main compiler passes validated pure integer expressions to this variant. A function can have zero to eight Int parameters, an Int result, literals, parameter reads, negation, addition, subtraction, multiplication and calls to other eligible functions. The pass bounds expression cost and source size. Links are optional for normal IR, HTML and React outputs. Division and remainder use the interpreter to keep the language's arithmetic and error semantics. No performance advantage is assumed for fine-grained calls.

Run `node tools/rebuild-seed.mjs --check` to verify the checked-in compiler. Use `compile(source, { wasm: false })` to skip linking and `mount(ir, { wasm: false })` to force interpreter execution. `getSnapshot().wasm` lists the functions available to that instance. `emitWasm(ir)` produces bytes or a diagnostic if there are no suitable functions or the compiler cannot emit a module.

## Editor services

`complete(source, offset, { ir, explicit })` returns a replacement interval `[from, to)`, a prefix, a signature and active parameter when available, and ranked items. Offsets count UTF-16 code units. An item's `text` replaces the interval. Add `from` to each element of `select` to get the subsequent selection. The optional `ir` is the last valid typed program for this document. The editor recovers context from the current text as well as this tree. The scope scan is a best effort on incomplete code. Generated placeholders can still need names from your application.

`diagnostics(source, { ir })` returns a list of compiler problems with `at`, `end`, one-based line and column, code, message, hint and an optional fix. The compiler throws its first error and lists up to eleven further independent ones on `error.additional`, which is absent when there is only one. Where a problem has one clear spelling candidate, the editor rechecks a temporary copy with it applied and maps further issues back to the original offsets. It stops after five passes, or when nothing unambiguous is left to repair. Fixes are applied individually in the UI. Use the compiler as the final check.

## Debug sessions

`createDebugSession(React, ir, options, prior)` wraps a live preview. Access the current host through `debug.session` and use `debug.history` to read the selected branch, steps, position and busy flag. Pass `onHistory` to refresh your UI. Call `debug.seek(step.id, branch.id)` to stage and switch to a checkpoint, then render the replacement host. Use `debug.inspect()` to display current values. For an individual snapshot, use `debug.inspectSnapshot(snapshot)` to get display-only state, props, derived values, status and resources. These projections and `debug.history` hide secret fields, as described in [what the development tools hide](#what-the-development-tools-hide). Use `debug.maskHostValue(value)` for a display that cannot link a host value to its Frame field. It hides the whole value if the program has any secret field. Pass `hideValues: true`, or set `debug.hideValues`, to [hide every value](#hide-every-value) in all of these. When the build changes or closes, call `debug.dispose()`.

```js
import { readFileSync } from 'node:fs'
import { compile, createDebugSession } from './src/index.mjs'

const ir = compile(readFileSync('examples/Counter.frame', 'utf8'))
const debug = createDebugSession({}, ir) // headless host for this example
await debug.session.m.dispatch('increment')
debug.seek(0)
debug.session.m.bind('step', 4)
await debug.session.m.dispatch('increment')
console.log(debug.history.branches) // Main and Branch 1
debug.seek(1, 0)
console.log(debug.session.m.getSnapshot().state.count) // 1
debug.dispose()
```

Checkpoints hold immutable state and its field types, indexed by live component paths. They also capture the evaluated arguments and tagged value of each resource. Restoring a loading step pauses the read until an explicit retry or change in arguments. A completed step restores its actual response or failure. Seeking never reissues the recorded request. The event metadata holds a source position and a data diff. Frames share unchanged state. No derived geometry, DOM elements, external promises or event handlers enter the checkpoint. Restoring builds a new host from the current program and the captured data. This recomputes derived results and makes new callbacks. Stored function closures never run during replay. No-op updates and rolled-back edits add no steps. Source edits use the separate hot reload mechanism.

A branch is a pointer to its latest frame. Prior frames are shared across branches. IDs remain stable when old frames expire. The global retention limit defaults to 100 and can be set to 2 or more with `options.limit`. A history slider position is an index within the selected branch, whereas `seek` takes a stable ID. The oldest remaining step may no longer be the initial state. Large state values can still use substantial memory.


## What the development tools hide

The state inspector and history never show text from a secret field. A field is secret when it is:

- a `TextField` with `sensitive: true`
- a `TextField` with `kind: "password"`
- a `TextField` whose `autofill` asks for a password (`current-password`, `new-password`), a sign-in code (`one-time-code`) or a payment card (`cc-number`, `cc-csc`, `cc-exp`, `cc-exp-month`, `cc-exp-year`)
- a `TextField` whose `autofill` is computed, because it could be any of these

No other field is hidden. An email address, a name or a phone number stays readable unless you mark its field. Mark any field whose text should not appear on a shared screen or in a bug report, such as an access key or a patient's member number:

```frame
TextField("Member ID", bind member, sensitive: true)
```

The mark is for the tools only. The page shows what is typed, as it does for any field that is not a password. `sensitive: false` cannot unhide a password or a card field.

The compiler follows a secret by name through the program. It hides every state field, derived value, action input, local value, loop item, model field and child input that can receive the text, along with anything computed from them. A call that receives the text has its reply and its error hidden, since a host can send the text back. Hidden values show as `••••••`, whatever their length, and an empty value still shows as empty. A list or record keeps its shape. A row key that could hold the text is hidden in step names.

A value of type `Bool` stays readable, so you can still see that a form is filled in or that two entries match. Each one reveals a single yes or no about the text.

The rule depends only on the program, never on what a person typed. It can hide more than it needs to. A field that shares a name with a hidden local value is hidden too.

History keeps the real values, because going back to a step has to restore them. They stay in memory for the session and are not written to disk or to an exported file. Going back never repeats a write.

This is a display safeguard for people building an app, not a security boundary. These can still hold the real text:

- the running app, including `debug.session` and anything the app itself draws
- host functions, their logs, and the browser's own developer tools
- stored data that a program writes with `store.write`
- values that arrive from a host or a server and were never typed into a marked field, unless you [hide every value](#hide-every-value)
- the message of a runtime error raised from a value

Test files are written by hand and can be exported with their catalog, so use made-up values in them.

### Hide every value

The rule above covers text that a person types. A record that arrives from a server, such as a patient or an order, is shown as it is. To keep those off a shared screen or out of a bug report, hide every value.

- In a Vite app, tick **Hide values** in the inspector. It covers every Frame root on the page and stays on through hot updates.
- To fix it on for a whole project, set `frame({ hideValues: true })` in the Vite config. The switch is then ticked and cannot be cleared, and a host's own options cannot turn it off.
- In your own tool, pass `hideValues: true` to `createDebugSession`, or set `debug.hideValues` at any time. Steps already recorded follow the switch.

With it on, every value in the inspector and the history shows as `••••••`. That covers state, inputs, derived values, the arguments and reply of a read, the before and after of each step, an action's error, and anything given to `debug.maskHostValue`. It includes `true`, `false`, `none`, empty text and the length of a list, since each of those can say something about a person. A row key in a step name is hidden, along with the rest of the name after it.

These stay visible:

- the names of components, fields, actions and reads, and each field's type
- the order and kind of the steps, and which fields each one changed
- whether a read is loading, ready or failed, and whether an action is pending

The setting looks at nothing but itself. It does not depend on a value, its type or where it came from, so there is no field to forget. Anything other than `true` or `false` is an error, so a slip cannot leave values on show.

It is the same display safeguard as above, with the same limits. The page still draws the real values, and going back to a step still restores them.

## Where to extend it

Stable identifiers for declaration sites would allow more ambitious layout changes to preserve state. Modules with explicit exports and typed interfaces could let the compiler invalidate a changed view without restarting an unchanged resource. Native graphical rendering could consume the same view instructions. The current native terminal target is intentionally smaller.

## Language sort tables

`src/collation-data.mjs` is generated. `node tools/build-collation.mjs` derives it from the Unicode rules in the Node that runs it and records that Unicode and CLDR version in the file. It stops if that Node has no rules for a language. Regenerate only to adopt a newer Unicode release, because the result can reorder existing lists. Record that change in the release notes.

The runtime in `src/collation.mjs` turns text into a key that ordinary string comparison puts in order, so incremental and full sorts share one path. It must not call `normalize`, `toLowerCase`, `localeCompare` or `Intl`, because those follow the Unicode version of the host. The table carries what it needs instead: the combining marks it knows, in order, and the letters that Unicode defines as a base letter with marks. A test replaces those host functions with wrong answers and expects the same keys.

`node tools/build-collation.mjs --verify` compares the tables with the Node that made them and exits with an error on any difference. It refuses to run on another Unicode version. It checks random words with mixed case, separate marks, full-width forms and invisible characters, and lists of words that have gone wrong before. `tests/collation.test.mjs` runs a shorter pass when the versions match.

Known differences from Unicode's own order:

- The table covers common punctuation and the Latin, Greek, Cyrillic, Hebrew, Arabic, Japanese, Korean and Chinese scripts. Kana is in the Japanese table only. Other characters follow by code point.
- A letter outside the table that Unicode defines as a base letter with marks sorts with that base letter.
- Two marks of one kind on one letter are read in a fixed order, not as typed.
- A mark on Turkish dotless ı loses its case.
- In Korean, a Latin letter directly after a syllable compares with the whole syllable.
- Tabs and line breaks are ignored.
