# JavaScript imports

Read [JavaScript effects](effects.md) before migrating from 0.18. Unannotated imports have unknown effects and require an action. The examples below use `assume pure` to illustrate an explicit developer assertion. Review both the export and module initialization before trusting a dependency.

## Infer a named export

In [Inferred.frame](../examples/interop/Inferred.frame), the compiler reads [text.d.mts](../examples/interop/text.d.mts) and infers a String argument and a String result. Frame uses the local name title. The emitted JavaScript imports the original export titleCase.

```frame
import { titleCase as title assume pure } from "./text.mjs"

export fn greeting(name: String) -> String =
    "Hello, {title(name.trim())}!"
```

For an installed npm package, use its package name or exported subpath. For example, with a compatible version of docx installed in your project, this function converts three inches to 4,320 twips when called with 3.

```frame
import { convertInchesToTwip as inches assume pure } from "docx"

export fn width(n: Int) -> Int = inches(n)
```

The CLI and language server use the included TypeScript 5.9.3 compiler with NodeNext ESM resolution. The resolver follows package exports and declaration re-exports. It reads declaration files without installing packages, evaluating application code or loading tsconfig plugins. Local paths start with ./ and end in .mjs or .js. Use a sibling .d.mts or .d.ts file respectively. Relative extensionless imports remain Frame imports. The in-memory compiler and browser playground do not automatically read the filesystem.

| TypeScript declaration | Inferred Frame type | Constraint |
|---|---|---|
| string | String | Up to 65,536 UTF-16 units |
| boolean | Bool | Boolean values only |
| number | Int | Signed 32-bit integers only, checked at runtime |
| readonly T[] or ReadonlyArray<T> | List<T> | Readonly list arguments, up to 50,000 elements |
| T[] result | List<T> | Results are normalized and frozen |
| Promise<T> result | T at an action step | Resolved data must have a supported result type |

Only the required arguments are exposed. Trailing optional arguments are omitted so the JavaScript function uses its defaults. A required number argument accepts an Int. A JavaScript result of 2.5 fails validation even if the declaration says number. Use a wrapper for decimal arithmetic, overloaded or generic functions, object parameters, callback signatures, rest arguments, unions and mutable array inputs. Use a resource for asynchronous reads driven by rendering, or a direct awaited JavaScript step for an event. A type declaration cannot guarantee purity or validate the actual implementation.

| Diagnostic | Action |
|---|---|
| E1801 | Check the package installation and declaration file name, or declare a compatible function with js fn. |
| E1802 | Check the named export, spelling and package subpath. |
| E1803 | Follow the reason in the error. If needed, export an adapter with a supported signature. |

Run `frame context file.frame` to see resolved signatures. A change to a parameter or return type also changes that file's context hash. The JS target's optional imports.mts check works with both inference and explicit declarations.

## Write a signature explicitly

Use `js fn` to declare a named function. For an asynchronous action step, give its resolved result type. The name must match the export. The module can be an installed package, a package subpath, or a file under the declaring Frame module's directory.

```frame
js fn titleCase(text: String) -> String assume pure from "./text.mjs"
```

The [example implementation](../examples/interop/text.mjs) takes a string and returns a string. If the implementation lives in TypeScript, compile it to a JavaScript module first and point Frame at the emitted .mjs or .js file. Keep type declarations beside it.

## How a call works

1. Frame checks calls against the inferred or explicit signature. Checking and building do not run the package. A local purity check parses and lowers the implementation. For other imports the runtime verifies that the export exists.
2. The CLI embeds checked expressions, emits a static import for assumed purity, and loads action dependencies on demand. For a local file, the CLI rewrites the path relative to the output. Packages resolve from the output location. Install dependencies through your existing package manager. Moving a build requires preserving the relative paths or using a bundler.
3. Your loader can run initialization code when it first loads the dependency. Use trusted packages. JavaScript runs with the host's privileges and outside the Frame evaluator's work limit.
4. Frame validates arguments and results using the [library data rules](functions.md). An invalid value or a Promise returned by a supposedly pure function fails the call. Functions should be deterministic and free of side effects since rendering can repeat. Use sources and actions for reads and writes.

## Verify imported types

The js target emits imports.mts when a reachable import exists. This optional file contains type checks only. Run it through TypeScript alongside the dependency's declaration files.

```sh
tsc --strict --noEmit --module nodenext --target es2022 labels/imports.mts
```

A dependency that returns number where Frame requires String fails this check. TypeScript cannot enforce a 32-bit integer range, and an untyped or loosely typed dependency may need a typed adapter. Frame performs runtime checks even after a successful type check.

## Target support

- js includes checked or assumed pure functions reachable from the entry’s exports. Wrap an imported function in an export fn to expose it.
- react, react-client and rsc support static and action-time imports. Use browser-compatible modules in client code. RSC can also render client components on the server. Keep secrets in server-only logic. The optional imports.mts check currently belongs to js builds.
- The offline HTML preview and native C target reject JS imports. Wasm acceleration skips imported functions and their dependent computations. The in-process evaluator cannot resolve external modules. Run integration tests against the built module.
- Default exports, generic signatures, callback arguments, parent paths and URL imports are outside this preview. A local wrapper can adapt default exports or rename functions.
