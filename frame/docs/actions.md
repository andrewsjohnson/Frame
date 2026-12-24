# Server actions and optimistic edits

A read asks a provider for data. A write asks a server to change something. Frame checks the inputs and result and keeps track of which changes the user can still see. Your server chooses whether to accept a request and how to persist it.

## Run the race

Open [Rename](https://frame-lang-playground.andrewjohnson598.chatgpt.site/#Rename) or select **Rename** in `demo/Playground.html`. Press **Run race** under **Writes**. Compare the heading with **In catalog**.

| Step | Heading | What happened |
| --- | --- | --- |
| Start | Tidal glass | The catalog has the original title. |
| Send #1 | Harbor lights | The first proposed title appears. |
| Send #2 | Moonlit bay | The second proposal covers the first. |
| Accept #2 | Moonlit bay | The accepted title becomes the confirmed value. Frame refreshes the catalog read. |
| Reject #1 | Moonlit bay | The older write no longer owns the title. History records the late failure as ignored. |

Press **View history** and choose **save #1 · Optimistic**. The heading shows Harbor lights and the recorded read still says Tidal glass. Press **Latest** to return. The Writes log always describes the live catalog.

For manual testing, check **Hold writes**, rename twice and use **Approve** or **Reject** on each row. Rejecting the newer edit first reveals the earlier proposal. Rejecting both returns to the original title. Unchecking Hold writes releases outstanding requests. Try **Read-only** or a one-character title. A denial restores the heading and keeps the draft for correction.

The playground uses an in-memory catalog. A reset starts over. Neither the editor nor the standalone demo needs a network connection to run this experiment.

## Write a contract

This complete example has no pending or error controls. See [Rename.frame](../examples/Rename.frame) for a version with status, validation feedback and a cached reader.

```frame
source api.title(id: Int) -> String

server action catalog.rename(id: Int, title: String) -> String
    invalidates api.title

client component Rename(initial: String) {
    state title = initial
    state draft = initial

    action save() {
        let next = draft.trim()
        optimistic { title = next }
        let accepted = try await catalog.rename(2, next)
        edit { title = accepted }
    }

    view {
        Title(title)
        TextField("Preset title", bind draft)
        Button("Rename", onPress: save)
    }
}

server component Page(initial: String = "Tidal glass") {
    view { Rename(initial) }
}
```

The bodyless declaration is a public contract. Call it directly in a client action. Arguments may be named or positional. The optional `invalidates` list names one or more ordinary read sources separated by commas. The host supplies the implementation separately.

1. Optionally check a condition first. `if name == "" { return }` skips the write without changing the pending status.
2. Capture inputs with any number of leading `let` statements. Frame evaluates the call arguments and proposed changes against the values at invocation.
3. Optionally make provisional changes in `optimistic`. A write without this block can wait to show a result.
4. Send one `try await` call. Use `let accepted = try await ...` to name the validated result or omit the binding to discard it.
5. Optionally apply a final `edit`. Its expressions see the captured environment, the proposed changes and the typed reply. Each block evaluates assignments in order. A proposed field without a final assignment keeps its proposed value on success.

### Choose a write, then continue

Any branch can send a write, and steps after the branch still run.

```frame
type Refusal = Denied

server action notes.create(title: String) -> Int throws Refusal

server action notes.rename(id: Int, title: String) -> String throws Refusal

client component Editor() {
    state id: Int? = none
    state title = ""
    state message = ""

    single action save() {
        if title == "" {
            edit {
                message = "Add a title"
            }
            return
        }
        if let current = id {
            try await notes.rename(current, title) recover {
                Denied => fail "This note is locked."
            }
        } else {
            let created = try await notes.create(title) recover {
                Denied => fail "You cannot add notes."
            }
            edit {
                id = created
            }
        }
        edit {
            message = "Saved"
        }
    }

    view {
        TextField("Title", bind title)
        Button("Save", onPress: save, enabled: !save.pending)
        Text(save.error ?? message)
    }
}
```

- Each path can send one write. The compiler rejects a path that could send two, because Frame could not roll them back together. It also rejects an `edit` before a write on the same path. Put that change in `optimistic` or after the write.
- Steps after a write are part of its confirmation. Their edits appear together with the reply, in order, and follow the assignment rules below. If the server refuses the write, none of them run.
- Conditions and `let` can read the reply. Capture other values before the write.
- On a path without a write, edits apply at once. Reaching the end also clears an earlier error.
- `return` after a write skips the remaining edits. The write still succeeded, so `dispatch` resolves to `true`.

The source is [Editor.frame](../tests/fixtures/Editor.frame), with [its tests](../tests/Editor.test.frame).

A `latest action` can read inside branches in the same way. Its edits must follow the last read on their path, and they appear in one update. A name from a branch, including a reply, is available only there. These actions use the general renderer, while a write in one straight line can still use local updates.

Each block may assign each **whole local state field** once with `=`. Replace a record as a unit. Compound assignments, nested paths, derived names, bindings and multiple writes in one action are outside this first version. The compiler infers `Server`, `Async` and `Fail`, plus `State` for either state block. An ordinary `action` permits overlapping writes. Use `single action` to ignore a second invocation while one is in progress. The older `store.write` adapter still requires `single`.

## How replies are ordered

For each field, Frame keeps a confirmed value and the outstanding writes in invocation order. It displays the newest outstanding proposal above that value. Confirmation advances the base and retires earlier writes for that field. Failure removes only its own proposal. A direct local edit that changes a value supersedes the pending writes for that field. An edit touching two fields can therefore still settle one of them after the user changes the other.

A proposal that reads its own field, such as `labels = put(labels, id, title)`, is rebuilt when an overlapping write on that field settles. If an older rename is refused, Frame removes only that rename and applies the newer proposal to the confirmed list again. If the newer rename is confirmed first, it stays in place above the older one until the older reply arrives, so two renames of the same row always end with the newest title. A final `edit` that adjusts its own proposal, such as `labels = put(labels, id, saved)`, follows the same rule. A proposal that assigns a whole new value, or one computed in a leading `let`, keeps the ordering above. See [Labels.frame](../tests/fixtures/Labels.frame) and [its tests](../tests/Labels.test.frame).

`save.pending` stays true while any invocation of `save` is outstanding. `save.error` holds a public failure message for the newest invocation, cleared on the next start. A fully superseded failure goes to History without a stale error on the form. `dispatch` resolves to a boolean reporting whether the write succeeded. A successful older reply may have no remaining visible changes.

**This ordering is local to the mounted component.** A real database needs its own policy for simultaneous writes, such as checking an expected revision in the update. A client request number is local to a session. It cannot arbitrate edits from different users. Cancellation stops local work and signals the transport. It cannot undo a write that reached storage.

## Connect the host

From the SDK root, generate the two React modules, their declarations and `frame-manifest.json`.

```sh
node bin/frame.mjs build examples/Rename.frame --target rsc -o generated
```

The generated `Frame.server.mjs` exports `bindActions` when the client graph uses a server action. A host using the interpreter directly can call `createServerActions(ir, options)` from `src/index.mjs` with the same options. Example server registration with an application-provided repository follows.

```js
import { bindActions } from './generated/Frame.server.mjs'

export function connect(repository) {
  return bindActions({
    authorize: ({ name, args }, session) =>
      name === 'catalog.rename' && session.canEditPreset(args.id),
    actions: {
      'catalog.rename': async ({ id, title }, { context, reject }) => {
        const clean = title.trim().replace(/\s+/g, ' ')
        if (clean.length < 2 || clean.length > 40) reject('Use 2 to 40 characters.')
        return repository.rename(context, id, clean)
      }
    }
  })
}
```

In a server endpoint, obtain a trusted session from the request and call `execute('catalog.rename', input, session)` on the function returned by `connect`. Frame validates the named argument object before running policy, requires `authorize` to return or resolve to exactly `true`, and validates the result. The handler receives the same checked arguments as the policy. Missing fields, extra top-level fields and wrong types fail. The client receives `{ ok: true, value }` or `{ ok: false, error }`.

Use `reject(message)` only for text safe to display and record. It stops the handler. The public message is limited to 256 JavaScript string units. Exceptions and malformed server results give the caller a generic failure. A server-side `onError(error, { name })` hook can handle private diagnostics. The host owns authentication, access rules, persistence, transaction boundaries and transport. Validate business rules before making a persistent change.

In a React host, register a function per write on the client. This example expects `rename` and `readTitle` to be host-provided remote functions, as in the included [Next.js adapter](../examples/actions/app/Editor.tsx).

```js
'use client'
import { configure } from './generated/Frame.client.mjs'
import { rename, readTitle } from './actions'

export default configure({
  sources: { 'api.title': () => readTitle() },
  actions: { 'catalog.rename': args => rename(args) }
})
```

For a custom transport the second parameter is `{ signal, id, name, action }`. Send the checked data to your endpoint, and return the reply object. A missing transport fails visibly. Thrown transport errors stay private. Frame checks successful values again before applying them. The optional `onMutation` callback receives the invocation ID, local action, contract name, phase and pending flag. Final events also include the outcome, any public error and successful invalidations. The phases are `optimistic` or `pending`, followed by `confirmed`, `rolledBack`, `rejected` or `ignored`.

### Reads and debugging

- Every successful response invalidates the named sources, even if a newer local edit already superseded it. Failure leaves the read cache untouched. Matching uses the exact source name and provider function in the same Frame cache. All argument variants expire. Active readers refresh and eligible peers share work. An old in-flight result cannot repopulate the invalidated entry.
- This affects Frame's cache. Hosts coordinate any other caches, including a database, Next.js or a Query client. To share across roots, pass the same resource cache and stable provider functions and isolate them by user.
- History stores data and public outcomes. It waits until pending writes finish before seeking. Selecting a checkpoint restores the displayed state with no live promise, resubmission or cache invalidation. New actions from that point make a branch and can perform new writes. Rewinding never reverts external storage.
- A behavior-changing hot reload adopts compatible confirmed state and drops unconfirmed changes. A compatible style edit preserves active writes.

## Run the Next.js example

Use the runtime supported by the pinned Next.js release. From the SDK root, run the following commands.

```sh
cd examples/actions
npm ci
npm test
npm run build
npm run test:session
npm start
```

`npm test` regenerates the RSC files, checks accepted and rejected calls with TypeScript and exercises the generated binding in Node. The production build checks the browser scripts for the public contract and for strings specific to the private handler. After the build, `npm run test:session` exercises the production server functions over loopback in editable and read-only modes, including cookie persistence and isolation. This optional test uses the reference manifest and response format of the Next.js version in the lockfile.

The page uses a Next.js `'use server'` function and stores one title in a session cookie. Rename the preset, reload the page and verify that the title persists. To try a refused write, start the server with `FRAME_READ_ONLY=1 npm start`.

This sample allows edits to preset 2 in the current browser session by default. It demonstrates a per-request policy and has no account system, shared database or multi-user conflict resolution. The [static archive example](server.md) remains a separate, read-only build.

## Diagnostics

| Code | What to check |
| --- | --- |
| `E1201` | Use a serializable data type for each input and result. |
| `E1202` | List each ordinary read source once. Server-only reads and other writes cannot be invalidation targets. |
| `E1203` | Move the write out of a pure expression or resource and into an action. |
| `E1204` | Await a declared server action directly. |
| `E1205` | Keep one call between optional optimistic and final blocks. Put captures first. |
| `E1206` | Assign whole local fields with `=`, once per block. |
| `E1207` | Standalone HTML and the CLI preview have no action transport. Configure a React host or build an RSC page. The playground supplies its own demo transport. |
