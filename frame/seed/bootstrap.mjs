// The same byte comparisons run in the CLI, tests and offline workbench.
import {interpret} from './seed.mjs'
import {compile, same, runWasm, textOf} from './host.mjs'

export function bootstrap(source, trace = () => {}) {
  const result = interpret(source, source)
  const first = result.bytes
  if (result.status !== 0 || !WebAssembly.validate(first)) throw Error('Stage 1 failed validation')
  trace(1, first)
  const second = compile(first, source)
  trace(2, second)
  const third = compile(second, source)
  trace(3, third)
  if (!same(first, second) || !same(second, third)) throw Error('Bootstrap byte comparison failed')
  return [first, second, third]
}

// A concrete example of developing the compiler after the seed is retired.
// Replace only the copy loop. The resulting compiler uses syntax the seed lacks.
export function upgradeSource(source) {
  const before = '    var i = 0\n    while i < count(items) {\n        push(out, get(items, i))\n        i = i + 1\n    }'
  const after = '    for i in 0..count(items) {\n        push(out, get(items, i))\n    }'
  if (source.split(before).length !== 2) throw Error('Could not identify the original copy loop')
  return source.replace(before, after)
}

export function upgrade(compiler, source) {
  const updated = upgradeSource(source)
  const next = compile(compiler, updated)
  const check = compile(next, updated)
  if (same(next, compiler) || !same(next, check)) throw Error('Upgrade did not reach a new fixed point')
  const probe = compile(check, 'fn main() -> Int { for i in 1..6 { print(i * i) } return 0 }')
  const result = runWasm(probe)
  if (textOf(result.bytes) !== '1\n4\n9\n16\n25\n' || result.status !== 0) throw Error('Upgrade failed its program check')
  return {source:updated, compiler:check}
}
