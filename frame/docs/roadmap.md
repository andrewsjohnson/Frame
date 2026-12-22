# Frame 1.0 release record

**1.0.0 · December 22, 2026**

Frame 1.0.0 is stable. The language, compiler implementation, runtime and host APIs match RC4. This release updates the CLI version, packaging, playground and documentation. The [compatibility guide](compatibility.md) defines the 1.x contract. The remaining [device checks](device.md) are post-release validation.

## RC4 verification

RC4 adds [direct named slots](arguments.md), including completion, forwarding, typo repairs and checks across imports. The [compiler tests](../tests/slotsRC4.test.mjs) and [editor tests](../tests/editorRC4.test.mjs) cover both spellings. The explicit form remains supported. See [upgrading from RC3](compatibility.md#upgrading-from-rc3) for the lowercase component ambiguity.

The Tidepress input check exercises Chromium’s composition pipeline, narrow keyboard navigation, storage failure and recovery. It inspects the browser accessibility tree for a live alert and the retained input. Relay includes separate keyboard and reflow tests for 640 × 400 and 320 × 200 CSS pixels. The [device checks](device.md) cover native input, spoken announcements and Safari. These checks remain open after release.

The SDK passed 70 test files, with 631 Node tests and 27 Frame cases covering 131 assertions. The handbook and playground score counter passed in Chromium, Firefox and Linux WebKit. The Chromium editor check replaced a slot name using completion and retained the live score. Relay passed keyboard and reflow checks at both viewport sizes in all three engines.

When a worker cannot start, Tidepress now yields between drawing batches. With workers deliberately disabled, a 40 ms timer on Linux WebKit recorded a longest interval of roughly 12.7 seconds before the change and 3.8 seconds afterward. These are individual runs under variable load. A separate trace found about four seconds in the native canvas encoder. Firefox also exported and retained its saved draft after a simulated refusal. The worker remains the preferred path. Confirm fallback behavior on the target hardware before sign-off.

## RC3 baseline

RC3 adds explicit parameter labels, same-name shorthand and a unified default child slot. The handbook and playground both include a working score counter.

### RC3 checks

The [new regression suite](../tests/argumentsRC3.test.mjs) covers labels, shorthand, generic callbacks, imported components, server boundaries, formatting, test selectors and editor hints. The full Node suite passed 619 tests. Run `node bin/frame.mjs docs arguments` to print the example.

The score counter worked in both the offline handbook and playground in Chromium, Firefox and WebKit on Linux. Selecting **+ Add one** and then **Again** changed the same displayed score from 0 to 1 to 2. The compatibility runner compiled, emitted and mounted ten examples from 0.7. The seed compiler reproduced the same 7,503 bytes in three successive stages.

## RC2 baseline

RC2 adds a second application built outside the SDK, corrects React and TypeScript edge cases, fixes retention during hot replacement and ships an interactive developer handbook. 

### RC2 evidence

The SDK passed 67 test files on Node 24.24.0, including 610 Node tests and 27 Frame cases with 131 assertions. Relay separately passed five storage tests and two Frame cases with ten assertions. The handbook adds two cases with eight assertions. Browser checks used Chromium 143, Firefox 144.0.2 and WebKit 26.0 on Linux. The production host used Next.js 16.5.3 with React 19.3.1.

| Area | Implemented and checked |
| --- | --- |
| External project | Relay uses the CLI, generated React module and generated declarations. The app passed in file and HTTP modes across all three engines. Two tabs recovered from a stale create without losing either draft. A simulated quota rejection preserved input for retry. |
| Reference application | [Tidepress](../examples/tidepress/) runs the same multi-file Frame editor in a standalone React build and a Next.js App Router host. It includes real React controls, search, draft editing, undo, typed recovery, persistence and PNG export. |
| Server boundary | Initial HTML contains all six titles. The hydrated page made zero duplicate collection reads. The private source name was absent from browser chunks. The application checks the origin and validates each write through the generated action binding. |
| Failure behavior | A title refusal restores the saved record and keeps the draft. A newer draft survives an older save. Two failed searches lead to manual retry. Stale refreshes keep the previous data. An unsuccessful write never retries automatically. |
| Tools | Formatting preserves comments and program structure, supports Frame tests and is available through the CLI, language server and playground. Mapped React, React client and RSC modules identify a failing imported expression. |
| Browser behavior | All three engines tested keyboard input, synthetic composition events, Escape and focus restoration, undo and redo, persistence, search, retries, PNG dimensions, reduced motion and viewport widths down to 320 pixels. Automated axe checks covered the initial, rejected-save and narrow views. |
| Replay and cleanup | The interpreter restored 16 checkpoints in each client graph with zero additional reads or writes. A 90-mount test retired 60 pending or delayed reads and left no cache entries or timers. |
| Upgrade path | All ten 0.7 application examples compiled unchanged, emitted React and HTML and mounted. Counter and Styles actions and a legacy Rename host passed. The [upgrade guide](compatibility.md) describes the supported scope and a deliberately incompatible provider change. |

## RC4 performance checks

The [release verification script](../tools/verify-rc.mjs) builds both targets, switches a visible label back and forth, verifies identical output after reverting and reports median and 95th-percentile rebuild times. A Studio edit reparses just Studio. Timings vary with hardware, so the script checks the operation and output. It imposes no fixed latency target.

| Measured artifact | Gzip bytes at level 9 | Candidate ceiling |
| --- | ---: | ---: |
| Studio React module | 45,235 | 50 KiB |
| RSC browser module | 45,012 | 50 KiB |
| RSC server module | 43,253 | 50 KiB |
| All JavaScript chunks under the production Next static directory | 314,169 | 360 KiB |

The first three modules use host React. The last row includes framework code and chunks for other routes. These are separate build measurements. Do not add them. The ceilings are initial regression checks for this project with pinned dependencies. The browser harness reports actual initial script transfer, first contentful paint and completion of the first print draw separately.

## RC2 editing and export measurements

- An RC1 hot replacement retained the preceding preview through a closure. In an initial 120-mount Tasks run all 119 retired previews remained reachable. The same probe on RC2 retained zero. Across 600 subsequent replacements each of Tasks and Studio, sampling every 100 edits after forced garbage collection found no retired previews or roots. Drafts remained intact. These observations cover the tested use cases.
- In the packaged Chromium workshop the draft survived 100 successive code changes and recovery from invalid syntax. The sampled JavaScript heap rose from 6.04 MB after the warmup edit to 7.64 MB after 100 edits. Event listeners stayed at 350. Chromium reported 493 extra DOM nodes per full-buffer edit, also observed in a standalone textarea without React or Frame. The profile script includes a control for this behavior. Neither result establishes a universal memory bound.
- All six Tidepress runs used one worker per export and zero foreground encodes. PNG output was 4000 × 2160. The observed WebKit downloads took 10.7 to 16.3 seconds under load. Worker rendering frees the main thread during that interval. No overall speedup is claimed. On browsers without worker support, the foreground fallback can still pause editing.
- For the Red canyon print, WebKit and Firefox each produced the same PNG bytes as RC1 in the comparison. Chromium worker output had slight antialiasing changes along edges. Compare decoded pixels across rendering paths, since encoders can compress the same image differently.

## Repeat the checks

From the extracted SDK run the following commands.

```sh
node bin/frame.mjs --version
npm test
npm run test:changed
node tools/release-check.mjs
node tools/verify-rc.mjs
node tools/rebuild-seed.mjs --check
node --expose-gc tools/profile-edits.mjs
cd examples/tidepress
npm ci
npm run offline
npm run build
npm run test:contracts
npm run test:hosts
npm run test:input
npm run test:export
npm run profile
```

Install Chrome locally or set `TIDEPRESS_CHROME` to a Chromium executable. The host checks start and stop a local server. The optional 0.7 source comparison uses `node tools/release-check.mjs /path/to/old/frame` from the SDK root.

Run the Relay checks from the sibling Relay directory with `npm ci`, `npm test` and `npm run test:browser` followed by `npm run test:reflow`. The [host guide](../examples/tidepress/README.md) documents alternate browser engines. To rebuild the handbook, run `npm ci`, `npm run build` and `npm test` inside the SDK docs directory. Its source links use the full archive, including Relay. The handbook test accepts a Chromium executable in `FRAME_CHROME`.

## Follow-up after 1.0.0

- [ ] Manually review with a screen reader, keyboard and high zoom. Check announcements, reading order and recovery focus on a real device.
- [ ] Check Safari on Apple hardware with local-file storage, downloads, hydration and a real input method. Confirm worker and fallback responsiveness.
- [x] Profile repeated replacements in Tasks, Tidepress and the live editor.
- [x] Review the [compatibility contract](compatibility.md) against a separate React consumer and Relay.
- [ ] Triage device findings for compatible patch releases and rerun the relevant checks.

Automatic server placement, a public package registry, a native graphical renderer and full compiler self-hosting remain separate future decisions.
