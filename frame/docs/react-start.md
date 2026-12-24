# Use Frame in React

Start in the `hello-frame` directory from [your first app](start.md). The standalone HTML build brings its own renderer. For an existing React 19 app, build a JavaScript module and TypeScript declarations from the same Frame source.

For a Vite project, the [developer preview](vite.md) can compile direct `.frame` imports and keep declarations up to date.

## Build the pair

```sh
node ../frame/bin/frame.mjs build App.frame --target react --source-map -o Counter.mjs
node ../frame/bin/frame.mjs build App.frame --target types -o Counter.d.mts
```

Keep the two generated files together. Move both into your React source directory, for example `src/frame/`. Set `--force` on subsequent builds to replace those generated files. Change `App.frame` when you need to edit the component.

## Mount a counter

From a component in `src/`, import the generated module. TypeScript discovers its declaration from the matching name.

```tsx
import Counter from './frame/Counter.mjs'

export default function Dashboard() {
  return <Counter initial={12} />
}
```

The readout starts at 12. Passing `initial="12"` is a type error because the prop expects a number. Omission or `undefined` selects the declared default. The initial prop seeds local state when the component mounts. A new React key creates a fresh instance.

## Check the render without a bundler

This optional check starts in the starter folder with the two generated files still there. It installs the same React versions used by the reference app. Skip the install if your host already provides React 19 and React DOM.

```sh
npm init -y
npm install react@19.3.1 react-dom@19.3.1
```

Create `render.mjs` beside `Counter.mjs` with the following content.

```js
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import Counter from './Counter.mjs'

const page = renderToStaticMarkup(createElement(Counter, { initial: 12 }))
if (!page.includes('Count is 12')) throw Error('Check the generated component')
console.log('Rendered Counter with initial=12')
```

```sh
node render.mjs
```

This checks markup and props. Mounting in the browser enables button clicks. For custom controls, use the generated `configure` function once outside render. See [composition](composition.md) for typed callbacks and slots and [TypeScript declarations](typescript.md) for host options.

## Choose a data boundary

| Need | Use |
| --- | --- |
| A synchronous calculation used by a view | A Frame function, or a [verified pure import](effects.md) |
| An arbitrary JavaScript call with unknown effects | A declared action with `Foreign` and any other required effects |
| A changing query that can be refreshed | A [resource](language.md#asynchronous-resources) with an explicit read provider |
| An edit that can be refused | A [server action](actions.md) with validation, an optimistic edit and a typed refusal |
| A server-rendered page with interactive islands | The [RSC target](server.md) and a server host |

A TypeScript signature describes values. It cannot establish what an implementation does. Run `frame effects App.frame --strict` to check effect claims. In Relay, Frame verifies the local status predicate. The TypeScript storage adapter still needs its own tests for concurrent writes, blocked storage and validation.
