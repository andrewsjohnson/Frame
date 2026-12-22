# Relay development

Read README.md first. Relay is an independent consumer of the Frame CLI. Use FRAME_SDK to point to an extracted SDK or use the default sibling directory ../frame. Keep the project portable across SDK extractions.

- Trace the issue model in Model.frame and state, actions and views in Relay.frame. The browser host is main.tsx. The local action adapter is in data.ts.
- Run npm ci and npm test from this directory. Use npm run test:browser for navigation, interactions, persistence and multi-tab behavior.
- Change Frame source or the typed host, then rebuild. Do not hand-edit generated/ or Relay.html.
- Keep data fixtures fictional. Avoid loading scripts, styles, fonts or issue data from the network at runtime.
