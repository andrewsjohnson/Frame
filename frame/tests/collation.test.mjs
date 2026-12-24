import test from 'node:test'
import assert from 'node:assert/strict'
import { compile, mount } from '../src/index.mjs'
import { emitDevHTML, emitReact, emitRSC } from '../src/web.mjs'
import { complete } from '../src/editor.mjs'
import { formatFrame } from '../src/format.mjs'
import { localPlan } from '../src/local-plan.mjs'
import { sortLanguages } from '../src/collation-plan.mjs'

// Recorded from Unicode 17 and CLDR 48. Never compare with the Intl of the
// Node running the tests. Its rules can differ, which is why Frame has its own.
const ordered = {
  ar: 'آدم إبراهيم أحمد احمد على علي ياسر',
  cs: 'Cvikov Čáslav Dvořák Hradec Cheb Chrudim Ivančice',
  da: 'Odense Zoo Ærø Østerbro Ålborg Aalborg Aarhus',
  de: 'Apfel Äpfel Mueller Muller Müller Strasse Straße Zürich',
  el: 'Αθήνα Άννα Βόλος Ωμέγα ώρα',
  en: "co-op coop naive naïve O'Neil Olaf Oneil resume Resume résumé Zoë",
  es: 'chico cine llama luz Nunez Nuñez Ñuñoa Oviedo',
  hu: 'asszony cukor csak gomb Gyula meggy menny mennyi',
  ja: 'カート カード かえる サービス さくら スーパー すし ビール ひる 大阪 東京',
  ko: '가나 대구 부산 서울 인천 abc',
  lt: 'iki yla jis saulė Šiauliai',
  pl: 'cud ćma lodz łódź zebra źle żaba',
  ru: 'ёж елка Ёлка Жук яма',
  sv: 'Anders Zorn Åsa Ärlig Örebro Östen',
  tr: 'cam çay Iğdır ılık ilik İzmir su şeker',
  vi: 'an ăn ân da đi on ôn ơn',
  zh: '北京 重庆 广州 上海 深圳 沈阳 天津 abc',
  'zh-Hant': '上海 北京 臺灣 廣州'
}
const program = (locale, params = 'xs: List<String>') =>
  `component A(${params}) { let ys = xs.sortBy(x => x, locale: "${locale}") view { Text("{count(ys)}") } }`
const sorted = (locale, xs) =>
  mount(compile(program(locale)), { props: { xs } }).getSnapshot().derived.ys

// Deterministic shuffles, so a failure can be repeated.
function shuffle(xs, seed) {
  const out = [...xs]
  for (let i = out.length - 1; i > 0; i--) {
    seed = (seed * 48271) % 2147483647
    const j = seed % (i + 1)
    ;[out[i], out[j]] = [out[j], out[i]]
  }
  return out
}

test('each language uses its own order', () => {
  for (const [locale, text] of Object.entries(ordered)) {
    const words = text.split(' ')
    for (const seed of [3, 71, 907])
      assert.deepEqual(sorted(locale, shuffle(words, seed)), words, locale)
  }
  assert.equal(sortLanguages.length, 54)
  for (const locale of sortLanguages) assert.deepEqual(sorted(locale, ['b', 'a']), ['a', 'b'], locale)
})

test('the host has no say in the order', () => {
  const words = ordered.sv.split(' ')
  const { Intl: original } = globalThis
  const { localeCompare } = String.prototype
  try {
    delete globalThis.Intl
    String.prototype.localeCompare = () => assert.fail('consulted the host')
    assert.deepEqual(sorted('sv', shuffle(words, 5)), words)
  } finally {
    globalThis.Intl = original
    String.prototype.localeCompare = localeCompare
  }
})

test('letters decide first, then accents, then case, then the original order', () => {
  assert.deepEqual(sorted('en', ['Resume', 'résumé', 'resumes', 'resume']), [
    'resume',
    'Resume',
    'résumé',
    'resumes'
  ])
  // The same text typed with a separate accent is equal, so it stays in place.
  const typed = 'e\u0301'
  assert.deepEqual(sorted('fr', ['é', typed, 'e']), ['e', 'é', typed])
  assert.deepEqual(sorted('fr', [typed, 'é', 'e']), ['e', typed, 'é'])
  // Rare accented letters stay with their base letter.
  assert.deepEqual(sorted('en', ['xb', 'x\u0304a', 'ἀρχή', 'xa', 'αρχη']), [
    'xa',
    'x\u0304a',
    'xb',
    'αρχη',
    'ἀρχή'
  ])
  // Digits compare one at a time. Unknown characters follow known ones.
  assert.deepEqual(sorted('en', ['item 2', 'item 10', '😀', '', 'z']), [
    '',
    'item 10',
    'item 2',
    'z',
    '😀'
  ])
})

test('sorting without a locale is unchanged', () => {
  const ir = compile(
    'component A(xs: List<String>) { let ys = xs.sortBy(x => x) view { Text("{count(ys)}") } }'
  )
  assert.equal('collations' in ir, false)
  assert.deepEqual(mount(ir, { props: { xs: ['é', 'b', 'Z', 'a'] } }).getSnapshot().derived.ys, [
    'Z',
    'a',
    'b',
    'é'
  ])
})

test('incremental sorting always matches a new sort', () => {
  const source = `record P { id: Int, name: String }
component A(initial: List<P>) {
    state ps = initial
    let ys = ps.filter(p => p.id % 7 != 0).sortBy(p => p.name, locale: "cs")
    action add(p: P) { edit { ps = append(ps, p) } }
    action drop(id: Int) { edit { ps = ps.filter(p => p.id != id) } }
    action flip() { edit { ps = reverse(ps) } }
    view { for p in ys key p.id { TextField("Name", bind p.name) } }
}`
  const ir = compile(source)
  const names = [...ordered.cs.split(' '), 'chata', 'cena', 'CHATA', 'Čas', 'cas']
  let seed = 17
  const random = (n) => (seed = (seed * 48271) % 2147483647) % n
  const first = names.map((name, id) => ({ id, name }))
  const app = mount(ir, { props: { initial: first }, profile: true })
  let reused = 0
  for (let i = 0; i < 200; i++) {
    const { ps } = app.getSnapshot().state
    const step = random(4)
    if (step === 0) app.dispatch('add', { id: 100 + i, name: names[random(names.length)] + random(3) })
    else if (step === 1) app.dispatch('drop', ps[random(ps.length)].id)
    else if (step === 2) app.dispatch('flip')
    else {
      const { view } = app.getSnapshot()
      app.bind(view[random(view.length)].args.value.path, names[random(names.length)])
    }
    const { state, derived, collections } = app.getSnapshot()
    reused += collections.find((c) => c.operation === 'sortBy')?.reused ?? 0
    const fresh = mount(ir, { props: { initial: state.ps } }).getSnapshot().derived.ys
    assert.deepEqual(derived.ys, fresh, 'step ' + i)
  }
  assert.ok(reused > 500)
})

test('a program carries only the languages it names', () => {
  const ir = compile(`component A(xs: List<String>) {
    let a = xs.sortBy(x => x, locale: "sv")
    let b = sortBy(xs, x => x, locale: "pl")
    view { Text("{count(a)} {count(b)}") }
}`)
  assert.deepEqual(Object.keys(ir.collations), ['pl', 'sv'])
  assert.equal(localPlan(ir), null)
  assert.ok(JSON.stringify(ir.collations.sv).length < 9000)
  // Neither the rules nor the code that reads them ship without a use.
  assert.match(emitReact(ir), /function collationKey/)
  assert.doesNotMatch(
    emitReact(compile(program('sv').replace(', locale: "sv"', ''))),
    /function collationKey/
  )
  // A live preview starts empty, and an edit can add a language at any time.
  assert.match(emitDevHTML(), /function collationKey/)
  // Rules used only on the server stay out of the browser's download.
  const pages = (page) =>
    emitRSC(
      compile(`source names() -> List<String>
fn arrange(xs: List<String>) -> List<String> = xs.sortBy(x => x, locale: "zh")
component Count(xs: List<String>) { state n = 0 view { Text("{n} {count(xs)}") } }
server component Page(xs: List<String>) { view { ${page} } }`)
    )
  const files = pages('Count(xs: arrange(xs))')
  assert.match(files['Frame.server.mjs'], /"collations":\{"zh"/)
  assert.doesNotMatch(files['Frame.client.mjs'], /"collations"/)
})

test('the language is checked while compiling', () => {
  const problem = (call) => {
    try {
      compile(
        `component A(xs: List<String>, l: String = "en") { let ys = ${call} view { Text("{count(ys)}") } }`
      )
    } catch (e) {
      return [e.code, e.message, e.hint]
    }
  }
  const bad = (locale) => problem(`xs.sortBy(x => x, locale: ${locale})`)
  assert.deepEqual(bad('"en-US"'), ['E0312', 'Unsupported sort language en-US', 'Use locale: "en".'])
  assert.equal(bad('"zh-TW"')[2], 'Use locale: "zh-Hant".')
  assert.match(bad('"tlh"')[2], /^Supported languages: af, ar, /)
  assert.match(bad('"constructor"')[1], /Unsupported/)
  for (const dynamic of ['l', '""', '"{l}"']) assert.match(bad(dynamic)[1], /needs a quoted language/)
  assert.match(problem('xs.sortBy(x => 1, locale: "en")')[1], /applies to a String key/)
  assert.equal(problem('xs.sortBy(x => x, "en")')[0], 'E0302')
  assert.equal(problem('sortBy(locale: "sv", key: x => x, items: xs)'), undefined)
})

test('the formatter and completion know the option', () => {
  assert.match(formatFrame(program('sv')), /xs\.sortBy\(x => x, locale: "sv"\)/)
  const source = program('sv').replace('locale: "sv"', 'loc')
  const { items, signature } = complete(source, source.indexOf('loc)') + 3)
  assert.ok(items.some((x) => x.name === 'locale'))
  assert.match(signature, /locale/)
})

test('emitted server pages and client modules run the same order', async () => {
  // Execute the generated code itself, without React.
  const run = (code, expose) =>
    import(
      'data:text/javascript,' +
        encodeURIComponent(
          code.replace(/^import .*$/gm, '').replace(/^export default .*$/gm, '') + '\n' + expose
        )
    )
  const words = ordered.sv.split(' ')
  const mixed = shuffle(words, 29)
  const arrange = 'fn arrange(xs: List<String>) -> List<String> = xs.sortBy(x => x, locale: "sv")\n'
  const view = 'component Page(xs: List<String>) { view { Text(arrange(xs).join(" ")) } }'

  const server = emitRSC(compile(arrange + 'server ' + view))['Frame.server.mjs']
  const page = await run(
    server.replace(/^export function configure[\s\S]*?^}$/m, ''),
    'export const render = (props) => createServerRequest(program).component("Page", props).initial.view'
  )
  assert.equal(page.render({ xs: mixed })[0].args.text, words.join(' '))

  const client = await run(emitReact(compile(arrange + view)), 'export { mount as frameMount, program }')
  assert.equal(
    client.frameMount(client.program, { props: { xs: mixed } }).getSnapshot().view[0].args.text,
    words.join(' ')
  )
})
