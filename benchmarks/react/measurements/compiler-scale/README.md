# How compile time grows

Measured December 26, 2026, for issue #85, when the compiler's size limits were removed. `scale.json` and `depth.json` are written by `node benchmarks/react/compiler-scale.mjs`, on Node 22 in the development container.

## Size

Each case grows in one way and is timed at 2,000, 4,000, 8,000 and 16,000 of that thing. The last column is the time at 16,000 over the time at 8,000. A value near 2 means the time is in step with the size.

| Case | Stage | Time at each size | Last doubling |
| --- | --- | --- | --- |
| Components in one file | compile and emit | 122 / 249 / 490 / 1,035 ms | 2.1 |
| Components in one file | format | 263 / 539 / 1,066 / 2,331 ms | 2.2 |
| Files, one component each | compile | 253 / 373 / 868 / 1,621 ms | 1.9 |
| State fields in one component | compile and emit | 8 / 14 / 27 / 57 ms | 2.1 |
| Actions in one component | compile and emit | 26 / 48 / 104 / 214 ms | 2.1 |
| Controls in one view | compile and emit | 25 / 44 / 91 / 191 ms | 2.1 |
| Styled controls | compile and emit | 61 / 121 / 250 / 509 ms | 2.0 |
| Items in a list written in source | compile and emit | 4 / 6 / 11 / 22 ms | 2.0 |
| Calls nested in strings, on one line | read | 17 / 26 / 54 / 118 ms | 2.2 |
| A pasted JSON document, on one line | read | 9 / 20 / 50 / 131 ms | 2.6 |

`scale.json` has all 33 cases. Every one is between 1.7 and 2.6.

## What was not in step, and the fix

Removing the limits exposed eight places where time grew with the square of the size or worse. Each was fixed in the same change.

| What grew | Before | After | Fix |
| --- | --- | --- | --- |
| 6,000 actions in one component | 2,525 ms | 169 ms | A block's scope adds to the scope around it. It used to be a copy of it. |
| 8,000 state fields in one component | 1,043 ms | 71 ms | The names a state's first value may read are gathered once for the component. |
| Strings nested 4,000 deep on one line | 136,937 ms | 41 ms | Each string and interpolation is judged once, where it stands, with the answers kept by place. |
| 8,000 nested `if` in a string, each ending in a mistake | 47,029 ms | 61 ms | What a judged expression came to is kept by where it starts, and tokens are read only as asked for. |
| 8,000 parentheses round a string | 3,439 ms | 15 ms | One pass matches every parenthesis. Each used to search for its own partner. |
| A 0.9 MB JSON document pasted into a string | 63,153 ms | 131 ms | Strings read through the same place share one answer. |
| Editor completion in a 2.7 MB file of 16,000 components | 4,056 ms | 663 ms | The editor finds a declaration by name. It used to look along the list for each one. |
| A mistake on one line holding 32,000 strings | 1,113 ms | 47 ms | Line starts are found once. Error recovery used to search back from each token. |

The first two and the editor's were reachable by ordinary programs. The rest need a single line of text nested thousands deep or hundreds of kilobytes long, which the earlier limits used to cut short.

One more case was fixed afterwards, for issue #87: editor completion on a single line of 256 KB that holds 32,000 unclosed braces took 22 seconds and takes 155 ms.

## Depth

Measured December 27, 2026, for issue #86.

A run of operators and a text match that produces a value are held as lists, so their length is not depth. The search stops at 262,144 and found no ceiling for either. Before, each was a tower of nodes, and the type checker was the first pass to give out.

| Shape | Before | Now |
| --- | --- | --- |
| Terms in `a + b + c` | 895 | no ceiling found |
| Terms in `a && b && c` | 927 | no ceiling found |
| Terms in `s + s + s` | not measured | no ceiling found |
| Arms in a `match` on text, for a value | 2,511 | no ceiling found |

At 100,000 terms a sum takes about 160 ms to parse, 195 ms to check, 100 ms to emit and 530 ms to format. A text match of 100,000 cases takes about 1,050 ms to parse, 160 ms to check, 80 ms to emit and 4,560 ms to format.

Running a chain is bounded by the work one update is allowed, which is 200,000 steps. A chain of n terms is 2n - 1 of them, as it was when each operator was its own node. A text match is one step and a lookup, whatever its size. It used to test each case before the one it wanted: 250 cases shown in 600 rows passed the work limit and the update was refused.

Code that is truly nested is still followed on the JavaScript call stack by each pass. This is the most of each that compiles before the compiler reports `Expression nesting limit exceeded`. The figures move by about a tenth between runs, because the room a call takes depends on how the engine has compiled it at that moment.

| Nesting | Most that compiles |
| --- | --- |
| Calls in `s.trim().trim()` | 767 |
| Calls in `f(f(f(n)))` | 767 |
| Parentheses | 2,031 |
| Parentheses round a sum, `((n + 1) + 1)` | 767 |
| Arms in `if`, `else if` | 2,063 |
| Arms in an `if` value | 959 |
| Arms in a `match` on text, in a view | 2,063 |
| Containers inside containers | 2,063 |

Side by side in one process, the change left these where they were or a little deeper, with one exception. A sum that is nested by parentheses went from 895 to 767, because the check of one operator is now its own function and a parenthesised operator pays for it at each level. The same sum written without the parentheses has no ceiling.

## Not measured

Compile time in a browser, where the playground and the Vite plugin run the same compiler.
