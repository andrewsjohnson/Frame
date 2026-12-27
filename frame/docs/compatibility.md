# Compatibility and migration

**Frame 1.0.0** is the first stable release. Test upgrades on a copy of an existing project before changing the project's compiler version.

## Stable 1.x contract

| Surface | Scope for 1.x |
| --- | --- |
| Language | Documented Frame source and test syntax, named modules, type and effect checks, event ordering, style resolution and field ownership. |
| Reads and writes | Latest and parallel action ordering, read cache and cancellation semantics, exhaustive failure handling, invalidation, optimistic updates and rollback. |
| React | React 19 client components, declared host controls and callbacks, public RSC data, matching generated declarations and provider interfaces. |
| CLI | Documented commands, target names, option meanings, success or failure status and diagnostic codes. English message text, whitespace and timing output can change. |
| Debugging | Live preview, source-level location reporting and history restoration without replaying host effects. Recorded snapshots remain session-local. |
| Experimental | Direct compilation, native terminal and C targets, scalar WebAssembly acceleration, bootstrap implementation, internal IR, compiler internals and the playground's own storage format. |

Patch releases keep valid source and documented host contracts compatible. Minor releases may add syntax, optional fields and diagnostics. Announce deprecations in release notes, provide a replacement and keep the old form until a major release. Fixes for incorrectly accepted programs may produce new diagnostics. Document those fixes with a minimal migration example.

Keep the compiler, generated modules, TypeScript declarations, server manifest and client runtime on the same version. A module built with `--shared-runtime` checks this when it loads. Rebuild all of them for each deployment. Generated JavaScript, CSS hashes, IR numbering, internal symbol names, serialized caches and diagnostic wording are implementation details. Do not exchange saved IR or debugger checkpoints between releases. Source and application-owned data are the durable inputs.

## Select, Link and Image

These controls are new. A program that already declares a component with one of these names keeps using its own, in single files and in linked projects. Records and other types can keep these names too.

## Several problems in one check

A failed check can now print more than one problem. It prints every independent one. Each keeps its code and its `file:line:column` heading, and the exit status is unchanged. A script that expects one heading per run should read them all. A caught compiler error is still the first problem. Its optional `additional` list holds the others. See [the editor guide](editor.md#several-problems-at-once).

## Quotes inside interpolation

A string can now contain quoted text inside an interpolation, as in `"{if open { "Close" } else { "Open" }}"`. Strings joined around a brace, such as `"{" + name + "}"` or `"{x == " + name + "}"`, keep their meaning. One rare form changes. If a string opens a brace and stops partway through an expression, and only punctuation separates it from the string that closes the brace, the two now read as one. `["{x ==", "}"]` is an example. Write the literal brace as `\{` to keep them separate.

## Unknown record fields

Records from a host can now contain fields that the program does not declare. Frame drops them and checks the declared fields as before. Earlier versions rejected the whole record. The top-level input of a server action still has to match its declaration exactly.

## Upgrading to 1.4.0

Existing Frame source remains valid. Replace the SDK, confirm that `node frame/bin/frame.mjs --version` prints `1.4.0`, regenerate React modules, declarations and server artifacts together, and rerun tests. Nothing was removed or renamed. These are the changes in behavior to know about.

- **Unknown zone names.** A zone name that the host does not know used to stop the page with R0604. `Time` now writes the moment in UTC and marks it "UTC". `dateTimeIn` and `instantIn` still give `none`.
- **Unknown record fields, several problems in one check, and quotes inside interpolation** are described in their own sections above.
- **Generated modules** no longer carry the runtime's comment lines, and a checked program keeps `Time` wording in one list. Both are internal. As before, do not keep generated modules or saved programs from one release for use with another.
- **A custom stand-in for React in tests** needs `useId` and `Fragment`, which React 19 has. Every `TextField` now uses them.
- **Names.** `Select`, `Link`, `Image`, `Time`, `Table`, `TableRow`, `TableColumn` and `Pager` are new controls, and `sum`, `numberText`, `currencyText`, `percentText`, `pageOf` and `pageCount` are new functions. A program that already declares a component with one of these names keeps using its own.
- **Tests.** `expect disabled` now also accepts `TextField`, `Toggle`, `Slider` and `Palette`. `enter` into a date or time field accepts only what a picker can give.
- **Limits.** Nothing that compiled is refused. A program that was refused for its size, for a list of more than 2,048 items, or for a sum or text match that was too long, now compiles. A check prints every problem where it stopped at twelve. Text that mixes quotes and braces in ways no program would write can be read differently by the new string reader: in 1.6 million generated strings, two that were accepted are now refused.
- **Text match.** A text match that produces a value reads its subject once. It used to read it for each case it tested, which only the work limit could notice.
- **Direct and native C** leave a chain of more than 128 operators to the general path. Both are experiments.
- **Shared runtime.** `--shared-runtime` is optional. A module built with it checks that the installed `frame-language` is the release it was built with, so rebuild after every upgrade.

## Upgrading to 1.3.0

Frame 1.3 includes incremental collections, fixed-row updates and an optional profiling observer. Existing applications can keep their Frame source. The default renderer, language and public host contracts match 1.3 RC3. [Direct React builds](direct.md) remain experimental and require explicit opt-in. Use the default build for source maps and expression profiling.

Existing Frame source remains valid. Replace the SDK, confirm that `node frame/bin/frame.mjs --version` prints `1.3.0`, regenerate React modules, declarations and server artifacts together, and rerun tests. In a Vite project using an earlier SDK, copy the new tarball into `vendor/frame-language-1.3.0.tgz` and run `npm install -D ./vendor/frame-language-1.3.0.tgz`. Keep the updated lockfile with the package. Use `npx frame check` and update the local VS Code extension.

Eligible forms and single server writes now use local updates. Keep any custom event handlers on supported host controls. Direct input and text bindings may retain their DOM nodes when the component changes. The [update guide](updates.md) describes the eligibility rules and limitations. `frame inspect` adds the production plan to its human output and to each inspected component's `render` property in JSON. The new information is advisory. Applications should rely on documented behaviors and public props.

## Upgrading from RC4 to 1.0

There are no language, runtime or host API changes from RC4. The private SDK package is now named `frame-language`. Update any local dependency using the previous package name. Replace the SDK, verify that `node frame/bin/frame.mjs --version` prints `1.0.0`, regenerate application outputs and run the project tests. Keep application source and local project guidance intact.

## Upgrading from RC3

A lowercase block directly inside a component call now fills the matching View or View? parameter. Existing explicit `slot header { ... }` blocks remain valid. Review one possible change in meaning. If a lowercase component and a receiving slot are both called `header`, write `header() { ... }` to call the component. A keyed component call is also unambiguous. For labels beginning with uppercase letters or underscores, keep the explicit form. Placement, ownership, required slots and server boundaries are unchanged.

## Upgrading from RC2

Existing declarations require no edits. Adding a parameter marker changes the source contract. Update callers together with the signature and rebuild generated modules. See [arguments and children](arguments.md) for the rules for default content, named slots and positional data. A quoted string is now valid in a view block. The formatter preserves short argument spellings.

## Upgrading from RC1

Rebuild both the React module and its declarations. The [RC2 regression tests](../tests/compatibilityRC2.test.mjs) exercise the host boundary with defaulted inputs, hydration snapshots and a TypeScript adapter. An independent React 19 consumer also rendered the same panel with omitted, supplied and explicitly undefined inputs.

| Situation | RC2 behavior and migration |
| --- | --- |
| An entry declares a data input such as `style: String` | The explicit input owns its name. React receives the string as application data. The host no longer forwards it as a DOM style object. The same rule covers `className`, `partProps`, `frameTheme` and `frameMode`. To use both the host option and a field, rename the field. |
| A prop with a Frame initializer receives `undefined` | Omission and explicit `undefined` select the initializer on mount and update. The generated declaration permits both with `exactOptionalPropertyTypes`. Required data inputs still reject `undefined`, and `null` does not request a default. |
| A host supplies a recovered value during hydration | Keep the `fallback: true` marker when passing the snapshot to `initialResources`. Its type now includes this marker. The value can appear immediately while staying out of the shared cache. |
| A TypeScript entry point only re-exports types | An inferred function imported through `export type *` now reports E1803. Re-export the runtime function with `export { save } from "./adapter.mjs"` or import it directly. Keep its effects explicit. |
| A TypeScript parameter uses characters outside Frame identifiers | The inferred name avoids real arguments with the same spelling. For a signature with `$text` and `arg0`, positional calls work unchanged and the named arguments are `arg0_` and `arg0`, respectively. Inspect the resolved names with `frame context`. |

## Upgrade an existing project

1. Keep a copy of your source, tests, adapters, host lockfile and currently deployed outputs. Extract this SDK beside them. Leave any existing project guidance intact.
2. Use the new CLI against the original entry first. Run `frame check`, `frame context`, the test suite and the effect audit. With an extracted SDK, replace `frame` by `node /path/to/frame/bin/frame.mjs`. Run project tests from the project directory. Review `frame fmt --check` output separately before opting into a rewrite.
3. Rebuild into an empty output directory. For embedded React, build matching `react` and `types` files. Use `rsc` for a server entry and deploy the generated pair together. Verify the host type checks, server output and hydration before switching traffic.
4. Re-run the application workflow against saved fixtures, including an unavailable service, a rejected write and an older response arriving late. Use a fresh build cache on the first run. Run changed-only checks afterwards.
5. Keep application data migrations independent of the compiler. Roll back by restoring the prior compiler and generated files together, including both sides of an RSC deployment.

## Migrating a provider

A source without `throws` keeps its existing behavior. A project can opt into typed failures one contract at a time. The original read compiles as written.

```frame
source read() -> String

component A() {
    latest action go() { let text = try await read() }
    view {}
}
```

Adding `throws Issue` alone makes the old call incomplete and produces E2403. Update all callers, declare the variant in the provider's module and export it when needed. Regenerate the host types. Here the read retries once and stops with a public message if it is still unavailable.

```frame
type Issue = Unavailable
source read() -> String throws Issue

component A() {
    latest action go() {
        let text = try await read() recover {
            Unavailable => retry 1 after 300ms else fail "Try again."
        }
    }
    view {}
}
```

For this typed provider, return a successful value or call `context.fail({ tag: 'Unavailable', values: [] })` in the current attempt. Arbitrary exceptions receive a generic message. Typed writes must fail explicitly on every rejected branch and never retry automatically. See [typed reads](recovery.md) and [shared reads and writes](recovery25.md).

## JavaScript and TypeScript

A declaration describes types. It cannot verify the effects of arbitrary code. Keep unknown work explicit as `Foreign`. A narrower developer declaration or assumed purity remains a claim and fails the strict audit. Frame can verify and embed only its supported local pure expression subset. The [effects guide](effects.md) documents what the compiler proves. Host providers still carry responsibility for what actually runs.

## Reproduce the baseline

```sh
node tools/release-check.mjs
node tools/release-check.mjs ../Frame-0.7.0/frame
node tools/verify-rc.mjs
node --test tests/compatibilityRC2.test.mjs
```

The second command requires an extracted 0.7.0 SDK. It reads the original ten application sources without importing old runtime code. It emits React and HTML and mounts the programs, then exercises Counter and Styles actions. The third command also checks the original Rename adapter pattern, including rejection and rollback. These checks cover representative migrations. Test the application's own host contracts and data too.
