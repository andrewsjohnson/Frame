# Frame 1.0.0

Stable release · December 22, 2026

Open the [arguments and children chapter](frame/demo/Handbook.html#arguments) to try named slots and the two button forms. Edit the same example in the [playground](frame/demo/Playground.html#Content).

This archive contains the Frame compiler and two working React applications. Open any of the HTML files below in a desktop browser. Each includes its own code, fonts and sample data.

| Open | Try first |
| --- | --- |
| [Developer handbook](frame/demo/Handbook.html) | Compare a live control in Frame and React with TypeScript. Reject a save while editing the next draft. Use **/** to search 33 chapters. |
| [Relay](Relay/Relay.html) | Use **J** or **K** to focus an issue, **Enter** to edit, and **X** to select a row for a bulk change. Try a one-letter title, then correct it. Press **?** for all shortcuts. |
| [Tidepress](frame/demo/Tidepress.html) | Change the ink palette and start a 4000 × 2160 PNG export. Keep working while the worker draws the snapshot taken at click time. |
| [Frame playground](frame/demo/Tidepress-Playground.html) | Give the print a new title without saving it. Edit the remix formula in Studio, then introduce and fix a syntax error. Check that the draft survives. |

Relay and standalone Tidepress save to browser storage. The playground's sample prints live in memory. File URL storage can be restricted. To try the two-tab workflow, serve Relay locally with the following command from the extracted directory and open [the local app](http://127.0.0.1:8180/Relay.html) twice.

```sh
python3 -m http.server 8180 --bind 127.0.0.1 --directory Relay
```

Create a new issue in each tab before saving either one. Save the first, then use **Review changes** and **Keep my draft** in the second. The second draft gets the next available issue number. For an existing issue the same choice retains your draft for review and an explicit save. There is no automatic field merge.

## Upgrading to 1.0.0

RC4 projects require no source edits. Rebuild generated modules and declarations with 1.0.0. See the [1.x compatibility contract](frame/docs/compatibility.md) and [verification record](frame/docs/roadmap.md).

[Device follow-up](frame/docs/device.md) covers Safari on Apple hardware, VoiceOver, high zoom and native input. Tidepress can pause for several seconds during PNG encoding when a browser blocks workers.

## Use the SDK

The compiler lives in [frame](frame/README.md). Relay is a separate project with its own dependency lockfile. It uses the public CLI to build a React module and matching TypeScript declarations. Neither application needs a registry account or an API key. Use Node 22 or 24 for the full release checks.

```sh
node frame/bin/frame.mjs --version
cd Relay
npm ci
npm test
cd ../frame
npm test
npm run test:changed
node --expose-gc tools/profile-edits.mjs
```

- [How Relay is built](Relay/README.md) covers the boundary between Frame, React and browser storage.
- [The release checklist](frame/docs/roadmap.md) records the measured results, reproduction steps and remaining manual checks.
- [Compatibility and migration](frame/docs/compatibility.md) explains who owns a prop, what happens on an undefined input, and which TypeScript changes may need a source edit.
- [Tidepress host instructions](frame/examples/tidepress/README.md) cover Next.js, browser automation and heap profiling.

Keep the compiler, generated code, declarations, client runtime and server bindings together when upgrading.
