# Arguments and children

Use the first argument for a short label. Move it into braces when you want to add more content. These two buttons have the same label and action.

```frame
Button("Save", onPress: save)
Button(onPress: save) { "Save" }
```

A quoted string inside a layout becomes a Text node. Interpolation works there too. For a button with multiple children, use inline content. Keep inputs, links and other buttons outside the button, including in custom components.

```frame
Button(onPress: save) {
    Row(gap: 8px) {
        "↑"
        Text("Save changes")
    }
}
```

## Try both forms

Press **+ Add one**, then **Again**. The first button contains a row. The second takes a single quoted label in braces. Both dispatch the same action. In the playground, select **Content** to change the source.

<!--score-->

## Name the options

When a local value has the same name as its argument, leave out the repeated name. The colon stays. For example, `Profile(name:, avatar:)` means `Profile(name: name, avatar: avatar)`. The compiler looks up both values in the caller’s scope. A missing value is an error. To use a default, leave out the argument entirely.

```frame
fn caption(_ count: Int, unit: String) -> String = "{count} {unit}"

component Badge(named label: String, highlighted: Bool = false) {
    view {
        if highlighted { Title(label) } else { Text(label) }
    }
}
```

- Use `_ count` to require a positional argument. In a marked signature, all remaining unmarked data parameters require names.
- Use `named` on the first parameter to require names throughout. Call the example with `Badge(label: "Draft")`.
- Put positional arguments first. Named arguments can follow in any order. Repeating a name or supplying an argument twice is an error.
- These declaration markers apply to functions, Frame components and React component declarations. An unmarked RC2 signature still accepts either form. Records and built-in controls keep their existing conventions. Prefer labels for flags, handlers and settings, as in `Slider("Step", bind step, range: 1..10)`.

## Named slots

Place a lowercase block directly inside the receiving component. The caller supplies `header { ... }` and the receiver renders it with `slot header`. Everything outside named blocks supplies the default children. For the Card in the live example, try the following inside Content.

```frame
Card {
    header { Title("Score") }
    "Current score is {status}"
    tools { Button("Add one", onPress:) }
}
```

The receiving component chooses the display order. Each block retains the caller’s variables and actions. Put conditionals inside the named block. Autocomplete suggests remaining slots and offers to forward a matching slot. See [layouts and slots](composition.md) for forwarding and [upgrading](compatibility.md) for name collisions.

## Which value becomes a child?

A component exposes its default slot as `children: View` or `children: View?`. Given the Card above, `Card("Ready")` and `Card { "Ready" }` render the same text. A String expression also works as in `Card(status)`. You can combine that with a different named slot.

```frame
Card("Draft") {
    tools { Button("Save", onPress: save) }
}
```

Existing positional data takes precedence. For `Panel(title: String, children: View)`, write `Panel("Summary") { "Ready" }`. To reserve position zero for content, declare configuration as named, for example `Panel(named title: String, children: View)`, then call `Panel("Ready", title: "Summary")`. A required leading children slot can take text ahead of defaulted settings when no block is present.

Choose one source of default content. `Card("Draft") { "Ready" }` and `Button("Save", onPress: save) { "Save" }` both fail with E1002. The explicit `slot name { ... }` syntax still works. Supplying both spellings for the same slot is an error. Calls across the server-to-client boundary still require serializable data.

Text, Title and ErrorText each accept one quoted string in braces. Row, Column and Grid accept a quoted first argument or a block. Rich buttons target React and HTML. The experimental native terminal accepts single text labels.
