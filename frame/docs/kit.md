# The Kit: components written in Frame

The Kit is a folder of Frame source, `kit/`, that turns the built-in controls into the pieces a screen is made of: a page, a card, a callout, a badge, a list of facts. It has no React code and no JavaScript dependency, so a Kit component works in [Frame tests](testing.md), the HTML target, the [catalog](catalog.md) and history replay like a component of your own.

This is the first slice. What is here, what is waiting on the language and the order of work are in [the Kit issue](https://github.com/andrewsjohnson/Frame/issues/81).

## Try it

```sh
node bin/frame.mjs dev kit/Gallery.frame
node bin/frame.mjs test tests/Kit.test.frame
node bin/frame.mjs catalog kit/Gallery.frame
```

[Gallery.frame](../kit/Gallery.frame) shows every component in light and dark.

## Add it to a project

Copy the `kit` folder next to your entry file. Imports stay inside one project root, so the folder has to sit under the directory of the entry.

```frame
import { Kit, Tone, Size, toneText } from "./kit/Tokens"
import { textStyle, TextVariant } from "./kit/Type"
import { buttonStyle, ButtonVariant } from "./kit/Button"
import { Callout } from "./kit/Feedback"
import { Page, PageHeader, PageWidth, Card, Surface, DescriptionList, Fact } from "./kit/Layout"

component Settings(name: String, plan: String) {
    state saved = false

    action save() {
        edit {
            saved = true
        }
    }

    view {
        Page(Narrow) {
            PageHeader("Settings", eyebrow: "Account")
            if saved {
                Callout(Success, title: "Saved") {
                    Text("Your changes are live.", style: [textStyle(BodySm), toneText(Success)])
                }
            }
            Card {
                DescriptionList {
                    Fact("Name", name)
                    Fact("Plan", plan)
                }
            }
            Button("Save", onPress: save, enabled: !saved, style: buttonStyle(Solid, Md))
        }
    }
}
```

Import a type to use its cases. `Callout(Success)` needs `Tone`, and `textStyle(BodySm)` needs `TextVariant`.

## Tokens and your own look

`theme Kit` in [Tokens.frame](../kit/Tokens.frame) adds names to the built-in `colors`, `space` and `radius`.

| Group     | Names                                                                                                                                                                 |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Surfaces  | `page`, `surface`, `raised`, `sunken`, `inverse` and `onInverse`                                                                                                      |
| Text      | `text`, `secondary`, `muted`, `link`                                                                                                                                  |
| Borders   | `borderSubtle`, `border`, `borderStrong`                                                                                                                              |
| Each tone | `infoSubtle`, `infoText`, `infoSolid`, `infoBorder`, and the same four for `neutral`, `brand`, `success`, `warning` and `danger`. `onSolid` is the text on any solid. |
| Space     | `s2`, `s6`, `s12`, `s20`, `s40`, `s48` beside the built-in `xs` to `xl`                                                                                               |
| Radius    | `xl` beside the built-in `sm` to `pill`                                                                                                                               |

Every pairing the Kit uses meets a contrast of 4.5 to 1 in both modes.

A component takes meaning, never a color. `Tone` is `Neutral`, `Brand`, `Info`, `Success`, `Warning` or `Danger`, and `Size` is `Sm`, `Md` or `Lg`. To change how the Kit looks, override its tokens in a theme of your own and apply it to a control near the root.

```frame
import { Kit } from "./kit/Tokens"
import { Page, PageWidth } from "./kit/Layout"

theme Mine {
    colors {
        primary = #0b6b5a
        primaryHover = #095547
    }
    dark {
        colors.primary = #1f7d6c
    }
}

component App() {
    view {
        Column(theme: Mine) {
            Page(Narrow) {
                Text("Every Kit component inside uses your primary color.")
            }
        }
    }
}
```

## What is in it

| File                              | Exports                                                                                                                                                     |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Tokens](../kit/Tokens.frame)     | `Kit`, `Tone`, `Size`, and the tone styles `toneBox`, `toneRow`, `toneSolid`, `toneText`                                                                    |
| [Type](../kit/Type.frame)         | `textStyle(Body)`, `textColor(Muted)` and `titleStyle(H2)`, for the built-in `Text` and `Title`                                                             |
| [Button](../kit/Button.frame)     | `buttonStyle(Solid, Md)`, `inlineButton` and `toneButton(Warning)`, for the built-in `Button`                                                               |
| [Feedback](../kit/Feedback.frame) | `Callout`, `Banner`, `Badge`, `CountBadge`, `StatusIndicator`, `ChangeNote`, `EmptyState`, `Skeleton`                                                       |
| [Layout](../kit/Layout.frame)     | `Page`, `PageHeader`, `Card`, `CardHeader`, `Section`, `DescriptionList`, `Fact`, `ActionBar`, `Divider`, `IndexMarker`, `Avatar`, `AddRow`, `Money`, `Kbd` |

Each component carries its own guidance as `///` lines, which the catalog and the editor show.

Some names you may look for are built-in controls already. A stack is a `Column` and an inline group is a `Row`. A checkbox or a switch is a `Toggle`. A text input, a search input, a paragraph field and a date field are `TextField` with a `kind:` or `lines:`. A relative date is `Time(value, relative: true)`.

## Rules the Kit follows

- A heading's look and its level are separate. `Title("Settings", level: 1, style: titleStyle(H2))` is a level-1 heading drawn at the second size. `Section` takes `level:` from 2 to 4.
- Kit text names its color. Give your own text inside a toned box the same tone, as in `style: [textStyle(BodySm), toneText(Warning)]`, and text on a card `textColor(Primary)`, `Secondary` or `Muted`. Text with no color takes whatever the host page gives it.
- A tone never stands alone. `Badge`, `StatusIndicator` and `Callout` all say the state in words.
- Optional content is a slot. `Callout` takes its buttons in `actions`, and `ChangeNote` takes its Undo button in `undo`.

## In a React page

A Frame style sets a button's size and weight but not its typeface, and a browser gives buttons and fields their own. Give them the page's typeface in a layer declared before Frame's, so Frame's styles still win.

```css
@layer host {
  button,
  input,
  select,
  textarea {
    font-family: inherit;
  }
}
```

## Not here yet

These wait on the language, and the Kit will not imitate them: icons, radio and multiple choice, a pressed button, dialogs and sheets, popups and menus, a combobox, tabs, a disclosure, toasts and file choice. A few looks wait too: a dashed border, a sticky bar, same-width digits and truncated text. The Kit issue lists each one and what it holds up.
