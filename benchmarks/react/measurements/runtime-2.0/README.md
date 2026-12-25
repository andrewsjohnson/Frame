# The repeated runtime, shared wording and module size

[Raw timings](repeat.json) · [Script](../../runtime-repeat.mjs) · [Issue #44](https://github.com/andrewsjohnson/Frame/issues/44)

Recorded on 25 December 2026 from the development tree after 1.3.0, with React 19.3.1, Chromium 159.0.8154.112 and Node 22.24.0. Sizes do not depend on the machine. Timings come from a shared two-core machine with variable load, and one run is kept here. Read the timings as a direction, and repeat them on quiet hardware before relying on a figure.

## One copy of the runtime for each module

A module built alone with the CLI holds its own copy of the runtime. A module built with `--shared-runtime` imports it from the `frame-language` package, as the Vite plugin's modules do, so a bundler keeps one copy. To see what the copies cost, the same components are built both ways, and each page is loaded and mounted for the first time. React is already on the page and warm, so the time is Frame's code alone. Reproduce with `npm run runtime:repeat`.

Two sets of six are used. The small set takes the smaller renderer: Counter, Score, Gate, Quote, ChildCounter and ConditionalCounter. The full set needs the full runtime: the Tasks, Dice, Models, Styles, Gallery and Components examples.

Each of eight fresh pages takes six samples of each build, in alternating order. A sample evaluates the code as new text, so nothing compiled earlier is reused, then mounts every component once. The tables give the median of 48 samples. "Slow CPU" is Chromium's four times slowdown. Sizes are Frame's code without React.

### Small components

| Modules | Minified, alone | Shared | Gzip, alone | Shared | Load and first mount, alone · ms | Shared | Slow CPU, alone · ms | Shared |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 19,045 | 23,999 | 8,047 | 10,158 | 2.4 | 2.6 | 10.55 | 11.05 |
| 2 | 38,413 | 27,058 | 9,171 | 10,771 | 3.9 | 3.0 | 17.5 | 13.0 |
| 4 | 78,926 | 34,944 | 11,446 | 12,135 | 7.7 | 3.85 | 33.95 | 17.6 |
| 6 | 116,405 | 39,803 | 13,265 | 12,999 | 11.0 | 4.85 | 48.85 | 21.0 |

### Components that need the full runtime

| Modules | Minified, alone | Shared | Gzip, alone | Shared | Load and first mount, alone · ms | Shared | Slow CPU, alone · ms | Shared |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 84,049 | 97,451 | 30,479 | 36,291 | 7.35 | 7.8 | 33.0 | 35.1 |
| 2 | 150,981 | 100,110 | 56,982 | 36,794 | 11.3 | 8.05 | 51.45 | 36.9 |
| 4 | 310,774 | 131,371 | 113,768 | 42,112 | 45.4 | 33.05 | 155.2 | 107.05 |
| 6 | 456,033 | 148,098 | 168,956 | 44,754 | 109.8 | 75.8 | 350.9 | 238.1 |

- A module on its own is better built alone. Its copy of the runtime is trimmed to what it uses, so it is smaller (5 KB minified for a small one, 13 KB for a full one) and no slower.
- From the second module on, sharing wins. Each further small module costs about 1.2 ms more alone than shared, and about 5.5 ms on the slow CPU. Each further full module costs about 7 ms more, and about 23 ms on the slow CPU. That is paid once, when the page first shows its components.
- For small modules compression hides the repeat. For full ones it does not: six are 169 KB of gzip alone and 45 KB shared, because a copy is larger than the distance gzip looks back.
- The later full examples do more work when they mount, which is why the totals grow faster than the count. The difference between the two builds is the part that matters here.

An earlier run of the small set, with the shared build made through the Vite plugin's path, gave the same picture over four runs.

### What this supports

One module on a page should be built alone, and that stays the default. A page with two or more separately built modules, or an app with a module on every route, should share the runtime. `frame build --shared-runtime` does that for the `react`, `react-client` and `rsc` targets.

## One copy of each `Time` wording in a program

Every `Time` used to carry its own wording: about 1.4 KB for a relative time, and the month names for each styled one. A program now keeps each wording once, and each `Time` holds its place in that list. The program below has a relative time, a long date and a pattern, repeated.

| Uses of each | Program text before | After | Module gzip before | After, wording only |
| ---: | ---: | ---: | ---: | ---: |
| 1 | 4,039 | 2,300 | 53,281 | 53,352 |
| 5 | 16,175 | 7,480 | 54,047 | 54,029 |
| 20 | 62,140 | 27,360 | 56,484 | 56,295 |

"Program text" is the checked component data in the module, in characters. Each repeat used to add about 3,000 characters and now adds about 1,300, none of it wording. Compression already hid most of the repeat, so the saving in gzip is small. A single use costs 71 bytes more.

## Comment lines left out of generated modules

The runtime is written to be read, and about an eighth of its text is comment lines. They were copied into every generated module. They are now left out. Only a line that holds nothing but a comment is removed, and [a test](../../../../frame/tests/runtime-comments.test.mjs) compares the remaining code with the original, token by token, for every runtime file.

| Module | Bytes before | After | Gzip before | After | Limit |
| --- | ---: | ---: | ---: | ---: | ---: |
| Tidepress Studio, React | 178,124 | 158,315 | 50,395 | 41,497 | 51,200 |
| Tidepress page, browser | 178,816 | 158,853 | 50,609 | 41,650 | 51,200 |
| Tidepress page, server | 171,522 | 152,832 | 48,144 | 39,804 | 51,200 |
| A program with three `Time` controls | 174,912 | 150,787 | 53,281 | 42,540 | |

The three Tidepress modules are the ones `verify-rc` holds to 50 KiB of gzip. The tightest had 591 bytes to spare and now has about 9.5 KB. A bundler that minifies already dropped the comments, so a minified app is the same size as before. A module served as built is about 17% smaller.

| Demo page | Bytes before | After | Gzip before | After |
| --- | ---: | ---: | ---: | ---: |
| Handbook | 1,356,114 | 1,308,801 | 456,678 | 436,058 |
| Tidepress | 540,289 | 520,492 | 220,075 | 211,230 |
| Playground | 1,121,207 | 1,120,391 | 512,885 | 512,558 |
| Relay | 418,264 | 418,273 | 155,267 | 155,273 |
