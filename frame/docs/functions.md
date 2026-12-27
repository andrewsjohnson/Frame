# Use Frame as a JavaScript library

An entry can contain only data and functions. It can also contain a UI that shares the same logic. Start with this example in Math.frame.

```frame
fn square(n: Int) -> Int = n * n
export fn squaredDistance(x: Int, y: Int) -> Int = square(x) + square(y)
```

Run `frame build Math.frame --target js -o math` from the folder containing the source. Without -o, the output folder is Math.lib. Use --force to replace an existing pair after reviewing the destination.

```js
import { squaredDistance } from './math/index.mjs'

console.log(squaredDistance(3, 4)) // 25
```

Only functions marked `export fn` in the entry become named exports. Imported helpers and private functions are included when called. Unused functions, components and host operations stay out of the output. Calls into server-only functions are rejected, including indirect calls. Keep secrets out of all reachable code.

## TypeScript

Build the pricing example from the SDK root. The second command requires TypeScript on PATH. The last command uses Node 24's built-in type stripping.

```sh
node bin/frame.mjs build examples/functions/Pricing.frame --target js -o examples/functions/lib
tsc --noEmit --strict --module nodenext --target es2022 examples/functions/consumer.mts
node examples/functions/consumer.mts
```

The consumer tests correct calls and includes two expected compiler errors. The running example prints **Cart: 875 cents**. Import from index.mjs. TypeScript resolves index.d.mts beside it. Distribute the two files together.

## Boundary rules

| Frame | JS or TS | Runtime check |
|---|---|---|
| Int, Length | number | Signed 32-bit integer |
| String | string | At most 65,536 UTF-16 code units |
| Color | Hex string | # followed by six hex digits |
| Bool | boolean | True or false |
| List | ReadonlyArray | At most 50,000 elements, checked recursively |
| Record | Readonly object | Exact declared fields |
| Tagged value | Object with tag and values | Known tag and corresponding payload tuple |

Arguments are positional and required. Frame validates both arguments and return values at each public call. Returned records and lists are immutable. Frame integer arithmetic wraps at 32 bits. The example uses small amounts to illustrate interop.

The current target runs the Frame evaluator in JavaScript. Public functions need concrete data signatures. Generic and higher-order helpers can remain internal. The export name `then` is reserved because dynamic import treats that name as a promise callback. See [JavaScript imports](imports.md) for calling synchronous named exports from Frame. Use [React integration](typescript.md) for host components, asynchronous sources and server actions.
