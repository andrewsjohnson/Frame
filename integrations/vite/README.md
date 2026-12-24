# Vite integration test

From this directory, run `npm ci` and then `CHROME=/path/to/chromium npm test` with Node 22.12+ and npm. You can omit `CHROME` when Playwright's matching Chromium is installed. Set `FRAME_TARBALL` to verify an existing SDK package.

The test creates a temporary project from the local SDK, installs its dependencies, checks valid and invalid props, and drives the development app and production build in Chromium. It exercises multiple mounts, hot updates through linked files, error recovery, history branches and the absence of the inspector from production.

## Measure a growing import graph

Use a fresh Vite starter with its dependencies installed. From this directory run the following command once per SDK build, passing the corresponding starter directory.

```sh
CHROME=/path/to/chromium npm run size -- /path/to/installed/starter
```

The fixture mounts ten counters in every production build. It changes how many different Frame files supply them and checks that the bundler actually loaded that many. At ten files, Chromium clicks every counter and verifies every value after each click. The reported numbers include the React host and all emitted JavaScript chunks. Gzip uses level 6 per chunk.

| Distinct files | Previous JS (bytes) | Shared runtime JS (bytes) | Previous gzip (bytes) | Shared runtime gzip (bytes) |
| ---: | ---: | ---: | ---: | ---: |
| 1 | 246,811 | 246,708 | 78,127 | 78,095 |
| 2 | 270,155 | 250,525 | 78,817 | 78,150 |
| 5 | 340,011 | 261,976 | 80,753 | 78,380 |
| 10 | 456,386 | 281,059 | 83,859 | 78,718 |

These results compare the earlier Vite developer preview with the shared runtime on Node 24.24.0, Vite 7.3.1 and React 19.3.1. They measure bundle size for a synthetic app. Rendering time and results for apps with different features require separate measurements.
