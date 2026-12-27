# Frame language guide

## File shape

A `.test.frame` file starts with one relative import and contains [component tests](testing.md). In application source, `///` lines immediately above a component provide usage guidance for the [component catalog](catalog.md).


A UI entry contains zero or more `record`, `type`, `model`, `source`, `server action`, `style`, `theme`, `react component` and `fn` declarations and at least one `component` with a body. The last component with a body is the entry. Use `//` for comments. Blocks use braces. Statements need no terminator. Identifiers use ASCII letters, digits and underscores and cannot begin with a digit. A component takes named input parameters with optional constant defaults. Required inputs are supported in React and the runtime API. The browser playground and HTML accept entry inputs with defaults or optional slots. The terminal accepts its scalar subset.

A `server component` can read resources, compute values, render display controls and pass data to a `client component`. An unmarked component keeps client behavior. Use `server source` and `server fn` for operations restricted to the server. A client may use a shared helper only when the whole call chain is available on the client. A page whose last component is a server component builds with `--target rsc`. See [server rendering](server.md) for the allowed widgets and boundary types.

```frame
record Pair { first: Int, second: Int }

fn sum(p: Pair) -> Int = p.first + p.second

component Example(start: Int = 2) {
    state pair = Pair(first: start, second: 4)
    let total = sum(pair)

    action add() {
        edit { pair.first += 1 }
    }

    view {
        Column(gap: 12px) {
            Text("Total {total}")
            Button("Add", onPress: add)
        }
    }
}
```

A [project](modules.md) can import declarations from other files. A [JavaScript library](functions.md) entry can export pure functions without a component. A named [JavaScript import](imports.md) can infer a callable signature from a TypeScript declaration file. Imported files may contain declarations alone. Mark a declaration with `export` to allow named imports from other files.

## Types and expressions

| Type | Example | Behavior |
| --- | --- | --- |
| `Int` | `42` | Signed 32-bit arithmetic. Overflow wraps. Integer division truncates toward zero. |
| `Float` | `9.99` | A finite 64-bit decimal number. Supports `+`, `-`, `*`, `/` and comparisons. A result that is not finite is a runtime error. |
| `Bool` | `true` | Explicit logical values. |
| `String` | `"Score {score}"` | Double quoted, with interpolation of scalar expressions. An interpolation can contain quoted text. Write `\{` and `\}` for literal braces. |
| `Color` | `#67e8cb` | Six hexadecimal digits. |
| `Length` | `12px` | Pixel length. Supports addition and subtraction with another length. |
| Named record | `Point(x: 2, y: 4)` | Immutable fields with structural equality within a declared type. |
| `List<Int>` | `[1, 2, 3]` | An immutable, ordered collection. |
| `Int?` | `none` | An optional value, either present or `none`. Any data type can be optional. |
| `Focus<String>` | `Picked("Tidal")` | A user-defined sum type with typed payloads. |
| `(Int) -> Bool` | `(n: Int) => n > 0` | A pure function. Can be named, returned, or passed as a parameter. |
| `Binding<String>` | `bind query` | Writable component input. Its value reads as a String. |
| `Action` | `onPress: increase` | Parameterless event callback. An input can forward it to a button. |
| `Action<T>` | `onChange: choose` | Event callback with one data argument, for example `Action<String>`. |
| `View`, `View?` | `slot children`, `slot tools` | Required and optional content inputs on Frame and React components. |
| `Resource<T>` | `results` in the search example | Observed with `match`. Only the runtime creates resource states. |
| `Paths` | `trace(118)` | Opaque geometry in the browser demo library. |

Use ordinary arithmetic, comparisons, `==`, `!=`, `!`, short-circuit `&&` and `||`, and parentheses. String addition concatenates. `1..10` is a closed slider range. A literal like `12px` has a different type from `12`. Functions have explicit input and result types, one expression in a block or after `=`, and no recursion. Pure built-ins include `min`, `max`, `clamp` and `trace`. The first three accept either `Int` or `Float` values. `Int` and `Float` do not mix. Convert with `float(n)`, or with `round(x)`, `floor(x)` and `ceil(x)`, which fail if the result does not fit an `Int`. A whole literal such as `2` adapts where a `Float` is expected. `fixed(x, 2)` formats a `Float` with a set number of decimal places, for example for prices. Binary floating point is inexact, so `0.1 + 0.2 == 0.3` is false. Keep exact money in `Int` cents. A project function named `float`, `round`, `floor`, `ceil` or `fixed` takes precedence over the built-in. Positional arguments precede named arguments.

### Dates and moments

A `Date` is a day on the calendar, such as a birthday. An `Instant` is one exact moment, such as when an order was placed. Both compare with `<`, `>`, `==` and work as `sortBy` keys. Optional forms are `Date?` and `Instant?`.

```frame
component Due() {
    let start = date(2026, 1, 31)
    let next = start.addMonths(1)

    view {
        Column {
            Text("Due {next.dateText()}")
            Text("In {daysBetween(start, next)} days")
        }
    }
}
```

| Function | Result |
| --- | --- |
| `date(year, month, day)` | A `Date`. A day that does not exist is a runtime error. |
| `toDate(text)` | `Date?` from `2026-12-24`. |
| `toInstant(text)` | `Instant?` from ISO 8601 text with `Z` or an offset, such as `2026-12-24T16:00:00-05:00`. |
| `dateText`, `instantText` | ISO text. An instant is always written in UTC. |
| `year`, `month`, `day`, `weekday` | Parts of a `Date`. Monday is weekday 1. |
| `addDays`, `addMonths`, `addYears` | A new `Date`. January 31 plus one month is the last day of February. |
| `daysBetween(from, to)` | Whole days, negative when `to` is earlier. |
| `addSeconds`, `addMinutes`, `addHours` | A new `Instant`. |
| `secondsBetween(from, to)` | Whole seconds. More than about 68 years does not fit an `Int`. |

### Times of day, local times and durations

Three more types cover what a `Date` and an `Instant` cannot.

| Type | Holds | Example |
| --- | --- | --- |
| `TimeOfDay` | A clock reading with no date, such as opening hours or a daily dose | `09:30:00` |
| `DateTime` | A date and a time with no zone, such as an appointment slot before you know where it is | `2026-12-24T09:30:00` |
| `Duration` | A length of time | `90min` |

A `DateTime` is not a moment. The same slot is a different moment in New York and in Paris. Place it in a zone to get an `Instant`, and read an `Instant` in a zone to get a `DateTime`.

```frame
component Visit(booked: Instant, clinicZone: String) {
    let opens = timeOfDay(8, 0)
    let length = 1h + 30min

    view {
        Column {
            if let local = dateTimeIn(booked, clinicZone) {
                Text("Starts {timeOfDayText(timeOf(local))}")
                if timeOf(local) < opens { Text("Before opening") }
            }
            Text("Lasts {inMinutes(length)} minutes")
            Text("Ends {instantText(addDuration(booked, length))}")
        }
    }
}
```

| Function | Result |
| --- | --- |
| `timeOfDay(hour, minute)` | A `TimeOfDay`. Add a third number for seconds. A time that does not exist is a runtime error. |
| `toTimeOfDay(text)` | `TimeOfDay?` from `09:30` or `09:30:00`. |
| `hour`, `minute`, `second` | Parts of a `TimeOfDay`. |
| `dateTime(date, time)` | A `DateTime`. |
| `toDateTime(text)` | `DateTime?` from `2026-12-24T09:30` with no `Z` and no offset. |
| `dateOf`, `timeOf` | The `Date` and the `TimeOfDay` of a `DateTime`. |
| `timeOfDayText`, `dateTimeText` | ISO text. |
| `dateTimeIn(instant, zone)` | `DateTime?`, what the clock on the wall reads in that zone. Fractions of a second are dropped. |
| `instantIn(dateTime, zone)` | `Instant?`, the moment when the clock in that zone reads that time. |
| `duration(hours, minutes, seconds)` | A `Duration` from numbers. |
| `inHours`, `inMinutes`, `inSeconds`, `inMilliseconds` | Whole units of a `Duration` as an `Int`, rounded toward zero. More than an `Int` holds is a runtime error. |
| `addDuration(value, duration)` | The same kind of value, later by that much. Takes an `Instant`, a `DateTime` or a `TimeOfDay`. |
| `durationBetween(from, to)` | A `Duration` between two values of the same kind, negative when `to` is earlier. |

A zone is a name such as `"America/New_York"`, an offset such as `"+05:30"`, or `"UTC"`. `dateTimeIn` and `instantIn` are each named for what they give back.

Frame works out `UTC` and offsets itself, so they read the same on every server and in every browser. An offset is always a sign, two digits, a colon and two digits. A named zone has rules that change, and those come from the host. A host with older zone data may not know a name that another host does. Then `dateTimeIn` and `instantIn` give `none`, and [`Time`](#showing-dates-and-moments) shows the moment in UTC and says so. Both also give `none` when the clock in that zone would read a year outside 0001 to 9999.

Twice a year a zone's clocks change, and `instantIn` settles both cases the same way every time:

- When clocks go forward, an hour never happens. A time inside it moves on by the size of the gap, so 02:30 becomes 03:30.
- When clocks go back, an hour happens twice. The earlier of the two is taken.

Write a `Duration` as a whole number and a unit with no space: `250ms`, `30s`, `90min` or `2h`. Durations add and subtract with `+` and `-`, and compare with `<`, `>` and `==`. Multiply or divide one by an `Int` to scale it, as in `count * 15min`. Divide one by another to count how many fit, as in `2h / 15min`, which is 8. Both divisions round toward zero. A result too long to hold exactly is a runtime error. The older `addSeconds`, `addMinutes`, `addHours` and `secondsBetween` still take and give an `Int`.

In these names, "time" always means the reading on a clock, as in `timeOf` and `TimeOfDay`. A length of time is always a "duration".

All three compare and work as `sortBy` keys.

`addDuration` does three different sums, by what it is given:

- An `Instant` moves by exactly that much real time.
- A `DateTime` moves by the clock alone, since it has no zone. Half past one plus 90 minutes is three o'clock on every date. To take a clock change into account, place it in a zone with `instantIn` first.
- A `TimeOfDay` goes round the clock face, so 22:00 plus four hours is 02:00.

A `DateTime` and a `TimeOfDay` hold whole seconds, so a fraction of a second in the duration is dropped. Neither takes `+` or `-`.

### Showing dates and moments

`Time` writes a `Date`, an `Instant`, a `TimeOfDay` or a `DateTime` for a reader. Only an `Instant` depends on a zone. The other three read the same everywhere, take no `zone`, and can be written by a server component. A `TimeOfDay` takes only `time`, and a `Date` only `date`.

```frame
component Order(placed: Instant, clinicZone: String) {
    view {
        Column {
            Time(placed, zone: clinicZone)
            Time(placed)
            Time(date(2026, 12, 24), locale: "fr-FR", date: "long")
        }
    }
}
```

| Argument | Meaning |
| --- | --- |
| `zone` | A zone name such as `America/New_York`, an offset such as `+05:30`, or `UTC`. The server writes the text in that zone. |
| `locale` | The language and region, `en-US` unless you write another. |
| `date` | `"short"`, `"medium"` (the default), `"long"` or `"none"`. |
| `time` | `"short"` (the default for an `Instant`), `"medium"`, which adds seconds, or `"none"`. |
| `pattern` | Your own layout, such as `"EEE d MMM yyyy, HH:mm"`. It replaces `date` and `time`. |
| `relative` | `true` writes how long ago or how far ahead, such as "3 minutes ago". |

Frame never guesses a zone on the server. Without `zone`, or when it is `none`, the server sends an empty `<time datetime>` and the browser fills in the text using the reader's zone. That needs a client component, so a server component must name a zone. A `Date` takes no zone.

A pattern is built from these letters. Anything that is not a letter is copied, and words go between single quotes, as in `"d MMM 'at' HH:mm"`. Two single quotes write one.

| Letters | Meaning | Example |
| --- | --- | --- |
| `yyyy`, `yy` | Year | 2026, 26 |
| `M`, `MM`, `MMM`, `MMMM` | Month | 3, 03, Mar, March |
| `d`, `dd` | Day of the month | 8, 08 |
| `EEE`, `EEEE` | Weekday | Sun, Sunday |
| `H`, `HH` | Hour from 0 to 23 | 7, 07 |
| `h`, `hh` | Hour from 1 to 12 | 7, 07 |
| `m`, `mm`, `s`, `ss` | Minute and second | 5, 05 |
| `a` | Morning or afternoon | AM |

Names follow `locale`. A pattern for a `Date` cannot use the time letters.

```frame
component Posted(sent: Instant, due: Date) {
    view {
        Column {
            Time(sent, relative: true)
            Time(due, relative: true, locale: "fr-FR")
            Time(sent, zone: "Europe/Paris", pattern: "EEEE d MMMM yyyy 'at' HH:mm")
        }
    }
}
```

A relative time counts from the present moment, so only the browser writes it. The server sends an empty `<time datetime>`, and the page fills it in and keeps it current, checking every ten seconds. It needs a client component and takes no `zone`, `date`, `time` or `pattern`. Under a minute reads "now". After that it counts whole minutes, hours, days, weeks, months and years, where a day is 24 hours, a month 30 days and a year 365 days. A `Date` is compared with the reader's own calendar day, and reads "yesterday", "today" or "tomorrow" when it is one of those. A Frame test sets its own present moment and reader's zone, so it can check these words. See [Dates and the present moment](testing.md#dates-and-the-present-moment).

`locale`, `date`, `time`, `pattern` and `relative` are written in the program. The compiler builds that language's month names and patterns into the app, so the server and every browser use the same words. A program holds each set of words once, however many `Time` controls use it. For a named zone the host supplies the rules, and nothing else. An unknown zone in quotes is a compile error. A name that arrives while running and that the host does not know never stops the page: `Time` writes the moment in UTC and adds "UTC", as in "Mar 8, 2026, 7:05 AM UTC". That can happen when a browser has older zone data than the server, so the server's text and the browser's can differ for that one name. `UTC` and offsets do not depend on the host at all. A program with its own `Time` component keeps it.

Years run from 0001 to 9999. Server and browser hold a `Date`, an `Instant`, a `TimeOfDay` and a `DateTime` as ISO text, and TypeScript sees `string`. A `Duration` is a whole number of milliseconds, and TypeScript sees `number`. An instant arriving from a host with an offset is converted to UTC. Read the current moment in an action with `perform clock.instant()`.

A program that declares its own type with one of these five names keeps it, and a function of yours with the name of a built-in takes precedence over it.


### Text and list functions

Call these as functions or in a chain, as in `name.trim().length()`.

| Text | Result |
| --- | --- |
| `length`, `upper`, `lower`, `trim` | The length in UTF-16 units, or the changed text. |
| `contains(part)`, `startsWith(part)`, `endsWith(part)` | A Bool. |
| `replace(part, other)` | Every occurrence replaced. |
| `split(separator)`, `join(items, separator)` | A list of text, or one text. |
| `toInt`, `toFloat` | An optional number, `none` if the text is not one. |

| List | Result |
| --- | --- |
| `first`, `last`, `at(index)`, `find(item => ...)` | An optional item. Indexes start at 0. |
| `any(item => ...)`, `all(item => ...)` | A Bool. `all` is true for an empty list. |
| `take(count)`, `drop(count)` | The start of the list, or the rest. |
| `pageOf(page, size)`, `pageCount(size)` | One [page of the list](#pages), counted from 1, and how many pages there are. |
| `lookup(item => item.id, id)` | The first item with this key, or `none`. |

Use `lookup` to join two lists. Frame indexes the list once, so it stays fast where a `filter` or `find` inside another list function would compare every pair. The key must be an Int or String and can read only its item. Write the key function at the call, as here. A key function passed in as a parameter also works, but compares each item in turn.

```frame
record Order {
    id: Int,
    product: Int
}

record Product {
    id: Int,
    name: String
}

component Orders(orders: List<Order>, products: List<Product>) {
    view {
        for order in orders key order.id {
            Text(if let product = products.lookup(p => p.id, order.product) {
                product.name
            } else {
                "Unknown product"
            })
        }
    }
}
```

Each update can evaluate up to 200,000 expressions. Beyond that, Frame stops with `Work limit reached`. Nested list functions are the usual cause.

#### Long lists

A list holds at most 50,000 items. Within that, the work limit decides what one update can do, because each item a callback visits counts toward it. An update that would pass the limit is refused and the state stays as it was.

| In one update | Fits up to about |
| --- | --- |
| Show one page with `pageOf` | 50,000 items |
| `sortBy` a field | 50,000 items |
| `filter` on a number, then `sortBy` | 50,000 items |
| `filter` with `contains(lower(…), lower(…))` | 39,000 items |

A longer callback visits more expressions for each item and fits fewer. Past these sizes, have the server filter, sort and page, and hand the program one page. One view still holds at most 4,096 controls, so show a long list a [page at a time](#pages). The measurements are in `benchmarks/react/measurements/limits`.

To change some fields of a record, copy it with `with`, as in `task.with(done: true)`. It works well inside `map`.

A project function with the same name takes precedence. The names `contains`, `lower` and `trim` are reserved.

An `if` in expression position chooses a value. The condition is a `Bool`, both branches have one type, and `else` is required. Chain conditions with `else if`. Only the chosen branch runs.

```frame
component Seats(limit: Int = 3) {
    state count = 1
    state open = false
    let label = if open { "Close" } else { "Open" }
    let price = if count > 10 { 7.5 } else if count > 2 { 9.0 } else { 12.0 }

    action toggle() {
        edit {
            open = !open
        }
    }

    view {
        Button(label, onPress: toggle)
        Text("{count} of {limit} at {fixed(price, 2)}")
    }
}
```

An `if` value also works in edits, lambdas, arguments, style properties and interpolation.

### Values that can be missing

Add `?` to a type when a value can be missing, such as a nullable database column. Use `??` for a fallback or `if let` to work with the value when it is present. The compiler rejects other uses of an optional value until you handle the missing case.

```frame
record Note {
    id: Int,
    title: String?
}

component Preview(note: Note?) {
    state picked: Int? = none

    action pick() {
        if let current = note {
            edit {
                picked = current.id
            }
        }
    }

    view {
        if let current = note {
            Title(current.title ?? "Untitled")
        } else {
            Text("Choose a note")
        }
        Text(if let id = picked { "Picked {id}" } else { "Nothing picked" })
        Button("Pick", onPress: pick, enabled: note != none)
    }
}
```

In JavaScript a missing value is `null`. The host can also leave out an optional component input or record field. Frame ignores record fields that the program does not declare and still checks every declared one.

Use `match` for a variant type or for text. A text match needs `else`, because any other String can arrive. One that produces a value reads its subject once and looks the case up, so a match with thousands of cases costs the same as one with three. One that draws views tests its cases in order.

```frame
component Status(phase: String = "open", owner: String = "") {
    view {
        Title(
            match phase {
                "open" => "In progress"
                "done" => "Finished"
                else => "Unknown"
            }
        )
        Text("Owner: {if owner == "" { "nobody" } else { owner }}")
    }
}
```

An interpolation can also start with a quote, as in `"{"Hi " + name}"`. Strings joined around a brace, such as `"{" + name + "}"`, remain separate. Write `\{` when a literal brace could be read either way.

## Lists and pattern matching

```text
type Focus<T> = Browsing | Picked(T)
fn flip<T>(xs: List<T>) -> List<T> = reverse(xs)
fn describe(f: Focus<String>) -> String = match f {
    Browsing => "Nothing selected"
    Picked(name) => "Selected {name}"
}

component Picker() {
    state items = ["Tidal", "Orbit", "Ember"]
    state focus: Focus<String> = Browsing

    action choose(name: String) !{State} {
        edit { focus = Picked(name) }
    }

    action reorder() { edit { items = flip(items) } }
    view {
        Title(describe(focus))
        Button("Reverse", onPress: reorder)
        for name in items key name {
            Button(name, onPress: choose(name))
        }
    }
}
```

Functions accept multiple type parameters. A sum type can take one. Arguments can be nested, as in `List<Focus<Int>>`. A generic function must type-check for every permitted substitution. Data constructors share a global namespace. Use ordinary positional arguments to supply payloads. A case with no payload can be used as a bare name. Context helps determine its type. For an empty list, write e.g. `state ids: List<Int> = []`. Inference proceeds from expected types and then left to right through the arguments.

Use `match` for data or views. Each case must appear exactly once, and bindings must match the constructor's arity. All expression cases must produce the same type. A view case may use a single control or a braced block of controls. Payload patterns are flat. A new branch can change which fields a derived calculation depends on.

`reverse(xs)` and `rotate(xs)` return a reversed list and a list with its first item moved to the end, respectively. `append(xs, x)` adds one item. `remove(xs, x)` removes every equal item. `count(xs)` gives the length. These operations leave the original list unchanged. A list holds at most 50,000 items. What a program does with a long list is bounded by the [work done in one update](#long-lists). Duplicate keys in one list cause R0602 and prevent the edit from committing.

### Numbers for a reader

`fixed(x, 2)` gives digits and nothing else. To write a number the way a reader expects, with grouping, the right decimal mark, a currency or a percent sign, use these. Each gives a `String`.

```frame
record Line {
    id: Int,
    drug: String,
    qty: Int,
    price: Float
}

component Bill(lines: List<Line>, covered: Float) {
    let total = sum(map(lines, l => float(l.qty) * l.price))

    view {
        Text("{numberText(count(lines))} lines")
        Text("Total {currencyText(total, "USD")}")
        Text("Gesamt {currencyText(total, "EUR", locale: "de-DE")}")
        Text("{percentText(covered, decimals: 1)} covered")
    }
}
```

| Function | Gives | Decimals when not written |
| --- | --- | --- |
| `numberText(x)` | `1,234,567` or `1,234.50` | None for an `Int`, two for a `Float`. |
| `currencyText(x, "USD")` | `$1,234.50` | As many as the currency has: two for dollars, none for yen. |
| `percentText(x)` | `12%` for `0.12` | None. |

Each takes `decimals:` from 0 to 20 and `locale:`, which is `"en-US"` when not written. The language, the currency and the decimals are written in the program. The compiler reads that language's rules and builds them into the app, as it does for [`Time`](#showing-dates-and-moments), so the server and every browser write the same text. A program holds each set of rules once.

A half rounds away from zero, so `1.005` with two decimals is `1.01`. A value that rounds to zero is written without a minus sign.

These functions write numbers. They do not read them. `toInt` and `toFloat` read plain digits with a point, whatever the language. A program that uses these functions takes the full runtime.

### Sort in a language

Plain `sortBy` compares UTF-16 code units. That is fast and predictable, but it puts `Zoë` before `apple` and `Éclair` after `zebra`. Name a language to sort text the way its readers expect.

```frame
record Person { id: Int, name: String }

component Directory(people: List<Person>) {
    let ordered = people.sortBy(p => p.name, locale: "sv")
    view {
        for person in ordered key person.id { Text(person.name) }
    }
}
```

Letters decide first, then accents, then case. Items that are still equal keep their current order. Swedish puts Å, Ä and Ö after Z, Spanish puts Ñ after N, and Czech treats CH as one letter.

The compiler includes the rules in your program, so the server and every browser give the same order. It never uses the browser's own sorting or its Unicode data, which change between versions. The first language adds about 11 KB to a compressed build, and each further one about 0.3 KB. Chinese and Japanese add about 58 KB each, because they order thousands of characters. An app that never names a language grows by about 0.1 KB.

- Write the language as quoted text. To let a person choose, use a branch for each language you support.
- Use a language code without a region, such as `"en"`. Traditional Chinese is `"zh-Hant"`. The compiler lists the 54 supported languages if it does not know the one you wrote.
- Text typed with separate accents sorts like the same text typed whole. Hebrew points and Arabic vowel signs count as accents. Full-width letters and half-width kana sort with their usual forms. Invisible characters, such as a soft hyphen, are ignored.
- Digits compare one at a time, so `item 10` comes before `item 2`.
- The rules come from Unicode 17 and change only when you upgrade Frame. An upgrade that changes them will say so in its notes.

### Positions in a list

Name a second value to number the rows.

```frame
record Track { id: String, title: String, played: Bool }

component Queue(tracks: List<Track>) {
    state unplayedOnly = false
    let visible = tracks.filter(track => !unplayedOnly || !track.played)

    view {
        Toggle("Unplayed only", bind unplayedOnly)
        for track, i in visible key track.id {
            Text("{i + 1}. {track.title}")
        }
    }
}
```

`i` is an Int that starts at 0. It counts the rows being shown, in the order they are shown. Filtering, sorting or inserting renumbers the rows that follow. The name is available inside the loop body only, and it cannot be edited or bound to a control.

A position is a place on screen, not a place in your data. With the filter on, row 0 can be the fifth track. An action that changes a record should receive `track.id`.

The key still decides which row is which. A row that moves keeps its child state and focus and receives its new position as an ordinary value. A key that reads the position is an error, because identity would then stay with the place on screen and state would move to another record.

A row that shows its position renders again when that position changes. Rows that do not move are reused. See [how updates are planned](updates.md).

## Functions, closures and collection operations

```frame
fn offset(n: Int) -> (Int) -> Int = x => x + n
fn transform<T, U>(xs: List<T>, f: (T) -> U) -> List<U> =
    map(xs, f)

component Totals() {
    state delta = 2
    state xs = [3, 1, 5]
    let add = offset(delta)
    let adjusted = map(xs, add)
    let labels = transform(adjusted, n => "Amount {n}")
    let above = filter(xs, n => n > delta)
    let total = reduce(above, 0, (sum, n) => sum + n)
    view {
        Slider("Delta", bind delta, 0..10)
        Text("Total {total}")
        for label in labels key label { Text(label) }
    }
}
```

A lambda has one expression. Write `let double = (n: Int) => n * 2` or `let double: (Int) -> Int = n => n * 2` when there is no surrounding call to infer parameter types. `() => 42` has type `() -> Int`. A callback can be a declared function, a local function value, or another call’s result. For example, `offset(2)(3)` returns 5.

Closures capture immutable values from the current evaluation. A derived field tracks the state and inputs read by its closures. Changing `delta` above recomputes the filter and the offset function. An existing closure still uses the values it captured. The compiler checks a lambda under the same read rules as its surrounding expression, including the rules after an await.

An arrow type describes the parameter and result types. Ordinary expressions require pure functions. In a performed call, [callback effects](callbacks.md) can also include Time and Random. An action that edits state or writes to storage cannot satisfy an arrow type. Pass actions to event inputs and pure functions to calculations. Functions may be parameters and results of `fn`, and values of `let`. Stored state, record fields, list elements, action arguments and storage writes must remain data. Component events still take `Action`. Function types do not carry arbitrary user-defined effects.

| Operation | Semantics |
| --- | --- |
| `filter(xs, x => predicate)` | Keep matching elements in input order. The predicate returns Bool. |
| `map(xs, x => expression)` | Build a new list with the expression’s element type. |
| `map(xs, (x, i) => expression)` | Also read the item's position in that list, from 0. |
| `reduce(xs, initial, (acc, x) => expression)` | Fold from the left. The callback returns the accumulator type. Empty input returns the initial value. |
| `sum(xs)` | Add a `List<Int>` or a `List<Float>`. An empty list gives zero. It adds as `+` does. Use `sum(map(lines, l => l.price))` to total one field. |
| `sortBy(xs, x => key)` | Stable ascending order by Int or String. Keys are evaluated once per element. Strings compare by UTF-16 code unit. |
| `sortBy(xs, x => name, locale: "sv")` | Order text by the [rules of a language](#sort-in-a-language). |
| `contains(text, part)` | Case-sensitive substring test. Use `lower` on both inputs for simple case-insensitive matching. |
| `lower(text)` and `trim(text)` | Unicode default lowercase conversion and trimming of surrounding whitespace. |

`names.map((name, i) => "{i + 1}. {name}")` numbers a list. The position counts the items `map` receives, so `names.filter(...).map(...)` numbers the filtered list. A named function or a function value with a second Int parameter works too. Other list functions do not pass a position. To refer to one item later, keep its id and use `find` or `lookup`, because positions change with the list.

## Typed chains

Write `value.f(x)` for `f(value, x)`. Frame passes the receiver once as the first argument. Remaining arguments can use the normal names. The result type determines what the next dot offers. Autocomplete uses the same type checker, including inside an inferred callback.

```frame
fn descending(xs: List<Int>) -> List<Int> = xs.sortBy(n => n).reverse()

component Counts() {
    state sizes = [3, 1, 5, 2]
    let total = sizes.filter(n => n > 1).descending().reduce(0, (a, n) => a + n)
    view { Text("Total {total}") }
}
```

A bare `record.field` reads a field. Projection also works on a function result. Calls accept built-ins, in-scope pure functions, imported aliases and typed function values with a first parameter. The normal checks for generics, argument counts and types still apply. If a field and a function have the same spelling, write `f(record)` explicitly. A chain cannot invoke an action or turn a source into an ordinary function. Qualified source names, model events and resource policies retain their own meaning.

## Editable components and rows

```frame
record Note { id: Int, title: String }

component Rename(title: Binding<String>) {
    view { TextField("Title", bind title, commitOnBlur: true) }
}

component Notebook() {
    state notes = [Note(7, "Spruce"), Note(9, "Aster")]
    state query = ""
    let matches = filter(notes, n => contains(lower(n.title), lower(query)))
    let visible = sortBy(matches, n => n.title)
    view {
        TextField("Filter", bind query)
        for note in visible key note.id {
            Rename(bind note.title)
        }
    }
}
```

A component input of type `Binding<T>` requires an explicit `bind` argument. Inside the child, reading the input gives its current `T`. The child can bind a control, forward the input to another component, or assign to it inside an action’s `edit`. A forwarded write must be the only assignment in that block so the update always has one owner. Ordinary value inputs and derived fields remain read-only.

The checker can follow a record list through direct aliases, `filter`, `sortBy`, `reverse` and `rotate`, and through a match when every arm traces to the same list. A writable loop requires a direct Int or String key field. The key must be unique throughout the source, including hidden rows. A write resolves its key on the latest list. In the example the first sorted title updates note 9. Removing a row invalidates its old control.

Only non-key fields can be edited through a row. Binding a whole row, a computed key, or a row produced by `map` is rejected. For more complex transformations, capture the stable ID in a typed action and update state explicitly.

`TextField("Name", bind name)` accepts a String binding. The label supplies the accessible name and default placeholder. Optional named arguments control editing.

| Argument | Behavior |
| --- | --- |
| `placeholder: String` | Hint shown in an empty field. |
| `onSubmit: Action` | Enter commits and triggers the action. Enter during text composition is ignored. |
| `submitEnabled: Bool` | Gates the submit action. Defaults to true. |
| `commitOnBlur: Bool` | Defaults to false for immediate updates. When true, keep a local draft, commit on Enter or focus loss, and cancel with Escape. |
| `required: Bool` | A blank or whitespace-only value cannot submit. In deferred mode it also cancels the edit. |
| `kind: String` | `"text"`, `"email"`, `"password"`, `"search"`, `"tel"`, `"url"`, `"date"`, `"time"`, `"datetime"`, `"number"` or `"decimal"`. Phones show a matching keyboard or picker. The bound value is always a String. See [dates and numbers in a field](#dates-and-numbers-in-a-field). The development tools hide what is typed into a password field. See [what the tools hide](implementation.md#what-the-development-tools-hide). |
| `autofill: String` | An HTML autocomplete value, such as `"name"` or `"new-password"`. Email, password, tel and url kinds have a default. Other fields turn autofill off. A field that asks for a password, a sign-in code or a payment card is hidden in the development tools, as a password field is. |
| `maxLength: Int` | The most characters a person can type, written as a number from 1 to 65536. Without it a field holds 65536. |
| `enabled: Bool` | `false` turns the field off. It cannot be changed or focused, and it is not sent with a form. |
| `error: String?` | What is wrong with this field, or `none`. The text is shown after the field and read out with it, and the field is marked invalid while there is one. |

#### A field that is off or wrong

Lock a form while it saves, and put each message on the field it is about.

```frame
component Signup() {
    state name = ""
    state saving = false
    let problem: String? = if length(trim(name)) < 2 { "Enter your full name" } else { none }

    action save() {
        edit {
            saving = true
        }
    }

    view {
        TextField("Name", bind name, showLabel: true, enabled: !saving, error: problem)
        Button("Save", onPress: save, enabled: problem == none && !saving)
    }
}
```

An error on the field is tied to it, so a screen reader reads the message when the field is reached and says that the field is invalid. `ErrorText` beside a field is only text near it. Use `ErrorText` for a message about the whole form, which is announced when it appears. A field's own error is not announced on its own, so that it does not interrupt someone who is still typing.
| `lines: Int` | Show a paragraph field with this many rows, 1 or more. Enter starts a new line and Ctrl+Enter or Cmd+Enter submits. |
| `showLabel: Bool` | Show the label above the field. It stays visible while people type. Defaults to false. |
| `sensitive: Bool` | `true` hides what is typed from the [development tools](implementation.md#what-the-development-tools-hide), for a value such as an access key or a member number. It changes nothing on the page. Write `true` or `false`, not a computed value. |

#### Dates and numbers in a field

A field holds text, and the program reads it. For a date, a time or both, the browser shows its own picker and gives complete text or none: while a person is still choosing, the bound value is empty.

```frame
component Visit() {
    state born = ""
    state doses = ""
    let age = 2026 - year(toDate(born) ?? date(2026, 1, 1))
    let total = (toInt(doses) ?? 0) * 2

    view {
        TextField("Date of birth", bind born, kind: "date", showLabel: true)
        TextField("Doses a day", bind doses, kind: "number", showLabel: true)
        Text("Age {age}, {total} tablets")
    }
}
```

| Kind | The text it gives | Read it with |
| --- | --- | --- |
| `"date"` | `2026-03-08` | `toDate` |
| `"time"` | `14:30` | `toTimeOfDay` |
| `"datetime"` | `2026-03-08T14:30`, with no zone | `toDateTime`, then `instantIn` to place it in a zone |
| `"number"` | Whatever was typed, with the number keys on a phone | `toInt` |
| `"decimal"` | The same, with a decimal key | `toFloat` |

A number field keeps what was typed, so `12a` reaches the program and `toInt` gives `none`. Show that to the person rather than dropping it. A decimal is written with a point. In a [test](testing.md), `enter` accepts for a date or time field only what a picker can give, or `""`.

Live input writes reach the state owner on each keystroke. The debugger groups a continuous typing session into a single undo step. An uncommitted deferred draft is local to the control and can be lost when the control remounts.

## Models and events

```text
model Score(start: Int = 0) {
    state points = start
    action add(n: Int) !{State} { edit { points += n } }
}

component Game() {
    own home = Score()
    own guest = Score(2)
    view {
        Text("{home.points} to {guest.points}")
        Button("Home +1", onPress: home.add(1))
        Button("Guest +1", onPress: guest.add(1))
    }
}
```

Each `own` gives the component an independent set of state, derived values and actions. A model has no view. Its inputs can come from the component's parameters or constant expressions. A model cannot own another model in this release.

Use `Action` for parameterless callbacks and `Action<T>` to accept a value from a control. Pass a handler by name, as in `onChange: choose`. For a typed action, `onPress: choose(item.id)` captures the argument when the view is built. Pressing the button runs the action against the current component. A host may also call `dispatch('choose', 3)`.

An action can branch with `if`, `else if` and `else`, and stop early with `return`. `if let` names an optional value inside the first branch.

```frame
component Seats(limit: Int = 3) {
    state count = 1
    state picked: Int? = 2

    action add(extra: Int) {
        if extra == 0 {
            return
        }
        if count + extra > limit {
            edit {
                count = limit
            }
        } else {
            edit {
                count += extra
            }
        }
    }

    action clear() {
        if let seat = picked {
            edit {
                count -= seat
                picked = none
            }
        }
    }

    view {
        Text("{count} of {limit}")
        Button("Add 1", onPress: add(1))
        Button("Clear", onPress: clear)
    }
}
```

Conditions use the values from the start of the action, like `let`, so an earlier `edit` in the same action does not change them. A name defined inside a branch is available only there. A branch can also await a [server action](actions.md#choose-a-write-then-continue), a source read in a `latest action`, or a storage write, and later steps continue afterwards. An early return makes `dispatch` resolve to `false`.

Frame infers a set of effects for each action. An optional annotation gives the allowed effects. `edit` needs `State`. The operation `try await store.write(data)` needs `Storage`, `Async` and `Fail`. An action that also edits state can declare `!{Storage, Async, Fail, State}`. Omitting a required effect gives E0413. This is a fixed set of checked effects. User-defined effects and handlers are future work.

[JavaScript effects](effects.md) are checked at import and use sites. A JavaScript signature alone gives no purity guarantee. Call an unknown import with `try await` in a `single action` with explicit `Foreign`. Imported effects contribute to the action set alongside `Async` and `Fail`. The verified subset and explicit purity assumptions are available in ordinary expressions.

[Time and randomness](capabilities.md) are available as synchronous `let` captures using `perform`. A clock read needs `Time` and an integer draw needs `Random`. These operations are confined to actions.

## Server actions

A declaration like `server action catalog.rename(id: Int, title: String) -> String invalidates api.title` describes a typed write. Its optional invalidation list names ordinary sources. The host supplies the handler and permission policy. A client action can capture values, propose changes, call the server and reconcile with the returned data.

```frame
action save() !{State, Server, Async, Fail} {
    let next = draft.trim()
    optimistic { title = next }
    let accepted = try await catalog.rename(2, next)
    edit { title = accepted }
}
```

The proposal, result binding and final edit are optional. A server write takes one direct call. Each block uses `=` once per whole local state field. Frame orders concurrent results per field using invocation order. A rejection removes its own proposal. Commands on the server still require an application-level policy for persistence and concurrency. See [server actions](actions.md) for all rules and a runnable example.

## Composition and React controls

Declare `children: View` to accept a trailing block. Place `slot children` in the receiving view. A named parameter like `tools: View?` receives a direct `tools { ... }` block inside the same call. The explicit `slot tools { ... }` form also works. A slot retains the caller’s bindings and actions. Frame checks names, required content and duplicate blocks. The [composition guide](composition.md) has complete examples.

Write `react component Picker(value: String, onChange: Action<String>)` without a body to declare a host-provided control. Use it in a view like any other component. Define the control in the React host and register it by its declared name. Use `--target types` for [typed React props](typescript.md).

## Asynchronous resources

Declare a source at file scope. Its name identifies a service supplied by the host. Parameters and results are typed data. A resource reads one such source on behalf of its component. The full example lives in [Search.frame](../examples/Search.frame).

```frame
record Preset {
    id: Int, title: String, palette: String
    ink: Color, trails: Int
}
source api.search(query: String) -> List<Preset>

component Search() {
    state query = ""
    let term = trim(query)
    resource results = api.search(term).debounce(300ms).latest()

    view {
        TextField("Search", bind query)
        match results {
            Loading => Spinner("Searching…")
            Failed(error) => {
                ErrorText(error)
                Button("Try again", onPress: results.retry)
            }
            Ready(items) => Text("Found {count(items)} presets")
        }
    }
}
```

The compiler checks the arguments and gives `results` the type `Resource<List<Preset>>`. Pattern matching works in both views and expressions. The three cases are `Loading`, `Failed(String)` and `Ready(T)`. An empty list is a successful response. An unregistered provider, rejected read or invalid payload produces a failure. Arm names are local to the resource type, so user-defined sum types can still use these names.

- By default a resource starts in `Loading` on mount and whenever its evaluated arguments change. Changing unrelated state or adding whitespace that `trim` removes does not start another read. Returning to an earlier query starts a fresh request. Sharing is opt-in.
- `.debounce(300ms)` waits for 300 milliseconds of quiet before calling the host. Use a whole duration from `0ms`. The default is zero.
- `.latest()` is the cancellation rule, including when omitted. A replacement cancels any waiting timer and signals an active request to stop. Late successes and errors are discarded even if the provider ignores cancellation and the query changes from A to B and back to A.
- Pass `results.retry` to an event input to start a fresh read immediately. It also works as refresh after success. It bypasses the debounce delay.
- Resources live on components. Models cannot own them. A component or model can also await a source in a [latest action](cancellation.md). Group independent reads in a [parallel block](parallel.md) to run them concurrently. Removing an instance cancels its reads. Use actions for writes.
- History restores response data, failure messages and loading states without calling providers. A restored loading state waits for **Resume**, a retry or a change in arguments. A behavior change preserves compatible component state and restarts reads. A style-only edit keeps the running request.

### Freshness and retention

```frame
source api.search(query: String) -> List<String>

component Lookup() {
    state q = ""
    resource hits = api.search(q.trim().lower())
        .debounce(250ms).cacheFor(5min).staleAfter(30s)
        .refreshOnFocus().latest()
    view { TextField("Search", bind q) }
}
```

The source here expects a host that returns strings. The playground catalog returns records, as shown in [Chains.frame](../examples/Chains.frame).

- Any of `cacheFor`, `staleAfter` or `refreshOnFocus` enables sharing in the mounted app. The provider, qualified source name, declared data shape and evaluated arguments must match. A departing reader withdraws its interest. Only the final departure aborts the shared operation.
- `.staleAfter(30s)` makes a completed result fresh for 30 seconds. A fresh hit is ready immediately. Freshness defaults to zero.
- `.cacheFor(5min)` lets the app reuse a result for five minutes after completion, subject to capacity. Omit it to retain the result for the freshness window. Both durations accept whole numbers followed by `ms`, `s`, `min` or `h`, up to 24 hours. Freshness cannot exceed retention. Use each modifier at most once.
- A stale but retained hit remains `Ready` while a new read runs. If that background read fails, the old data stays visible. An expired hit starts in `Loading`. These windows control reuse. They do not remove displayed data on a timer.
- `.refreshOnFocus()` asks for a background read when a stale, ready view regains window focus. It does not poll. A retry bypasses the cache and delay and can join a pending read. Successful refreshes update mounted peers. History replay reads only its checkpoint and ignores focus until a new request is made.

## State and time

- `state` initializers can read input parameters. They run once when a component mounts. A state field may include an explicit type.
- Component-level `let` declarations read inputs, state and earlier derived values. The browser interpreter caches each derived expression and checks the fields it read. A branch may change which fields are tracked. Ordinary view expressions are evaluated when rendering.
- An action starts with an immutable snapshot. Ordinary local reads refer to that snapshot. An ordinary synchronous or storage `edit` processes assignments in order against current state. It publishes a single update after successful evaluation. Use `=`, `+=`, `-=` and `*=`. The compound forms apply to Int fields.
- State fields are writable only inside an edit or optimistic block or through a control's `bind`. Edits may call pure functions. Derived names inside an edit are rejected because the draft may have changed.
- `latest action` runs one or more typed source reads on demand. Repeating it on the same instance aborts the previous chain. Only the current invocation may publish its optional final edit. The inferred effects include `Read`, `Async` and `Fail`, plus `State` for the edit. Use `name.cancel` as an event to cancel the current invocation.
- `single action` allows only one invocation of that action per mounted instance while it is pending. It is required for `store.write` and optional for server actions.

```frame
single action save() {
    let sent = draft
    try await store.write(sent)
    edit { saved = sent }
}
```

For this storage adapter, a new draft made while the write is pending remains intact. After suspension, choose a value captured in a local before `await` or read current state in an edit. A direct read of component state after suspension outside an edit reports E0521. A failed write skips later steps, clears `save.pending` and sets `save.error`. Use `if let e = save.error { ErrorText(e) }` to render the error. Disposal signals cancellation to the storage adapter and prevents late state commits. It cannot reverse an external write that has already happened.

## Views

| Form | Purpose |
| --- | --- |
| `Column(gap: 12px) { ... }`, `Row { ... }` | Lay out children. The gap is optional. |
| `Grid(columns: 3) { ... }` | Lay out equal-width tracks. The default is two columns. |
| `Title("Heading")`, `Text("Count {n}")`, `ErrorText(e)` | Display text. |
| `Title("Prescriptions", level: 1)` | A heading at a [level](#heading-levels) from 1 to 6. Without `level` it is 2. |
| `Spinner("Searching…")` | Show an activity indicator with an optional status message. |
| `Button("Add", onPress: add, enabled: ready)` | Dispatch a named action. Enabled defaults to true. Use `quiet: true` for a secondary button. |
| `TextField("Search", bind query)` | Edit a String, optionally deferring the write. |
| `Slider("Step", bind step, 1..10)` | Bind Int state. `enabled: false` turns it off. |
| `Toggle("Visible", bind visible)` | Bind Bool state. `enabled: false` turns it off. |
| `Select("Size", bind size, ["S", "M", "L"])` | Bind one [choice from a list](#select-link-and-image). |
| `Pager("Orders", bind page, pages: 14)` | Move between the [pages](#pages) of a long list. |
| `Link("Docs", to: "/docs")` | Go to an address. |
| `Image("/canyon.jpg", alt: "A red canyon")` | Show a picture with its description. |
| `Palette("Ink", bind ink)` | Bind Color state. `enabled: false` turns it off. |
| `Plot(paths, ink: ink, height: 88px)` | Draw 1 or more paths. Height is optional. Supply `paper: #f7f5ed` to draw a single ink on a solid ground. `trace(count, seed)` accepts an optional Int seed. |
| `if visible { Detail() } else { Text("Hidden") }` | Conditionally mount a subtree. Use `else if` for further conditions. |
| `for item in items key item.id { ... }` | Render an ordered list of keyed children. |
| `for item, i in items key item.id { ... }` | Also give each row its [position](#positions-in-a-list), from 0. |
| `match focus { Browsing => Text("Choose") Picked(n) => Title(n) }` | Render the selected case. |
| `Tally("Home", 0) key round` | Use an Int or String as part of a child's identity. |

#### Heading levels

People who use a screen reader often move through a page by its headings, so the levels are the page's outline. Give a page one `Title` at level 1 that names it. Use 2 for its main sections and 3 for parts of a section, and do not skip a level on the way down. The level is written as a number in the program, and it does not change how a title looks. Style a `Title` to change that.

#### Tables

Use a `Table` for data that has columns. It is written as a real table, so a screen reader can say which column and row a cell is in. A `Row` or a `Grid` only looks like one.

```frame
record Rx {
    id: Int,
    drug: String,
    dose: String
}

component Sheet(items: List<Rx>) {
    view {
        Table("Prescriptions", headers: ["Drug", "Dose"], rowHeader: true, showLabel: true) {
            for item in items key item.id {
                TableRow {
                    Text(item.drug)
                    Text(item.dose)
                }
            }
        }
    }
}
```

| Part | Meaning |
| --- | --- |
| `Table("Prescriptions", …)` | The table's name. It is read out with the table. `showLabel: true` also shows it as a caption. |
| `headers: ["Drug", "Dose"]` | One header for each column, written as a list. Give every column a name, including a column of buttons. |
| `rowHeader: true` | The first cell of each row names the row. Use it when one column identifies the row, such as a name. |
| `TableRow { … }` | One row. Each child is one cell, and there is one for each header. A cell can be any control, or a `Column` or `Row` that holds several. |

Rows are written directly, in a `for` loop, or in an `if` or `match`. Give a loop a `key`, and a row keeps its place in the page when the list changes or is sorted. A server component can draw a table.

##### Columns that align, stay and line up figures

When a column needs more than a name, describe it with a `TableColumn` before the rows. Use `TableColumn` or `headers:`, not both.

```frame
record Order {
    id: Int,
    drug: String,
    qty: Int,
    price: Float
}

component Orders(items: List<Order>) {
    view {
        Table("Orders", stickyHeader: true, height: 320px) {
            TableColumn("Drug", pin: "start")
            TableColumn("Qty", numeric: true)
            TableColumn("Price", numeric: true)
            TableColumn("Status", align: "center")
            for o in items key o.id {
                TableRow {
                    Text(o.drug)
                    Text("{o.qty}")
                    Text(currencyText(o.price, "USD"))
                    Text("Filled")
                }
            }
            TableRow(pin: "bottom") {
                Text("Total")
                Text("{sum(items.map(o => o.qty))}")
                Text(currencyText(sum(items.map(o => o.price)), "USD"))
                Text("")
            }
        }
    }
}
```

| Part | Meaning |
| --- | --- |
| `TableColumn("Price", …)` | One column and its header. The name can be any text. The rest is written as fixed values. |
| `numeric: true` | Align the column to the end and give every digit the same width, so amounts line up. Format the amount itself with [`currencyText` or `numberText`](#numbers-for-a-reader), which sets the decimal places. |
| `align: "start"`, `"center"`, `"end"` | Where the column's text sits. It follows the reading direction. |
| `pin: "start"`, `"end"` | Keep the column in view while the others scroll sideways. Pinned columns come first or last. When two are pinned on one side, give the outer one a `width:`. |
| `width: 160px` | A fixed width for the column. |
| `stickyHeader: true` | Keep the header row in view while the rows scroll. |
| `TableRow(pin: "top")`, `"bottom"` | Keep a row in view under the header or at the foot, such as a total. Write it directly in the table, outside a loop. A row pinned to the top keeps the header in view too. |
| `height: 320px` | The table scrolls inside this height. |

A table with a pinned column or a `height:` scrolls inside its own box. The box is named for assistive technology and takes keyboard focus, so arrow keys and Page Down scroll it. With `stickyHeader: true` and neither of those, the header stays at the top of the page while the page scrolls. A pinned column shows its header in view only when the table also has a `height:`.

Parts that stay in view cover what scrolls under them, so the table is given the browser's page color. If the page has its own color, set the same `background:` on the table.

A table with described columns, a sticky header or a pinned row uses the full runtime.

##### Sort from a header

Mark a column `sortable: true` and its header becomes a button. The table binds which column is sorted and which way. The program holds both and sorts the rows, so the same form works when a server does the sorting.

```frame
record Order {
    id: Int,
    drug: String,
    price: Float
}

component Orders(items: List<Order>) {
    state by = ""
    state down = false
    let sorted = match by {
        "Drug" => items.sortBy(o => o.drug)
        "Price" => items.sortBy(o => o.price)
        else => items
    }
    let shown = if down { sorted.reverse() } else { sorted }

    view {
        Table("Orders", sort: bind by, descending: bind down) {
            TableColumn("Drug", sortable: true)
            TableColumn("Price", numeric: true, sortable: true)
            for o in shown key o.id {
                TableRow {
                    Text(o.drug)
                    Text(currencyText(o.price, "USD"))
                }
            }
        }
    }
}
```

| Part | Meaning |
| --- | --- |
| `sort: bind by` | Text that names the sorted column. It is empty while nothing is sorted. |
| `descending: bind down` | A Bool for the direction. Bind both. |
| `sortable: true` | Pressing the header sorts by this column, then the other way, then not at all. The sorted header says which way to assistive technology. |
| `sortKey: "price"` | The text bound for this column, in place of its name. Give one when the name is not fixed text, such as a name in the reader's language. |

##### Choose rows for bulk actions

Bind a list of ids with `selected:` and give each row its `id:`. The table adds a column of checkboxes, with one in the header for every row shown. A bulk action is an ordinary button that reads the list.

```frame
record Order {
    id: Int,
    drug: String
}

component Orders(items: List<Order>) {
    state picked: List<Int> = []

    action clear() {
        edit { picked = [] }
    }

    view {
        Table("Orders", selected: bind picked) {
            TableColumn("Drug")
            for o in items key o.id {
                TableRow(id: o.id) {
                    Text(o.drug)
                }
            }
        }
        Button("Clear {count(picked)}", onPress: clear, enabled: count(picked) > 0)
    }
}
```

| Part | Meaning |
| --- | --- |
| `selected: bind picked` | A `List<Int>` or `List<String>` of the chosen rows' ids, in the order they were chosen. |
| `TableRow(id: o.id)` | The id this row adds to the list. Every row needs one, except a pinned row, which is not chosen. |
| The header's checkbox | Chooses every row shown, or clears them when all are chosen. With some chosen it shows the mixed state. Rows chosen on another [page](#pages) stay chosen. |
| `selectLabel: "Select"`, `selectAllLabel: "Select all rows"` | The words for assistive technology. A row's checkbox is named with `selectLabel` and the text of the row's first cell, such as "Select Amoxicillin". |

The list holds ids, so it survives sorting and paging, and an action can use it directly: `items.filter(o => picked.any(id => id == o.id))` gives the chosen orders.

##### Pages

Show a long list a page at a time with `pageOf` and a `Pager`.

```frame
record Order {
    id: Int,
    drug: String
}

component Orders(items: List<Order>) {
    state page = 1

    view {
        Table("Orders", headers: ["Drug"]) {
            for o in items.pageOf(page, 25) key o.id {
                TableRow {
                    Text(o.drug)
                }
            }
        }
        Pager("Orders", bind page, pages: items.pageCount(25))
    }
}
```

| Part | Meaning |
| --- | --- |
| `items.pageOf(page, 25)` | The items on that page. Pages are counted from 1. A page past the end gives the last page, so a list that shrinks still shows something. |
| `items.pageCount(25)` | How many pages the list fills. An empty list is one empty page. |
| `Pager("Orders", bind page, pages: n)` | Navigation named "Orders" with a Previous button, "Page 2 of 14" and a Next button. It binds an Int. The page text is announced when it changes. |
| `previous:`, `next:`, `status:` | Replace the three texts, for another language or other words. `status: "Sida {page} av {n}"` |

Only the rows of the page shown are built, so a paged table stays far below the limit on controls in one view. When the server holds the list, ask it for one page and give `Pager` the number of pages it reports.

A table whose name and headers are plain text can use the [smaller renderer](updates.md) when the rest of the program qualifies. A fixed, keyed list of rows then changes one row without touching the others, as a list in a `Column` does. Otherwise a table uses the full runtime, where one view holds up to 4,096 controls. A table with four cells in a row reaches that at about 800 rows, so show a long list a page at a time.

The React host ties identity to parent, view position, component type and optional key. Removing the subtree or changing the key discards local state. A list item uses its key in place of its index. Reordering items with distinct Int or String keys preserves child state. The live preview also tolerates inserting an unrelated sibling of a different kind.

### Select, Link and Image

```frame
record Person { id: Int, name: String }

component Assign(people: List<Person>) {
    state size = "M"
    state owner: Int? = none

    view {
        Select("Size", bind size, ["S", "M", "L"], showLabel: true)
        Select("Owner", bind owner, people, key: p => p.id, text: p => p.name,
               placeholder: "Nobody")
        Link("Team handbook", to: "/handbook")
        Image("/team.jpg", alt: "The team at lunch", width: 320px, height: 200px)
    }
}
```

`Select` keeps the type of its options. They can be text, numbers, records or variants.

| Argument | Behavior |
| --- | --- |
| `key: x => x.id` | Turn an option into the value to bind. Leave it out when the options are the values. |
| `text: x => x.name` | Label each option. Required unless the options are String or Int. |
| `placeholder: String` | Shown while nothing is chosen. An optional field, such as `Int?`, can always be cleared by choosing it again. Its default is `None`. |
| `enabled: Bool` | Defaults to true. |
| `error: String?` | What is wrong with the choice, or `none`. Shown after it and read out with it, as for a [text field](#a-field-that-is-off-or-wrong). |
| `showLabel: Bool` | Show the label above the control. Defaults to false. The label is always the accessible name. |

If the bound value is not among the options, no option is shown as chosen. Two options with the same value are an error.

`Link` takes its text first, or a block of inline content such as an `Image`. Use `newTab: true` to open a new tab and `current: true` to mark the page the reader is on. `Link` accepts a path or an `http`, `https`, `mailto`, `tel` or `sms` address. A fixed address with another scheme, such as `javascript:`, is a compile error. An address computed while running that uses one becomes a link that cannot be followed.

Links are ordinary page links by default. To use a router, pass its component to `configure({ Link })`. It receives `href` and the rest of the attributes. A server page and each client entry are configured separately.

`Image` always needs `alt`. Describe the picture, or write `alt: ""` when it is only decoration. Give it a `width` and `height` to keep the page from moving while it loads. It fills that space and crops the edges. Use `contain: true` to show the whole picture. Images load as they come near the screen. Add `eager: true` to one that is visible at the start.

`Link` and `Image` work in server components. `Select` needs a client component. If your program already declares its own `Select`, `Link` or `Image` component, yours is used. [Guide.frame](../examples/Guide.frame) is a small app that uses all three with no JavaScript or TypeScript.

## Styles and themes

A style is a typed value applied to a built-in control. Inline properties are convenient for one-off values. Use a named style to share declarations or a pure function to choose them from the data.

```frame
theme Studio {
    colors { primary = #2250a4 }
    space { card = 22px }
    dark { colors.primary = #3566be }
}

type Density = Compact | Roomy

style panel: Column {
    background: colors.surface
    radius: radius.lg
    gap: 12px
    when focusWithin { outline: ring.focus }
}

fn spacing(size: Density) -> Style<Column> =
    style {
        padding: match size {
            Compact => space.sm
            Roomy => space.card
        }
    }

style actionButton: Button {
    background: colors.primary
    color: colors.onPrimary
    transition: 150ms easeOut
    when hover { opacity: 0.9 }
    when pressed { scale: 0.97 }
    when focusVisible { outline: ring.focus }
    when reducedMotion { transition: none }
}

component Sample() {
    state n = 0
    action countUp() { edit { n += 1 } }
    view {
        Column(style: [panel, spacing(Roomy)], paddingTop: 8px) {
            Text("Count {n}", color: colors.text, weight: semibold)
            Button("Add", onPress: countUp, style: actionButton, part: increment)
        }
    }
}
```

A `Style<Button>` cannot be applied to a Column. Styles can be function results, arguments to pure functions, or local computations. They cannot be stored in component state or passed across a user component boundary as props. Pass data such as density or ink instead. Style lists compose left to right. A later declaration wins for the same property under the same condition. Inline properties apply last. Frame expands padding to four sides first, so the sample uses 8px at the top and 22px elsewhere. Duplicate names in one block are errors. A style expression in a known context can also use `style: style { radius: 12px }`.

### Tokens and modes

The first theme extends the built-in `colors`, `space` and `radius` groups. Define the complete set of new names there. Additional themes override those names. Apply a theme at a control with `theme: Studio`. Values cascade to descendants as CSS custom properties. The default mode follows the system preference. Select `themeMode: light`, `dark` or `auto` on a control. A dark block accepts dotted names such as `colors.primary`. Token definitions are six-digit colors or integer pixel lengths. Use tokens directly as property values, in a stroke, or as branches of an exhaustive match. The editor suggests names after the group and a dot.

### Layout, interaction and motion

| Properties | Supported values |
| --- | --- |
| `padding`, `paddingX`, `paddingY`, `paddingTop`, `paddingBottom`, `paddingLeft`, `paddingRight`, `margin`, `radius` | Length |
| `width`, `height`, `minWidth`, `minHeight`, `maxWidth`, `maxHeight`, `fontSize`, `letterSpacing`, `lineHeight` | Length |
| `background`, `color` | Color |
| `border`, `outline` | `stroke(2px, colors.primary)` or `ring.focus` |
| `weight`, `textAlign` | `regular`, `medium`, `semibold`, `bold` and `start`, `center`, `end`, `left`, `right` respectively |
| `shadow`, `overflow` | `none`, `sm`, `md`, `lg` and `hidden`, `auto`, `visible`, `clip` respectively |
| `opacity`, `scale` | A decimal literal from 0 to 1 for opacity, or 0 or more for scale. An Int expression also works. |
| `gap`, `container` | Row, Column and Grid accept a length and a Boolean literal respectively. |
| `align`, `justify` | On layout groups, use `start`, `center` or `end`. Align also accepts `stretch` or `baseline`. Justify also accepts `spaceBetween`, `spaceAround` or `spaceEvenly`. |
| `wrap`, `columns` | Row and Column take `wrap` or `nowrap`. Grid takes 1 or more columns. |

A conditional block can use `hover`, `pressed`, `focus`, `focusVisible`, `focusWithin`, `disabled`, `reducedMotion` or a container width comparison. The browser evaluates these conditions. Frame enables a root query container when needed. Put `container: true` on a layout group to make it the nearest container for its descendants. A grid responds to its ancestor’s width. For example, `style cells: Grid { columns: 3 when container.width < 440px { columns: 1 } }`. The comparison operators are `<`, `<=`, `>` and `>=`. Conditions can nest up to four levels.

Use `transition: 180ms easeOut` to interpolate supported properties or `animation: riseIn 240ms ease` for an entrance. Available effects are `fadeIn`, `riseIn` and `popIn`. Durations are 0–60,000ms. Easing options are `ease`, `easeIn`, `easeOut`, `easeInOut` and `linear`. Both declarations accept `none`. The generated rules disable transitions and animations for reduced motion. Preserve visible keyboard focus with `outline: ring.focus`.

Inside a style block, `web { backdropFilter: blur(8px) mixBlendMode: multiply }` opts in to browser effects. Supported blend modes are `normal`, `multiply`, `screen`, `overlay` and `difference`. The checker rejects raw CSS strings and unsupported property names. Use host classes for additional CSS. The graphical features target HTML and React.

## Native subset

One component, Int or Bool inputs and fields, scalar pure functions, synchronous parameterless actions, interpolation in literal labels, conditional branches, Title, Text, Button, Slider, Toggle and Row or Column groups. Layout groups print in order. The terminal recomputes derived fields each time it prints. Graphical controls, record state, nested components, resources and asynchronous storage use the web targets.

## Deliberate limits

Modules use explicit named imports. Sum types support one type parameter. Recursion is unsupported. The asynchronous operations are host-provided reads, storage writes, typed server actions and JavaScript action steps. The native renderer targets the terminal. The typed IR is a versioned development format. Version 4 adds source contracts, resource declarations and retry events. Version 5 adds compiled style declarations and a theme table. Version 6 adds field access on computed values and shared reads. Version 7 adds slots, typed callback inputs and React declarations. Version 8 adds explicit client and server placement. Version 9 adds typed server action contracts, call results and optimistic changes. Version 10 records JavaScript effect evidence, checked adapter expressions and action steps. Version 11 adds host operation captures. Version 12 records performed helper calls, their host reads and declared function effects. Version 13 adds latest actions, source read steps and cancel events. Version 14 adds parallel source reads. Version 15 adds typed source failures, exhaustive recovery and per-case retry policies. Version 16 adds shared resource recovery, refresh status and typed server action failures. The interpreter supports IR versions 1 through 16. Resources run in the interpreter and the HTML and React targets. Standalone WebAssembly exports only eligible integer functions.

## Typed source failures

A client source may append `throws` and a declared variant type after its result. In a latest action, each await of that source requires an exhaustive `recover` block. Each case can supply a result or stop the action with `fail` and a String. A case can prefix either outcome with a bounded retry policy. See [typed failures and recovery](recovery.md) for the grammar in use, host contract and diagnostics.

A client resource with a typed source requires the same exhaustive block after its final modifier. Recovery uses only payloads and pure helpers. A failed background refresh preserves ready data. Inspect `.refreshing` and `.refreshError` in the view.

A server action can declare `throws` before `invalidates`. Its caller must handle every case with `fail` and a String. Only a validated server result confirms a write. See [recovering shared reads and rejected writes](recovery25.md).
