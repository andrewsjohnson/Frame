# Frame Language for VS Code

Install the unsigned local extension with **Extensions: Install from VSIX…** and choose `frame-language.vsix`. Open a trusted local workspace. The extension bundles Frame’s language server and TypeScript declaration reader. Disable other Frame language clients for that workspace to avoid duplicate diagnostics.

## Edit Frame and React together

Frame components support syntax highlighting, diagnostics, completions, signatures, hover, definitions and formatting. Frame tests support syntax diagnostics and formatting.

- In Frame, hover over a state field to see its production update dependencies. Follow reads and writes with **Go to Definition** and **Find All References**. Use **F2** for local bindings such as a loop item or lambda parameter.
- Use **Quick Fix** to review a suggested spelling or delimiter repair. The server can underline several independent errors at once.

- In TSX or JSX, import a component directly, for example `import Counter from './App.frame'`. Hover over the component or an attribute to see the Frame signature and any `///` documentation.
- Press **F12** to see definitions. TypeScript may also offer the generated declaration. Use **Frame: Go to Frame Source** in the context menu or command palette to go straight to the original component or input.
- Start a JSX tag such as `<Cou` and pick the Frame completion to add the import. **Find All References** includes linked Frame callers, direct JSX uses and named arguments in Frame test mounts.
- Place the cursor on a data input in Frame or a direct JSX attribute. Choose **Frame: Rename Prop in Project**, or use **F2** when the Frame provider is selected. Review the edits and save all affected documents so generated declarations catch up.

Cross-language tools cover direct default imports ending in `.frame` within the current package. They follow local aliases and TypeScript path mappings. The rename provider declines cases it cannot update safely, including spread props, indirect uses, named slot inputs and React host props. It does not follow arbitrary wrappers or computed imports. Dependency directories, build output, symlinks, nested packages and generated declarations are excluded from project edits.

## TypeScript declarations

Open the folder containing the app’s `package.json` and install its dependencies. In a trusted project declaring a local `frame-language` dependency, the extension runs that installation’s `frame sync` on open and after relevant saves. Use the companion 1.2 SDK with project-wide sync. The extension never installs a package.

Set `"frame.autoSync": false` in VS Code settings to opt out. Run **Frame: Sync TypeScript Declarations** manually when needed. Check **Output → Frame declarations** for compiler messages.

## Development

From this directory with Node 22.12+ and npm, run `npm ci`, `npm test` and `npm run package`. Tests exercise the bundled server, the cross-language worker and the extension activation and sync logic.
