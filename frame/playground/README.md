# Frame playground source

The editor, debugger and preview run in the browser. The bundled application is ready to open in the demo folder, with no server or install step. Browser policies can restrict local persistence when using a file URL.

To modify the playground itself, install dependencies in this directory with `npm ci`. Run `npm run build` here to create a static application in `dist/`, then run `node pack.mjs` to regenerate the self-contained HTML. The editable program samples and compiler come directly from the parent project's examples and src folders.

Editor drafts and the selected example use browser-local storage. Debug history stays in memory through style edits and resets on a behavior change. The host provides isolated storage and a local six-preset catalog. In Search, enable Hold replies, enter ocean and wait for Held, then enter ember. Release the newer response followed by the older one. The earlier reply should be marked Ignored. Use Fail next with Refresh to see a retry. History restores recorded results and pauses unfinished reads. No compiler service or external APIs are needed.

## Tidepress print studio

For a separate file that opens directly in the reference application, use `node pack.mjs --studio` after building the playground.

Open **Guide → Open Tidepress** or append `#Tidepress` to the playground URL. Edit Studio, Catalog or Page to update the preview. A syntax error leaves the last working preview in place. Choose **Code** or **Preview** to expand a pane, then select it again to return to the split view.

**Run tests** runs three cases against Studio with React controls stubbed. Choose **Tests** to edit them. The preview uses the real React controls and simulates the server locally. Prints stay in memory until you leave the studio or reload. Source drafts use browser-local storage when available.

**Download project sources** saves the four Frame files in a ZIP with their SDK paths. Use the [Tidepress project](../examples/tidepress/) for the host code, styles and Next.js app.

## Format an active file

Use **Format** on the file bar or press **Shift + Alt + F** in the editor. On narrow screens, choose **Code** and use the alignment icon. In Library, formatting changes only the current file. The test editor has its own Format control. A syntax error keeps your draft intact. See the [formatter guide](../docs/format.md).

## Typed recovery in Arrivals

Open `#Arrivals` and press **Refresh**. The first simulated call fails with Offline and the second returns 10:47. Select **Train delayed** and refresh to show the fallback. Select **Line closed** and refresh to keep the last update with the closure message. Choose **Extended outage**, press Refresh, then Cancel to retire a pending retry.

Open `#Arrivals/tests` to run four cases with 18 assertions on a controlled clock. The preview uses a local provider. Its network responses are simulated.

## Component tests and catalog

Open `#Rename/tests`. Expect two passing cases, 17 assertions and 480 ms of virtual time. Replace the first expected Harbor lights title, run the tests, and use **Go to failure**. Restore the test draft. In the catalog, select the refusal and advance to the last state. The title should be Tidal glass, the input X and the message Use 2 to 40 characters.

Open `#Styles/catalog`. Advance the recording and switch to Dark. Expect Seed 5 and 170 trails. Inspect JSON for the `Artwork` usage note, the `Density` variants and a passing test. Switching the tab or comparing recorded states should never generate a live write.

Treat `../examples/` inside test source as a logical path in the SDK. Only rewrite module import declarations when adapting the source to another directory layout. Keep the two 0.12 samples beside the workbench. An exact match lets the editor use updated examples without replacing custom drafts.

## Server actions in 0.12

Open #Rename and press **Run race** under **Writes**. Harbor lights appears first and Moonlit bay replaces it. The catalog read must refresh after the second write succeeds. The first failure should appear as ignored and leave Moonlit bay on screen. In **View history**, choose the first optimistic step. The heading should read Harbor lights and the catalog should still say Tidal glass. Press **Latest** to return. The live write count must remain two.

Use **Hold writes** to approve or reject proposals in any order. Try a one-character title and a read-only rename separately. Both should roll back with a public error and keep the user's draft. Change the first argument of `catalog.rename(2, next)` to a string. The diagnostic should point to that argument while the last good preview remains usable.

The editable example uses the local `mutation-lab.mjs` adapter. It keeps a catalog in memory and delegates validation and policy to the SDK. The SDK also ships a separate Next.js project under `examples/actions` for testing actual server functions.

## Inspector

Open #Styles to try the inspector in `style-panel.jsx`. Pick selects a rendered control. The property name jumps to the expression. A shared field edits the theme declaration. Apply or repair pending source edits before using the inspector. CSS displays the generated sheet including rules outside the current branch. The local build wraps editor styles in a layer below the program’s CSS.

## Projects and reads

Select Library. Each of the three tabs has a separate source buffer. Use F12 on an imported component, then edit a caption while a reply is held. Download produces a ZIP containing the project. The example has a fixed set of files. Use the CLI for projects with other layouts. In Chains, look for one provider request and one shared read. Switch the summary off and on to exercise cache reuse.

## Studio

Select **Studio**, change the palette and swap the control in the React inspector. Expand TypeScript props to see the public inputs or save the declaration. The React tab uses `react-panel.jsx`. The editor accepts Frame source and the host supplies trusted control implementations.

Run `node pack-host.mjs` here to rebuild `../demo/ReactHost.html` from `../examples/react/Host.tsx`, the generated module and the vendored React runtime. Rebuild the module and its types first if the example changed. See the [composition guide](../docs/composition.md).

## Server

Select **Server** and open the Server inspector. Select a component, helper or source to find its declaration. **Save browser IR** exports the reachable client program. The live editor simulates both sides locally. Never place credentials in an example or a source buffer.

Run `node pack-server.mjs` here before `npm run build` to refresh the separate `../demo/Server.html` example. The script compiles the RSC pair, renders the page in React and bundles only the interactive client and public data into the HTML. The [Next.js project](../docs/server.md) separately exercises the framework and streaming integration.
