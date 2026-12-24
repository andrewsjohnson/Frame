# Frame device checks

The [offline checklist](../Frame-Device-Check.html) in the verification archive runs the developer handbook, Relay and Tidepress locally. Use **Open** on a check, **Steps** if you need a reminder, then **Checklist** to record what happened. Leave an untested step pending. **Save results** exports a private JSON report with no titles or keystrokes. It does not send the report anywhere.

Use Safari with a fresh profile and fictional titles. A preview that shows a static page cannot perform these checks. On a Mac you can also serve a folder containing just this HTML file with `python3 -m http.server 8080 --bind 127.0.0.1` and open [the local page](http://127.0.0.1:8080/Frame-Device-Check.html). Retest any file-related failure with the original top-level demo. Browser storage, focus and download behavior can differ in an embedded page. For the production Next.js check, use the [hosted instructions](../frame/docs/device.md#hosted-safari-check).

## What the checklist observes

- The Japanese input task counts composition starts and ends in Title, plus calls to the demo’s storage writer. It never collects the input text. The counts reflect browser events. A browser or automation protocol can mark some events untrusted. The report records how many. These counts cannot certify which input source was used or what VoiceOver announced.
- Press Enter to accept a Japanese candidate. Start a second composition and cancel it. Both should leave the number of save attempts at zero. A detected write disables the Pass option for that attempt. Reopening the demo starts a new attempt. The recovery check separately tests a deliberate save.
- Each launch uses a unique storage key. **Reload demo** keeps the key so you can check persistence. Returning to the checklist removes that run’s key if storage is available. Closing the browser mid-test can leave that isolated data behind. The result selections are held in page memory until you export them.

## Relay search on narrow screens

In 1.3 stable, Relay lets supported browsers skip measuring the contents of distant rows even when titles wrap. The normal 18-issue board on a narrow screen retains its original layout. The compiler and runtime match RC3.

The table gives median milliseconds from a synthetic input event through forced layout. A search for FR-11 reduces 1,000 issues to 11. Clearing it reveals 989 more. Each build ran one warmup and seven measured cycles per configuration in headless Chromium 143 on Linux.

| Viewport and CPU | Filter RC3 | Filter stable | Clear RC3 | Clear stable |
| --- | ---: | ---: | ---: | ---: |
| 1280 × 800 | 18.5 | 19.1 | 16.5 | 15.7 |
| 390 × 844 | 39.8 | 25.8 | 230.2 | 20.6 |
| 390 × 844 at 4× CPU slowdown | 185.1 | 102.3 | 1145.9 | 114.2 |

For the throttled clear, the median through two animation callbacks went from 1372.2 to 189.6 ms. This proxy does not measure actual presentation. The two runs were sequential on a shared host, so small differences can be noise. CPU throttling cannot reproduce phone graphics, memory limits or thermal behavior.

All cycles preserved the 1,000 original row nodes and produced the expected visible counts without horizontal overflow. A separate test used keyboard jumps to the first and last issue at 320, 390 and 768 pixels and checked that focused titles fit. The retained board costs memory even while filtered. Median post-GC JS heap while filtered was about 9.36 MiB in both builds. This includes the whole app and excludes browser-native layout and graphics memory.

[RC3 records](relay-profile-rc3.json) and [stable records](relay-profile.json) identify the actual input by SHA-256. Both runs used the 1.3.0 tooling. The first input is byte-identical to the archived RC3 demo. With Relay dependencies installed and RELAY_CHROME set, reproduce from the distribution root.

```sh
node verification/relay-profile.mjs baseline/Relay-RC3.html before.json
node verification/relay-profile.mjs Relay-Demo.html after.json
(cd Relay && npm run demo && npm run test:demo)
```

## RC3 automated results

The stable rerun covered Chromium. Firefox and WebKit results below predate the narrow-screen change.

December 23, 2026 · Linux · Chromium 143.0.7499.0, Firefox 144.0.2 and Playwright WebKit 26.0

| Check | Result |
| --- | --- |
| Relay | All three engines passed search over 500 issues, sparse matches, keyboard selection, hidden controls, edits, 640 and 320 CSS pixel reflow, local file and HTTP interactions, automated accessibility scans and cross-tab conflicts. |
| WebKit rendering | For a newly inserted row with automatic content visibility, one run exposed the DOM text immediately but returned empty rendered text until the second animation callback. The updated test checks the expected DOM text first, then requires rendered text on the same first row. The complete file and HTTP test passed again in all three engines. |
| Tidepress | All three engines passed the offline and local production Next.js workflows, including initial server content with no extra collection request, synthetic composition keystrokes, keyboard dialog dismissal, error recovery, saves and a 4000 × 2160 PNG. |
| Chromium input and export | Verified cancellation followed by conversion, no automatic save, 18 keyboard stops, an assertive storage error, retry and persistence after reload. A separate worker test edits during export and checks the original image and subsequent draft. |
| Checklist | All three engines opened all six tasks, exercised storage isolation and reload, detected a deliberate write during the no-save task and exported a report without the test title. |

**Physical verification remains open.** An Apple device is needed to confirm Safari’s actual zoom, local file policies, downloads, VoiceOver speech and Japanese candidate interactions. The tests above run in browser automation. Automatic accessibility scans only cover detectable issues.

## Reproduce

From the archive root with Node 24 and locally installed browser dependencies, run the following. Use `CHROME`, `FRAME_CHROME`, `RELAY_CHROME` and `TIDEPRESS_CHROME` to select an installed Chromium executable.

```sh
(cd benchmarks/react && npm ci && npx playwright-core install chromium firefox webkit)
(cd frame/docs && npm ci && npm test)
(cd Relay && npm ci && npm test)
(cd frame/examples/tidepress && npm ci && npm run build && npm run test:input && npm run test:export)
node verification/build.mjs
for browser in chromium firefox webkit
do
  ENGINE="$browser" node verification/verify.mjs
  (cd Relay && export RELAY_ENGINE="$browser" && npm run test:search && npm run test:reflow && npm run test:browser)
  (cd frame/examples/tidepress && TIDEPRESS_BROWSER="$browser" npm run test:hosts)
done
```

The source template uses the demos already built in the archive. The build fails if the storage keys change unexpectedly. The verification script uses new browser profiles and synthetic data. It deliberately records a failing practice result to prove a no-save violation cannot be marked as a pass. It leaves the distributed checklist empty.
