# Working in this Frame project

Start at App.frame. Run these commands from the project root with the Frame CLI on PATH.

- Read `frame docs --primer` for the installed syntax. Use Frame for examples.
- Run `frame context` for imports and component relationships. Use `frame inspect Counter` for the production update plan, or substitute the current component name.
- Review `frame effects App.frame` before using JavaScript. Keep unknown calls in actions. A type declaration alone cannot establish purity.
- Check `frame catalog App.frame` before building a new control. Follow the project's existing styles and server/client boundaries.
- Run `frame impact Counter` to trace parent components and find candidate test suites. Save `frame context --json` to a local file before editing, then compare with `frame context --since baseline.json`.
- Keep selection guidance in /// comments directly above components.
- Update related tests under tests/. Run `frame check App.frame` and `frame test` before finishing.

## Project conventions

Add local decisions here. Keep generated symbol lists in the CLI.
