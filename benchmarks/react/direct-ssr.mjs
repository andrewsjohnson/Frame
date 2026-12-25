import { compile } from '../../frame/src/check.mjs'
import { emitReact } from '../../frame/src/web.mjs'
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs'
import { createElement as h } from 'react'
import { renderToString } from 'react-dom/server'
import assert from 'node:assert/strict'
const dir = mkdtempSync('./.direct-')
try {
  for (const [i, source] of [
    readFileSync('Counter.frame', 'utf8'),
    readFileSync('Score.frame', 'utf8'),
    readFileSync('Gate.frame', 'utf8'),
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
    for (const props of [
      {},
      { className: 'demo', style: { color: 'green' }, frameMode: 'light', initial: 7, start: -5 },
      { start: 0, locked: true }
    ]) {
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
      }
    }
  }
  console.log('Server markup matches in all twenty-four comparisons')
} finally {
  rmSync(dir, { recursive: true, force: true })
}
