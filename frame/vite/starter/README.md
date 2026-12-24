# My Frame app

Use Node 22.12+ or Node 20.19+ from the 20.x line with npm. Run `npm install`, then `npm run dev` and open the address Vite prints.

Press **Add 1** twice. In `App.frame`, change the title to `Title("You have {count}")`. Save and look for **You have 2**. Open **Frame** in the bottom corner to inspect state and step back. Restore the original title before running the tests, which check the exact text.

## Bring in another component

Add a `.frame` file beside `main.tsx`, import it from your TSX and run `npm run check`. Frame discovers literal imports and writes the matching TypeScript declarations automatically. You can run this check on a clean checkout before starting Vite.

| Command | Use |
| --- | --- |
| `npm run sync` | Refresh declarations and remove obsolete ones that Frame owns. |
| `npm run check` | Sync and check Frame entries and the TypeScript project. |
| `npm test` | Run Frame interaction tests. |
| `npm run build` | Check the project, then produce an optimized app in `dist/`. |
| `npm run preview` | Serve the production build without the development inspector. |
| `npx frame docs --primer` | See a complete language example. |

The optional VS Code extension can open the Frame source from TSX, show documentation, find references and rename supported inputs. Open this folder as a trusted workspace for automatic type generation.

The local SDK is in `vendor/`. Keep the tarball and lockfile with the project. Edit `App.frame` to change props. Leave generated `*.d.frame.ts` files out of version control.
