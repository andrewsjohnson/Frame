# Tidepress

A small landscape print studio built with Frame and React. Six editable prints share one catalog. Each print has a title, palette, line density, wave height and deterministic seed. Export creates a 4,000 × 2,160 pixel PNG of the artwork without the surrounding mat and caption.

## Try the application

Open [the portable React build](../../demo/Tidepress.html) in a browser. It works entirely offline. Select a print, change the palette, adjust a slider and press **Remix**. **Undo** restores the preceding palette, remix or reset checkpoint. **Redo** swaps back. **Reset** restores the last save. Export reads the current draft, including unsaved changes. While the PNG is rendering, the export button reports progress and ignores repeated clicks. Later edits do not change the file in flight. The worker uses an offscreen canvas when supported. If the browser lacks that API or blocks blob workers, rendering yields between batches so the browser can handle input. Final PNG encoding can still pause input for several seconds in WebKit. An unsuccessful export offers a retry.

Try a one-letter title and press Enter. The proposed save rolls back and the field keeps your text for correction. Enter a longer name, save again and find it in the collection. Search accepts a title or palette. Changing prints with unsaved changes prompts before discard.

## One editor, two hosts

| File | Responsibility |
| --- | --- |
| [Catalog.frame](Catalog.frame) | The shared study record, read and write contracts, typed failures and invalidation. |
| [Studio.frame](Studio.frame) | Draft and saved state, controls, typed callbacks, search, retry, undo, optimistic save and error messages. |
| [Page.frame](Page.frame) | Loads the first study through a server-only source and renders the client root. |
| [controls.mjs](controls.mjs) and [print.mjs](print.mjs) | React canvas, palette buttons, shelf, export and deterministic print geometry. |
| [local.mjs](local.mjs) | Browser storage adapter for the standalone build. |
| [app/Studio.jsx](app/Studio.jsx) and [app/api/prints/route.js](app/api/prints/route.js) | Next.js transport and checked server action. |
| [contracts.ts](contracts.ts) | Positive and negative checks against the generated TypeScript declarations. |

The offline build compiles Studio as a React entry. It embeds the host, fonts and runtime. Browser policies can block local storage for file URLs. A blocked write leaves an editable draft and reports an error. Use a local HTTP server for consistent origin storage. Export works independently of saving.

The Next.js route returns the initial shelf in the server response. Hydration reuses that snapshot. Later searches run through a browser adapter. Search has one automatic retry after 350 ms. A failed refresh preserves old data and offers a manual retry. Saving executes once and invalidates cached search results only on success.

## Build and run

Use Node 22 or 24 for the reference project. The SDK itself needs Node 20 or newer. From this directory run the following commands.

```sh
npm ci
npm run dev
```

Open the local URL printed by Next. Saving a Frame module rebuilds the RSC entry with inline source maps. Invalid edits keep the prior build and show the diagnostic in the terminal. Restart after changing the host configuration. Generated files in `app/frame/` can be replaced at any time.

For a production build, stop the development server first.

```sh
npm run build
npm run test:contracts
npm start
```

Deploy the Next application using its normal Node process with the pinned dependencies. Build inside the extracted SDK so the compiler and sibling Frame files are present. Set `TIDEPRESS_ORIGIN` to the exact external origin, including the scheme and optional port, without a trailing slash, when using a proxy. Direct connections use the request host. Set `FRAME_READ_ONLY=1` to refuse saves. The demo stores only the six studies in the current browser session using a cookie. It has no user accounts or multi-user data service. Simultaneous writes across tabs can replace one another. For a hosted shared collection, use a persistent store with an authenticated access policy and revision checks.

## Verification

From this directory, the following commands rebuild the offline file and run both browser workflows using a fresh local production server. Build first. A local installation of Chrome is the default. To select a Chromium executable, set `TIDEPRESS_CHROME` to its absolute path.

```sh
npm run offline
npm run build
npm run test:contracts
npm run test:hosts
npm run test:input
npm run test:export
npm run profile
```

The checks cover keyboard access, dialog focus, an invalid and valid save, persistence across reload, palette undo, filtered search, viewport widths down to 320 pixels, reduced motion, accessibility scans and PNG dimensions. The Next run also checks rejected origins, initial data reuse, two failed reads followed by manual retry and typing ahead of a slow save. The optional `npm run test:browser` checks just the offline build.

From the SDK root, run `node bin/frame.mjs test tests/Tidepress.test.frame` for deterministic Frame behavior and `node tools/verify-rc.mjs` for replay, cleanup and rebuild measurements. The small test host deliberately omits React controls with `stub react`. The browser suite exercises the actual controls.

## Other engines and long sessions

With Playwright's browser binaries and their system dependencies installed, run the same suite on Firefox and WebKit. The pinned dependency provides the browser installer.

```sh
node node_modules/playwright-core/cli.js install firefox webkit
TIDEPRESS_BROWSER=firefox npm run test:hosts
TIDEPRESS_BROWSER=webkit npm run test:hosts
```

The browser suite measures elapsed download time, counts workers and foreground encodes, checks PNG signature and dimensions and tests synthetic composition keys. The Chromium export test holds the first job open, attempts a duplicate, edits the draft, denies worker creation and exercises an encoder failure followed by retry. The profile command uses Chromium's debugging protocol to sample heap and DOM counters after garbage collection. It drives 100 successive code changes in the actual packaged workshop, then breaks and restores the source and runs its tests. Use `node profile-playground.mjs 10` for a shorter run.

The Chromium-only `test:input` check runs the offline app in a 320 × 200 CSS viewport with a 4× device scale factor. It traverses controls by keyboard, cancels a draft composition, starts a fresh one and confirms a Japanese title through the Chromium input protocol. It checks that neither composition saves the draft. It refuses one storage write, verifies the alert in the accessibility tree, then retries and checks the saved Japanese title after reload. Run it after `npm run offline`.

Desktop automation cannot check a hardware keyboard, a platform IME candidate window or assistive announcements. WebKit on Linux does not establish performance or behavior on an iPhone.
