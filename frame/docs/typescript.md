# TypeScript and React

Frame can generate a declaration file alongside a React module. The editor uses the declaration for autocomplete and the TypeScript compiler checks the connection between your Frame program and host app. Frame still validates incoming data when the program runs.

## Connect a server action

For an RSC build, import `ActionInputs`, `ActionResults`, `ActionRequest`, `ActionHost` and `bindActions` from the generated server module. `bindActions<Session>` checks the policy, payload and result for each operation. The client module separates `Sources` for reads from `Actions` for writes. Each transport returns an `ActionReply<T>` or a promise of one. A `MutationEvent` describes each phase with its local ID.

The [type fixtures](../examples/actions/contracts.ts) include calls that TypeScript must reject. Run `npm ci` and `npm test` in `examples/actions`. See the [host guide](actions.md#connect-the-host) for the server and browser implementations.

## Connect a React control

Save the following as `Filter.frame` in the SDK directory. `Picker` declares the interface of a control supplied by the React app. `Filter` also accepts arbitrary React content, including an optional toolbar.

```frame
react component Picker(
    label: String, value: String, options: List<String>,
    onChange: Action<String>
)

component Filter(
    value: String, onChange: Action<String>,
    children: View, toolbar: View?
) {
    view {
        Row {
            Picker("Palette", value, ["Ocean", "Ember", "Iris"], onChange)
            slot toolbar
        }
        slot children
    }
}
```

Build both files with the same base name. Use `--force` on a later build to replace the existing output.

```sh
node bin/frame.mjs build Filter.frame --target react -o Filter.mjs
node bin/frame.mjs build Filter.frame --target types -o Filter.d.mts
```

Copy the pair into the same directory as the following `Page.tsx`. Use a React project with React types, TypeScript 5.4 or newer, browser DOM types, and a module resolver such as `bundler` or `NodeNext`. The generated JavaScript imports React from the host. Neither SDK command needs TypeScript installed.

```tsx
import { useState } from "react"
import { configure, type PickerProps } from "./Filter.mjs"

function Picker({ label, value, options, onChange }: PickerProps) {
  return (
    <label>
      {label}
      <select value={value} onChange={e => onChange(e.currentTarget.value)}>
        {options.map(option => <option key={option}>{option}</option>)}
      </select>
    </label>
  )
}

const Filter = configure({ components: { Picker } })

export default function Page() {
  const [palette, setPalette] = useState("Ocean")
  return (
    <Filter
      value={palette}
      onChange={setPalette}
      toolbar={<button onClick={() => setPalette("Ocean")}>Reset</button>}
    >
      <p>Selected palette: {palette}</p>
    </Filter>
  )
}
```

Choose Ember to change the caption. The native select provides keyboard operation, and the enclosing label gives it an accessible name. Removing `children`, passing a number for `value` or registering a component with incompatible props produces a TypeScript error.

## What the module exports

- `Props` describes the default export. When the app needs external components, pass the registry as `components` or register them once with `configure({ components })`. The configured component accepts `ConfiguredProps`. A per-instance registry replaces the full configured registry.
- `Components` describes reachable React controls, including controls called in a slot or conditional branch. Each control has its own prop type such as `PickerProps`. Imported controls use the original host name. A matching built-in `PaletteTabs` implementation makes that registration optional.
- `Sources` maps source names to provider functions, with checked argument names and return types. `Options` includes source, resource cache, style and error settings for `configure`. The generated module also declares `cssText`, `jsonSource`, `querySource` and `createResourceCache`.
- The types target covers both `react` and `react-client`. In an RSC host, configure callbacks and control implementations inside a client module. A `'use client'` directive on the generated module does not make functions serializable.

| Frame | TypeScript |
| --- | --- |
| `String`, `Bool` | `string`, `boolean` |
| `Int`, `Length` | `number`. Runtime validation checks signed 32-bit integers. |
| `Color` | `FrameColor`. The type checks the hash prefix and the runtime checks six hexadecimal digits. |
| `List<T>` | `ReadonlyArray<T>` |
| Records | Readonly object types, such as `FrameItem` for a record named `Item` |
| Sum types | A union of objects with a literal `tag` and a readonly `values` tuple |
| `Binding<T>` | A current `value` and a `write` method, with an optional `current` reader |
| `Action`, `Action<T>` | `() => void`, `(value: T) => void` |
| `View`, `View?` | Required and optional `React.ReactNode` props |

Entry inputs with an initializer are optional for React callers. When a declared React control specifies a default, Frame supplies that value before invoking the control. React reserves `key` and `ref`, so choose other names for entry inputs.

In a custom build, call `emitDeclarations(ir)` from `src/index.mjs` on the checked result of `compile` or `compileProject`. The emitter returns declaration text and has no filesystem or TypeScript dependency. Regenerate it whenever the Frame interface changes.


## Server pages

Use `--target rsc` for a server entry. The generated `Frame.server.d.mts` describes page inputs, source providers, read events and the optional client wrapper. The matching `Frame.client.d.mts` describes only the client graph. Narrow `Props` by `name` when a page contains several independent interactive components. See [the typed example](../examples/next/app/Library.tsx) and [provider setup](server.md).
