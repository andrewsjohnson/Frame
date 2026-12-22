# Frame compiler development

Use Frame syntax in language examples. Check syntax with node bin/frame.mjs docs --primer and compile examples before documenting them. Keep proposals separate from implemented behavior.

- Start with README.md. Use node bin/frame.mjs context examples/library/Search.frame to trace an imported component.
- src/parser.mjs and src/check.mjs parse and type-check. src/project.mjs links imports. src/graph.mjs resolves dependencies across server and client code.
- Keep filesystem access in Node tooling. The playground also uses the compiler.
- Update tests alongside behavior. Declare indirect test inputs in tests/inputs.json so changed-only runs remain reliable.
- Run npm test before shipping. For a quick iteration use node --test tests/guidance14.test.mjs or npm run test:changed.
- docs/starter-agents.md is the generated app template. Leave existing user guidance intact.

For release checks, use examples/tidepress/Studio.frame and Page.frame to exercise the same client in both hosts. Run node tools/verify-rc.mjs after runtime changes. Run node examples/tidepress/build-offline.mjs after changes to its Frame source, host or bundled runtime. See examples/tidepress/README.md for browser checks. Keep generated app/frame and .next output out of the archive.
