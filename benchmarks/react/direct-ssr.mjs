import { compile } from '../../frame/src/check.mjs'
import { emitReact } from '../../frame/src/web.mjs'
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs'
import { createElement as h } from 'react'
import { renderToString } from 'react-dom/server'
import assert from 'node:assert/strict'
const dir = mkdtempSync('./.direct-')
let comparisons = 0
const dataset = [
  { id: 1, title: 'Text <&> é', closed: false },
  { id: 3, title: 'More', closed: true }
]
try {
  for (const [i, source] of [
    ...['Counter', 'Score', 'DirectInvoice', 'Quote', 'ConditionalCounter', 'Issues', 'DirectIssues'].map((name) =>
      readFileSync(name + '.frame', 'utf8')
    ),
    `component Negative(start:Int=7) {
  state n = start
  let q = n / -2
  let r = n % -2
  view { Title("{q} {r} {clamp(q, -1, 1)} {max(r, q)}") }
 }`,
    `component Score(start:Int=9) {
  state score = start
  action minus(){ edit { score -= 2 } }
  view { Title("Points {score}") Text("Score {score}") Button("Subtract",onPress:minus) }
 }`
  ].entries()) {
    const ir = compile(source)
    const apps = []
    for (const direct of [true, false]) {
      const path = dir + '/' + i + direct + '.mjs'
      const js = emitReact(ir, { direct })
      assert.equal(js.includes('function DirectFrame'), direct)
      writeFileSync(path, js)
      apps.push(await import(path))
    }
    const rows = ir.entry === 'Issues'
    const themed = { className: 'demo', style: { color: 'green' }, frameMode: 'light' }
    if (rows) {
      for (const [input, expect] of [
        [undefined, { code: 'R0002' }],
        [[dataset[0], dataset[0]], { code: 'R0602' }],
        [Array.from({ length: 1365 }, (_, id) => ({ ...dataset[0], id })), { code: 'R0601' }],
        [[{ ...dataset[0], title: 'x'.repeat(65536) }], { code: 'R0001' }],
        [[{ ...dataset[0], closed: 1 }], TypeError],
        [[{ ...dataset[0], extra: 'bad' }], TypeError],
        [[{ ...dataset[0], title: 3 }], TypeError],
        [Array(2049).fill(dataset[0]), TypeError]
      ])
        for (const app of apps)
          assert.throws(() => renderToString(h(app.default, { initial: input })), expect)
    }
    for (const props of rows
      ? [{ initial: [] }, { ...themed, initial: dataset }]
      : [{}, { ...themed, initial: 7, start: -5 }]) {
      for (const stylesheet of [true, false]) {
        const [a, b] = apps.map((m) => renderToString(h(m.configure({ stylesheet }), props)))
        // Attribute order varies between emitters. Only normalize these fixture tags.
        const normalize = (html) =>
          html.replace(
            /<(div|h2|label|button|span) ([^>]+)>/g,
            (_, tag, attrs) =>
              '<' +
              tag +
              ' ' +
              attrs
                .match(/[a-z-]*="[^"]*"/g)
                .sort()
                .join(' ') +
              '>'
          )
        assert.equal(normalize(a), normalize(b))
        comparisons++
      }
    }
  }
  console.log('Server markup matches across', comparisons, 'comparisons, including both checkbox states')
} finally {
  rmSync(dir, { recursive: true, force: true })
}
