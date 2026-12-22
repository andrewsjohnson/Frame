# Device follow-up for 1.0.0

Frame 1.0.0 is stable. These manual checks remain open for follow-up. Use a fresh Safari profile with fictional data. Record the OS, browser version, device, zoom, input source and assistive technology. Use a separate row for each environment. If a step fails, capture the smallest reproduction and the first unexpected result.

## Slots and keyboard navigation

1. In the handbook, open **Arguments & children**. With VoiceOver, navigate the **Score** heading, the score, **+ Add one** and **Again**. Expect that reading order, one accessible button per action and a visible focus indicator. Activate both controls. The score should advance to 2 pts.
2. Open the extracted `Relay/Relay.html`. Zoom until the narrow navigation appears. Open navigation and press Escape. Focus should return to the button that opened it. Tab through the editor and the bulk selection controls. Focus must stay visible without horizontal page scrolling. Repeat with increased text size.
3. In `frame/demo/Tidepress.html`, use Tab to reach **About this studio**. Open it with Enter. Verify the dialog title is announced and focus stays inside until dismissed. Escape should return to the trigger. Check at normal zoom and at the highest zoom available.

## Native input and recovery

1. In Tidepress, focus **Title**. With a Japanese input source, enter あおいうみ and convert it to 青い海. Confirm the candidate using Enter. The candidate should be accepted without saving the print. Repeat once with cancellation and check that composition ends without submitting.
2. Replace the title with X and submit once. Expect the minimum-length error to be announced, focus to stay in the field and X to remain editable. Correct it to 青い海 and deliberately save. Verify the title after reload. If local-file storage is denied, the draft should remain available with a clear error. Repeat over HTTP to distinguish storage restrictions from application bugs.
3. Select **Red canyon** and export a PNG. Change the title while it renders. Expect one 4000 × 2160 image from the original draft, the later edit still in the field and a completion announcement. Note any stalled interaction or download refusal.

## Hosted Safari check

From the extracted SDK run the following with Node 22 or 24.

```sh
cd frame/examples/tidepress
npm ci
npm run build
npm run start -- -H 127.0.0.1 -p 3140
```

Open the loopback address printed by Next.js. With Safari Web Inspector open, reload the page. Confirm all six prints appear, no hydration warning appears and the browser makes no initial collection request to /api/prints. Search and save a new title to verify that the page is interactive. Repeat the input and export checks. Stop the server with Control+C.

## Device results

| Check | Result | Environment and observations |
| --- | --- | --- |
| VoiceOver reading order, dialog and errors | Pending | |
| High zoom and keyboard focus | Pending | |
| Native candidate confirmation and cancellation | Pending | |
| File storage, recovery and download | Pending | |
| Hosted hydration and export | Pending | |

Record a pass only after observing the expected outcome. Recheck any fixes in the affected environment and rerun the [automated suite](roadmap.md) on the final package.
