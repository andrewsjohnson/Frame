# Troubleshooting

## The terminal cannot find Frame

Frame 1.4.0-preview.1 ships as an archive. Run the local CLI with Node. From the extracted directory, use `node frame/bin/frame.mjs --version`. From a sibling app directory such as `hello-frame`, use `node ../frame/bin/frame.mjs --version`.

## A build refuses to overwrite a file

Check the destination. For a generated page, use `frame build App.frame --target html -o index.html --force`. Keep generated files separate from source. The initializer only creates new directories.

## A component needs an input

An HTML entry must mount on its own. Give required inputs defaults or build a React module and pass props from the host. If a component uses custom React controls, register those controls with `configure`. See [React integration](react-start.md).

## TypeScript accepts a call but Frame reports effects

A declaration can describe a return type while leaving I/O unknown. Check `frame effects App.frame --json`. Keep an unknown call in an action and include `Foreign` in its declared effects. If the implementation is a supported pure local expression, let the [effect checker](effects.md) verify it. Type-only exports cannot be called at runtime.

## My edit changed a test

The starter presses a button by its accessible label. Changing the step changes both the label and the result. Run `frame test tests/Counter.test.frame` and update the expectation to reflect the intended behavior. A syntax error keeps the last successful preview visible until it is corrected.

## A local file cannot save

Open a copy on a loopback HTTP origin when a browser restricts file storage. For example, run the following from the extracted archive to serve Relay alone.

```sh
python3 -m http.server 8180 --bind 127.0.0.1 --directory Relay
```

Open `http://127.0.0.1:8180/Relay.html`. The origin has its own storage. Data saved on another origin or file URL does not transfer automatically. The playground keeps example prints in memory.

## Reporting a reproducible issue

Include `frame --version`, Node and browser versions, the command, expected behavior, diagnostic code and the smallest reproducing Frame file. Include a minimal host signature if interop is involved. Remove secrets, personal data and any unrelated project context.
