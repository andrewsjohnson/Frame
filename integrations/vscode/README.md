# Installed VS Code extension test

The integration test launches code-server on loopback with a temporary password and profile. It copies a trusted, installed Vite starter into a temporary directory, leaves out generated declarations and disables the workspace trust prompt for this copy. Use an unmodified starter with dependencies installed by npm.

From the repository root with Node 22.12+ and npm, prepare the extension, browser driver and test app. Pick a fresh directory for the starter.

```sh
(cd editors/vscode && npm ci && npm test && npm run package)
(cd integrations/vite && npm ci)
node frame/bin/frame.mjs init ../frame-editor-test --vite
(cd ../frame-editor-test && npm install)
CODE_SERVER_BIN=/path/to/code-server CHROME=/path/to/chromium node integrations/vscode/verify.mjs ../frame-editor-test
```

This test ran on Linux with code-server 4.151.0 and VS Code 1.151.0. Set `FRAME_VSIX` to an absolute path to test a different local build. The runner uses the extension host to check declaration generation on open, TSX definitions, direct navigation, hover documentation, references and a completion with an import edit. It then renames a prop in the component, its TSX caller and a Frame test, saves the files and checks the updated declaration. A second component exercises state impact hover and renames a local action value in the same editor session.
