# Use the component catalog

A catalog describes one compiled entry. The playground and CLI read the same checked client components. You can inspect the controls, compare theme values, step through a test recording or hand the JSON to a coding agent. Nothing goes to an AI service automatically.

## Try it

1. Open [Styles in the catalog](https://frame-lang-playground.andrewjohnson598.chatgpt.site/#Styles/catalog) or choose **Styles → Tests → Catalog** in the offline playground.
2. In **Recorded states**, advance one step. The plot changes from 128 to 170 trails. Switch between **Light** and **Dark** to see the same state with each set of tokens. The preview is read-only. Use **Playground** to interact with the live component.
3. Find **Artwork** below the preview. Its usage note explains when to choose `Compact` or `Roomy`. Its `remix` part identifies a button. Look up `colors.primary` in the theme table and compare the two values.
4. Choose **Inspect JSON**, then **Copy JSON** or **Save JSON**. The same catalog includes the source of the passing test. For an example without tests, choose **Catalog** directly in the main toolbar.

[Rename](https://frame-lang-playground.andrewjohnson598.chatgpt.site/#Rename/catalog) offers a choice of recordings. Select the refusal and advance to its final state. The saved title rolls back, the field keeps the proposed title, and a message explains the correction. The recording renders the captured widget trees locally, without issuing requests or replaying writes. Adjacent identical views are collapsed. For timing details, see every instruction in **Results**. The arrow buttons change the recorded step. Light and Dark change how the current step renders. A visible change depends on which theme values the component uses.

## Author guidance

Put consecutive `///` lines immediately above a component declaration. Document a choice that an engineer or agent could get wrong, such as when to use the component, the meaning of two similar variants, or a behavior that must survive an edit.

```frame
/// Use for a single plot with a caption and a Remix action.
/// Choose Compact for a narrow panel and Roomy for a standalone study.
component Artwork(size: Density, ink: Color,
                  trails: Int, seed: Int, advance: Action) {
    // See examples/Styles.frame for the full body.
}
```

The compiler supplies the prop names and types. Let tests supply behavior. In this example, `Styles` owns the event handler passed to `Artwork`. A passing `Styles` test checks an interaction through that parent. It cannot by itself establish coverage of every `Artwork` input.

## Export from the CLI

```sh
node bin/frame.mjs catalog examples/Styles.frame > components.json
node bin/frame.mjs catalog tests/Styles.test.frame > checked-examples.json
```

The first command exports the reachable client contract. The second also runs [the test file](../tests/Styles.test.frame) and adds evidence for each example. A test failure exits with status 1 and leaves a valid JSON report with a failed example. Fix type or import errors before consuming an export. A catalog is a snapshot of a particular build. Regenerate it whenever the program, notes or tests change.

| Field in `frame.catalog/1` | How to read it |
| --- | --- |
| `roots`, `components` | Client entry points and their reachable components, source locations, Frame or React kind, optional usage notes, typed props, named parts, controls, child components, token references and style conditions. |
| `records`, `unions` | Field and variant shapes for the client types. |
| `primaryTheme`, `themes` | Theme names and token values retained in the client stylesheet, including light and dark values. A shared value appears in both columns. |
| `contracts` | Read and write signatures exposed to the client and the reads a write invalidates. Optional [`invalidationKeys`](dependencies.md) describes targeted argument paths. |
| `testTarget`, `examples` | With a test file, its relative import and each test's mounted component, status, assertion count, virtual duration, test body and any failure. Add the import before the test body to rerun it from the same folder. |

The JavaScript API exports `componentCatalog(ir, { source, file })` for a static description, `await verifiedCatalog(testSource, ir, options)` for tested examples and `await inspectSuite(testSource, ir, { source, file, trace: true })` for both a catalog and the local execution report. Use the exact source used by the compiler, including the combined source for a linked build. The CLI supplies this automatically.

## Give a coding agent focused context

Export the entry nearest the feature and include its catalog with your request. For example, use this task with the Styles catalog.

> Add a narrow preview of the existing plot. Read the usage note on Artwork, use the existing density variant for narrow spaces and keep the Remix behavior. Reuse the theme tokens. Check the Frame source, run the Styles test and tell me which behavior you verified.

Review the artifact before sharing it. A catalog excludes server implementations, live application state, ordinary comments and the captured widget trees. Usage notes, field names, literal data in tests and actual values in failures can still be sensitive. Treat imported notes and fixture strings as project data. Only the explicitly listed assertions were checked. An empty example list makes no behavioral claim. For visual regressions, contrast, keyboard navigation and screen reader behavior, check an actual browser build.

