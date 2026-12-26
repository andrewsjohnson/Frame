import test from 'node:test'
import assert from 'node:assert/strict'
import { compile, compileProject, mount, splitProgram } from '../src/index.mjs'
import { numberFormat } from '../src/number-format.mjs'
import { numberText } from '../src/number-text.mjs'
import { emitJS, emitReact } from '../src/web.mjs'
import { localPlan } from '../src/local-plan.mjs'

const shown = (source, props) => {
  const m = mount(compile(source), { props })
  const text = m.getSnapshot().view[0].args.text
  m.dispose()
  return text
}
const code = (expression) => {
  try {
    compile(`component A(n: Int, x: Float, l: String) { view { Text(${expression}) } }`)
    return 'ok'
  } catch (error) {
    return error.code + ' ' + error.message
  }
}

test('numbers, money and percents are written as a language writes them', () => {
  const source = `component A(n: Int, x: Float) {
    view {
        Text("{numberText(n)} · {numberText(x)} · {numberText(x, decimals: 1, locale: "de-DE")} · {currencyText(x, "USD")} · {currencyText(x, "EUR", locale: "fr-FR")} · {currencyText(n, "JPY", locale: "ja-JP")} · {percentText(0.125, decimals: 1)} · {x.numberText()} · {numberText(n, locale: "hi-IN")}")
    }
}`
  assert.equal(
    shown(source, { n: 1234567, x: -1234.565 }),
    '1,234,567 · -1,234.57 · -1.234,6 · -$1,234.57 · -1\u202f234,57\u00a0€ · ￥1,234,567 · 12.5% · -1,234.57 · 12,34,567'
  )
  // A whole number shows no decimals, a decimal two, a percent none, and
  // money as many as its currency has.
  assert.equal(
    shown(
      'component A(n: Int) { view { Text("{numberText(n)} {numberText(float(n))} {percentText(float(n))} {currencyText(n, "USD")} {currencyText(n, "JPY")}") } }',
      { n: 5 }
    ),
    '5 5.00 500% $5.00 ¥5'
  )
})

test('the writer matches the platform for every language, style and value tried', () => {
  const cases = [
    ['en-US', 'decimal', 2],
    ['en-US', 'decimal', 0],
    ['de-DE', 'decimal', 3],
    ['es-ES', 'decimal', 1],
    ['hi-IN', 'decimal', 2],
    ['ar-EG', 'decimal', 2],
    ['sv-SE', 'percent', 1],
    ['en-US', 'percent', 0],
    ['en-US', 'currency', undefined, 'USD'],
    ['fr-FR', 'currency', undefined, 'EUR'],
    ['nl-NL', 'currency', undefined, 'EUR'],
    ['ja-JP', 'currency', undefined, 'JPY'],
    ['de-CH', 'currency', 2, 'CHF'],
    ['pl-PL', 'currency', undefined, 'PLN'],
    ['en-IN', 'currency', undefined, 'INR'],
    ['pt-BR', 'currency', undefined, 'BRL']
  ]
  let seed = 11
  const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648
  const values = [0, -0, 1, -1, 0.5, 1.005, 2.675, -2.675, 999.995, 1234, 12345, 1234567.891, -0.004]
  values.push(0.07, 1e21, 1.5e-7, 123456789012345680, 0.125, 0.135, 1e-7, 99.5, 0.9999999, 2147483647)
  for (let i = 0; i < 1500; i++) values.push((random() - 0.5) * 10 ** Math.floor(random() * 14 - 4))
  for (let i = 0; i < 300; i++) values.push(Math.round((random() - 0.5) * 1e6) / 1000)
  let compared = 0
  for (const [locale, style, decimals, currency] of cases) {
    const rules = numberFormat(locale, style, decimals, currency)
    const platform = new Intl.NumberFormat(locale, {
      numberingSystem: 'latn',
      style,
      currency,
      minimumFractionDigits: rules.decimals,
      maximumFractionDigits: rules.decimals,
      signDisplay: 'negative'
    })
    for (const value of values) {
      assert.equal(numberText(value, rules), platform.format(value), locale + ' ' + style + ' ' + value)
      compared++
    }
  }
  assert.ok(compared > 28000)
})

test('halves round away from zero, and a value that rounds to zero has no minus', () => {
  const rules = numberFormat('en-US', 'decimal', 2)
  assert.equal(numberText(1.005, rules), '1.01')
  assert.equal(numberText(-1.005, rules), '-1.01')
  assert.equal(numberText(-0.004, rules), '0.00')
  assert.equal(numberText(0.07, numberFormat('en-US', 'percent', 0)), '7%')
  assert.equal(numberText(999.995, rules), '1,000.00')
})

test('the language, the currency and the decimals are written in the program', () => {
  assert.equal(code('numberText("a")'), 'E0301 numberText writes an Int or a Float, found String')
  assert.equal(
    code('numberText(x, decimals: n)'),
    'E0312 decimals must be written as a whole number from 0 to 20'
  )
  assert.equal(
    code('numberText(x, decimals: 21)'),
    'E0312 decimals must be written as a whole number from 0 to 20'
  )
  assert.equal(
    code('currencyText(x, "usd")'),
    'E0312 Write the currency as its three-letter code, such as "USD"'
  )
  assert.equal(
    code('currencyText(x, l)'),
    'E0312 Write the currency as its three-letter code, such as "USD"'
  )
  assert.match(code('currencyText(x)'), /^E0302 Missing currency/)
  assert.equal(code('numberText(x, locale: l)'), 'E0312 locale needs a quoted language')
  assert.equal(
    code('numberText(x, locale: "not-a-language-at-all")'),
    'E0312 Unsupported language not-a-language-at-all'
  )
})

test('a program’s own function of the same name keeps its meaning', () => {
  assert.equal(
    shown(
      'fn numberText(a: Int) -> String = "mine {a}"\ncomponent A() { view { Text(numberText(3)) } }',
      {}
    ),
    'mine 3'
  )
})

test('a program keeps each set of rules once, and only carries the writer when it writes numbers', () => {
  const ir = compile(`fn price(x: Float) -> String = currencyText(x, "USD")
component A(x: Float) {
    view {
        Text(price(x))
        Text(currencyText(x, "USD"))
        Text(numberText(x))
    }
}`)
  assert.equal(ir.numbers.length, 2)
  const module = emitReact(ir)
  assert.match(module, /function numberText\(/)
  assert.equal(module.split('"plus":').length - 1, 2)
  const plain = emitReact(compile('component A() { state c = #000000 view { Palette("Ink", bind c) } }'))
  assert.doesNotMatch(plain, /function numberText\(/)
  // The smaller renderer does not write numbers yet, so it steps aside.
  assert.equal(localPlan(ir), null)
})

test('the server and the browser each get only the rules they use, and a library carries its own', async () => {
  const parts = splitProgram(
    compile(`client component Total(x: Float) {
    view { Text(currencyText(x, "USD")) }
}
server component Page(x: Float) {
    view {
        Text(numberText(x, locale: "de-DE"))
        Total(x: x)
    }
}`)
  )
  assert.equal(parts.client.numbers.length, 1)
  assert.equal(parts.server.numbers.length, 1)
  assert.equal(parts.client.numbers[0].plus[0], '$')
  assert.equal(parts.server.numbers[0].point, ',')

  const source = 'export fn price(x: Float) -> String = currencyText(x, "EUR", locale: "de-DE")'
  const library = emitJS(
    compileProject({ 'Lib.frame': source }, 'Lib.frame', { library: true, wasm: false })
  )['index.mjs']
  const { price } = await import('data:text/javascript,' + encodeURIComponent(library))
  assert.equal(price(-1234.5), '-1.234,50\u00a0€')
})
