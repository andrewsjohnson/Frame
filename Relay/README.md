# Relay

Relay is a keyboard-driven, local issue tracker for a sample Frame team. Open **Relay.html** in a browser. All code, icons and font data travel with the file. The 18 starting issues, projects and people are fictional. Changes affect only the current browser profile.

## Try a complete workflow

1. Press **/** and type `FR-118`. Press **Escape**, then **J** and **Enter** to open the first issue. The address ends in `#FR-118`. Open this address again to return to the same issue.
2. Set the title to **X** and save. The request fails validation. The list rolls back and the draft stays editable. Correct the title, change the assignee and press **Ctrl+Enter** or **⌘+Enter**. Reload to check persistence.
3. Click **New issue** or press **C**. Pick a project, status and priority. Add a description and save. The issue appears under **All issues**.
4. Focus a row with **J** or **K**, press **X**, then select another row. Use the bulk toolbar to set the status, priority or assignee for the entire selection. Press **?** for shortcuts.
5. For a conflict, serve the file over HTTP and open `#new` in two tabs at the same origin. Enter different drafts and save one. In the other tab, review the update and keep the draft. Relay allocates a new ID before the next save. When updating an existing issue, keeping a draft retains the entire draft, so check the changed fields before saving again.

## Build outside the SDK

Use Node 20 or newer and run these commands from this directory. The default SDK path is the sibling folder `../frame`. To test another extraction set `FRAME_SDK` to its `frame` directory. The build uses only the documented CLI, generated React module and TypeScript declarations. No direct imports from the compiler or runtime source are needed.

```sh
npm ci
npm test
npm run test:browser
npm run test:reflow
```

`npm test` runs the strict effects audit, checks formatting, generates the React module and matching declarations, runs the Frame cases, type-checks the host in strict mode, bundles the offline app and runs the storage tests. `npm run build` does the same without the storage tests. The supplied page is ready to use without a development environment.

The browser tests use installed Chrome by default. Set `RELAY_CHROME` to a Chromium executable or install the matching Playwright engines locally and set `RELAY_ENGINE` to `firefox` or `webkit`. The tests open a clean, disposable profile and serve only the application page on loopback. To try the app across tabs manually, serve a folder containing only Relay.html on localhost. File URL storage and cross-tab visibility vary by browser.

```sh
node browser.mjs
node verify-tabs.mjs
```

The first test covers the offline page and a temporary HTTP host, including pointer and keyboard interaction, a refused title, persistence, bulk changes, narrow layouts and automated accessibility scans. The second tests competing creates, deep links and recovery from a simulated storage quota refusal.

Run `npm run test:reflow` to check keyboard focus and horizontal overflow at 640 × 400 and 320 × 200 CSS pixels. These dimensions simulate the available space at 200% and 400% zoom on a 1280 × 800 desktop. The smaller viewport includes an automated accessibility scan of the open editor. Chromium also exercises forward and reverse Tab navigation. Device zoom, text scaling and screen-reader behavior still need manual review.

## Ownership and design notes

| File | Responsibility |
| --- | --- |
| Model.frame | Issue and board records, filter criteria, typed refusal cases, sorting and immutable list updates. |
| Relay.frame | Current board, editor draft, original issue, derived rows and ID, title binding and optimistic server actions. |
| stage.mjs and stage.d.mts | A small JavaScript predicate with a TypeScript signature. The compiler checks the implementation as pure and embeds it. |
| data.ts | The local action provider validates a complete batch, compares revisions and saves one board. Storage and Web Locks are host effects. |
| main.tsx and icons.tsx | Typed React controls for the list, selection, shortcuts, URL navigation, conflict resolution, forms and status announcements. |
| tests/ | Frame tests with stubbed host controls and Node tests of the TypeScript storage adapter. |

A generated declaration lets TypeScript check both the action reply and the React callback shapes. The strict effects audit covers the imported predicate. It cannot verify React controls or prove that the storage adapter implements the declared behavior. Browser and storage tests cover those boundaries separately.

**What felt awkward.** Frame accepts one payload per event. The revision, original issue and draft therefore travel together in a `Revision` record during conflict recovery. The editor uses a Frame text field and button so the Frame harness can test a save without the browser. Host-rendered rows and select menus require another test layer. Sorting and search stay in Frame, while the host handles links, focus and history. Small verified helpers support conditional expressions but exclude ordinary JavaScript boolean short-circuit operators, so the stage predicate uses explicit branches.

**Limits.** This reference app stores a single board with up to 1,000 issues. It has fixed people and projects, no account system and no remote synchronization. The server action declaration is backed by local browser storage. Browsers with Web Locks serialize participating writers at one origin. Without locks, comparing revisions detects stale snapshots but cannot rule out simultaneous writes. Closing a tab discards unsaved drafts. Clearing browser data can erase the board. Automated tests cannot replace device or screen-reader review.
