# Server rendering and hydration

The [Trail archive](../demo/Server.html) starts with two results already in the document. The browser attaches search, toggles and drawing to the rendered page. Inspect **View transferred data** to see exactly what arrived for the interactive part.

[Server.frame](../examples/Server.frame) contains the whole example. Here is a smaller program that shows the same boundary.

```frame
server source archive.featured() -> String
server fn edition(name: String) -> String = "{name} collection"

client component Finder(start: String) {
    state query = start
    view { TextField("Search presets", bind query) }
}

server component Archive() {
    resource featured = archive.featured().latest()
    view {
        Title("Trail archive")
        match featured {
            Loading => Spinner("Opening collection…")
            Failed(reason) => ErrorText(reason)
            Ready(name) => {
                Text(name.edition())
                Finder(start: name.lower())
            }
        }
    }
}
```

`Archive` uses a private source and a helper to format the heading. Only the lowercased string enters `Finder`. The full example adds a public `api.search` resource to `Finder`. Its initial query is known on the server, so the server can supply the matching rows. Later searches run in the browser.

## Run the Next.js example

The compiler runs without installing packages. From the extracted `frame` directory, build outputs into a new directory with these commands.

```sh
node bin/frame.mjs check examples/Server.frame
node bin/frame.mjs build examples/Server.frame --target rsc -o generated
```

For the optional React 19 host, use Node 20.9 or newer. The example includes a package lock. These commands regenerate the modules under `examples/next/app/frame`. Keep handwritten code outside that generated directory.

```sh
cd examples/next
npm ci
npm test
npm run build
npm run dev
```

Open the local address printed by Next.js. The app uses the App Router. `npm test` holds the first provider open until the React HTML stream actually contains the loading text. It then releases the data and checks both result headings and the number of reads. `npm run build` produces a static export, strips scripts before checking the HTML and inspects the browser scripts for the private provider name.

Change `../Server.frame` and run `npm run frame` again while the Next.js development server is running. The script rebuilds the modules that Next.js watches. Frame's `dev` command serves client programs. The browser playground edits both sides locally with sample providers.

## Build outputs

| File | Purpose |
| --- | --- |
| `Frame.server.mjs` | The server page and `configure` function. The server needs the interactive graph to predict initial client reads. |
| `Frame.client.mjs` | A `'use client'` entry for the interactive components. A server-only page emits an empty module and has no client import. |
| `Frame.server.d.mts` | TypeScript types for page props, providers, read events and the optional client wrapper. |
| `Frame.client.d.mts` | Types for the client component names, their inputs, resource snapshots and React controls. |
| `frame-manifest.json` | A local build inventory of both dependency graphs. Keep it in your build directory. |

The `rsc` target leaves the React import and the boundary between modules intact. The host framework owns the React transport, routing, bundling and hydration. Use `--force` to replace previous generated files. The CLI checks the five destinations before writing. A single-file `--target ir` dump includes the entire program, including server declarations.

## Where code runs

| Declaration | Meaning |
| --- | --- |
| `server component` | Can own `let` and `resource` fields and render other server components or interactive roots. |
| `component` or `client component` | Supports local state, bindings, actions, models, slots, React controls and resources. |
| `server action` | A client action can call the public contract using `try await`. Supply its handler on the server. |
| `server fn` or `server source` | Can only be called from the server side. |
| `fn` or `source` | Available on either side. A helper that calls a server function is restricted transitively. Register providers on each side that needs them. |

The last component with a body in the entry file is the page. A server view supports `Row`, `Column`, `Grid`, `Title`, `Text`, `ErrorText`, `Spinner`, `Link`, `Image`, styles, conditional branches, matches and keyed lists. Put interactive widgets, plots and React controls in client components. A client component cannot import and render a server component. Imports, aliases, function values and chained calls retain the restriction.

Pass `Int`, `Bool`, `String`, `Color`, `Length`, records, variants or lists across the boundary. The data restriction applies recursively. Build slots, actions, bindings, function values and `Paths` on the receiving side. Omitted defaults run locally. Values passed as props or rendered as text are visible to the user, even when a private provider produced them. Select only the fields you intend to display. Keep credentials and authorization logic in server providers.

## Configure the host

The [server wrapper](../examples/next/app/Archive.tsx) imports a [client wrapper](../examples/next/app/Library.tsx) that also displays the counters. A minimal server page for the full example can use the same wrapper.

```tsx
import { configure } from './frame/Frame.server.mjs'
import { search } from './catalog'
import Library from './Library'

export default configure({
  Island: Library,
  sources: {
    'archive.featured': async () => 'Ocean',
    'api.search': search
  }
})
```

Inside a client module, the following is enough to attach the same search adapter without the counters.

```tsx
'use client'
import { configure } from './frame/Frame.client.mjs'
import { search } from './catalog'

export default configure({ sources: { 'api.search': search } })
```

Each provider receives the evaluated argument object and a context with `signal`, `source`, `resource`, `id`, `refresh` and `validateResult`. It can return a value or a promise. Choose providers for the current request. Register a public browser adapter for any later searches or retries. The sample searches an in-memory catalog. A host can use different implementations on each side, for example a database read on the server and a call to an authorized HTTP endpoint in the browser.

Server `configure` accepts `onRead`, `onError`, `signal`, `loadingLabel` and `stylesheet`. `onRead` runs once per distinct read. `onError` receives the provider error and source information. The view gets the generic message `Request failed`. The server stops waiting for cancelled reads and forwards the abort signal to the provider. Providers must honor the signal to stop their own work.

## What a render does

1. A render creates a request-local map. Reads with the same source, checked contract and evaluated arguments share one promise in this request. Independent resources can run together. A resource depending on another waits for its arguments to settle. The server skips browser debounce timers.
2. A server component with resources suspends under its own React Suspense boundary. Its initial view supplies the fallback. Nested components start once the parent settles. A client boundary can show the host loading label while its initial data resolves. The host decides when to flush.
3. Frame walks the active client view, including keyed children and Frame slots. It stops at external React controls because those controls decide whether to render their children. Missing public providers leave reads to the browser. A missing server provider produces a failed resource.
4. Each interactive root receives `{ name, inputs, resources }`. A resource row contains `source`, `contract`, `args` and a settled `value`. Private server resources remain in the request. A matching row is validated against the current schema before use. A mismatch schedules a normal browser read.
5. The first committed client render consumes the snapshot once. A successful shared resource starts its local freshness window at activation. Fresh data can satisfy later searches. Failed results remain retryable. History restoration takes priority over the initial snapshot.

The archive uses a 30-second freshness window and five minutes of retention. Search for `ember` and return to `ocean` promptly to see zero additional reads on the return trip. Refresh bypasses the delay. Browser reads count provider executions, including local ones.

## Diagnostics and limits

| Code | Fix |
| --- | --- |
| `E1101` | Apply a placement keyword to a supported declaration. |
| `E1102`–`E1105` | Keep state, handlers, non-data inputs, controls and React registrations in an interactive component. |
| `E1106` | Pass data into the interactive component and construct its content there. |
| `E1120`–`E1122` | Follow the diagnostic path to the server component, helper or source and move the read up to a server component. |
| `E1130` | Build the server entry with `--target rsc`. |
| `E1131` | Use a server entry for `rsc`, or compile a client entry with `react-client`. |

A request has no limit on the components it evaluates or the reads it makes. Cancel a slow one with its `signal`. Each interactive root gets its own browser cache by default. A changed set of serialized inputs or initial results remounts that root. The split runtime interprets the checked program without the optional scalar accelerator. The example exports static HTML at build time. The [server actions guide](actions.md) covers typed writes from the client, optimistic updates and the separate dynamic Next.js example. The application supplies per-request hosting, authentication, transport and storage.

