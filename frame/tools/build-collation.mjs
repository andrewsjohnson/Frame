// Generate src/collation-data.mjs from the Unicode rules in this copy of Node.
//
//   node tools/build-collation.mjs           rewrite the tables
//   node tools/build-collation.mjs --verify  compare them with this Node
//
// A program carries the finished tables, so neither a server nor a browser
// consults its own rules. Only run this to adopt a newer Unicode release.
import { writeFileSync } from 'node:fs'
import { collationKey } from '../src/collation.mjs'

const target = new URL('../src/collation-data.mjs', import.meta.url)
const range = (from, to) =>
  Array.from({ length: to - from + 1 }, (_, i) => String.fromCodePoint(from + i))
const listed = (c) => /^[\p{L}\p{N}\p{P}\p{S}\p{Zs}]$/u.test(c) && c.normalize('NFC') === c
const arabic = [...range(0x621, 0x64a), ...range(0x660, 0x669), ...range(0x671, 0x6d3)].filter(listed)
const kana = [...range(0x3041, 0x3096), ...range(0x30a1, 0x30fc)]
// Leave out rare accented letters. The runtime files those under their base.
const plain = (c) => c.normalize('NFD') === c
const shared = [
  ...range(0x20, 0x7e),
  ...range(0xa0, 0x17f), // Latin
  ...range(0x180, 0x24f).filter((c) => plain(c) || 'ƠơƯưǍǎǏǐǑǒǓǔȘșȚțǦǧ'.includes(c)),
  'ə',
  'ẞ',
  ...range(0x370, 0x52f), // Greek and Cyrillic
  ...range(0x5d0, 0x5f4), // Hebrew
  ...arabic,
  ...range(0x2010, 0x2027),
  ...range(0x20a0, 0x20bf)
].filter(listed)
const extra = {
  cy: 'ẀẁẂẃẄẅỲỳ',
  ja: kana,
  vi: range(0x1ea0, 0x1ef9)
}
const hangul = [0xac00, 0xd7a3]
const han = [0x4e00, 0x9fff]
const ascii = [...'abcdefghijklmnopqrstuvwxyz']

// Characters each language is checked with. Every language also sorts the
// other alphabets, digits and punctuation.
const latin = (extra = '') => ascii.join('') + extra
const cyrillic = (extra = '') => 'абвгдежзийклмнопрстуфхцчшщъыьэюя' + extra
export const languages = {
  af: latin('êëéô'),
  ar: 'ابتثجحخدذرزسشصضطظعغفقكلمنهويأإآةىءئؤ',
  az: latin('çəğıöşü'),
  be: cyrillic('іў'),
  bg: cyrillic(),
  ca: latin('àçèéíïòóúü'),
  cs: latin('áčďéěíňóřšťúůýž'),
  cy: latin('âêîôŵŷ'),
  da: latin('æøåéü'),
  de: latin('äöüß'),
  el: 'αβγδεζηθικλμνξοπρσςτυφχψωάέήίόύώϊϋab',
  en: latin('éïñç'),
  eo: latin('ĉĝĥĵŝŭ'),
  es: latin('áéíóúñü'),
  et: latin('õäöüšž'),
  eu: latin('ñ'),
  fa: 'ابپتثجچحخدذرزژسشصضطظعغفقکگلمنوهیآ',
  fi: latin('åäöšž'),
  fil: latin('ñ'),
  fr: latin('àâçéèêëîïôûùüÿœæ'),
  ga: latin('áéíóú'),
  gl: latin('ñáé'),
  he: 'אבגדהוזחטיכךלמםנןסעפףצץקרשת',
  hr: latin('čćđšž'),
  hu: latin('áéíóöőúüű'),
  id: latin(),
  is: latin('áðéíóúýþæö'),
  it: latin('àèéìòù'),
  ja:
    kana.filter((c) => /\p{L}/u.test(c)).join('') +
    '日本語東京大阪京都山川田中村上下左右高低長短新古春夏秋冬',
  kk: cyrillic('әғқңөұүһі'),
  // Unicode compares a final consonant with a Latin letter that follows the
  // same syllable. Whole syllables are used here, so only that mix differs.
  ko: '가나다라마바사아자차카타파하각낙달람맙샷양정최쿄턴폭황',
  lt: latin('ąčęėįšųūž'),
  lv: latin('āčēģīķļņšūž'),
  mk: cyrillic('ѓѕјљњќџ'),
  ms: latin(),
  mt: latin('ċġħż'),
  nb: latin('æøåé'),
  nl: latin('ëïéè'),
  pl: latin('ąćęłńóśźż'),
  pt: latin('ãõáâàçéêíóôú'),
  ro: latin('ăâîșț'),
  ru: cyrillic('ё'),
  sk: latin('áäčďéíĺľňóôŕšťúýž'),
  sl: latin('čšž'),
  sq: latin('çë'),
  sr: cyrillic('ђјљњћџ'),
  sv: latin('åäöéü'),
  sw: latin(),
  tr: latin('çğıöşüâ'),
  uk: cyrillic('іїєґ'),
  ur: 'ابپتثجچحخدذرزژسشصضطظعغفقکگلمنوهیےں',
  vi: latin('ăâđêôơưáàảãạấầẩẫậ'),
  zh: '北京上海广州深圳重庆天津中国人山川大小长沈阳厦门abc',
  'zh-Hant': '北京上海廣州臺灣中國人山川大小長重慶瀋陽廈門abc'
}

const caseForms = (s) =>
  [...s].reduce((all, c) => all.flatMap((p) => [...new Set([p + c, p + c.toUpperCase()])]), [''])

function derive(locale) {
  const alphabets = [...shared, ...(extra[locale] ?? '')]
  const make = (sensitivity) => new Intl.Collator(locale, { sensitivity }).compare
  const base = make('base'),
    accent = make('accent'),
    full = make('variant')
  const kanji = locale.startsWith('zh') || locale === 'ja'
  const lower = alphabets.filter((c) => /\p{Ll}/u.test(c) && c.codePointAt(0) < 0x180)
  const own = lower.filter((c) => !ascii.some((a) => base(a, c) === 0))
  const letters = [...new Set([...ascii, ...own])]
  const last = [...letters].sort(full).at(-1)

  // Letter pairs with a place of their own, such as Czech ch.
  const pairs = [],
    merged = []
  for (const x of letters)
    for (const y of letters) if (base(x + y, x + last) > 0 || base(x + y, x) < 0) pairs.push(x + y)
  for (const pair of pairs)
    for (const z of letters) if (base(pair + z, pair + last) > 0) merged.push(pair + z)
  if (locale === 'zh') merged.push(...readings)
  const doubled = {}
  for (const pair of pairs)
    for (const form of caseForms(pair[0] + pair)) if (base(form, pair + pair) === 0) doubled[form] = pair

  // Single characters that sort as two, such as æ in English.
  const expand = {}
  for (const c of alphabets.filter((c) => c > '~' && /\p{Script=Latin}/u.test(c))) {
    if (!/\p{L}/u.test(c) || ascii.some((a) => base(a, c) === 0)) continue
    for (const x of ascii)
      for (const y of ascii) if (base(c, x + y) === 0 && !pairs.includes(x + y)) expand[c] ??= x + y
  }
  const weighted = arabic.filter((c) => /\p{L}/u.test(c) && base(c, '') !== 0)
  for (const c of weighted) {
    let best
    for (const x of weighted)
      for (const y of weighted)
        if (x !== c && y !== c && base(c, x + y) === 0 && (!best || full(x + y, best) < 0)) best = x + y
    if (best) expand[c] = best
  }
  // The long vowel mark repeats the vowel before it.
  const long = {}
  for (const k of extra[locale] === kana ? kana : [])
    for (const vowel of 'アイウエオ') if (accent(k + 'ー', k + vowel) === 0) long[k] ??= vowel

  const items = [
    ...alphabets.filter((c) => !expand[c]),
    ...[...pairs, ...merged].flatMap((s) => caseForms(s).filter((form) => base(form, s) === 0)),
    ...(kanji ? range(...han) : [])
  ].sort((x, y) => full(x, y) || (x < y ? -1 : 1))
  // rows[primary][secondary][tertiary]
  const rows = [],
    same = {}
  let prior
  for (const item of items) {
    if (prior !== undefined && full(prior, item) === 0) {
      same[item] = prior
      continue
    }
    if (prior === undefined || base(prior, item)) rows.push([[item]])
    else if (accent(prior, item)) rows.at(-1).push([item])
    else rows.at(-1).at(-1).push(item)
    prior = item
  }
  // Keep the scripts that follow code point order as ranges.
  const at = (char) => {
    const i = rows.findIndex((row) => base(row[0][0], char) > 0)
    return i < 0 ? rows.length : i
  }
  const blocks = [[at('가'), hangul]]
  if (!kanji) blocks.push([at('一'), han])
  for (const [i, block] of blocks.sort((a, b) => b[0] - a[0] || (a[1] === hangul ? 1 : -1)))
    rows.splice(i, 0, block)
  return { rows, same, expand, doubled, long }
}

// Chinese reads the first character differently in these words. A search of
// every pair of common characters (U+4E00 to U+9FFF) found no others.
const readings = ['重庆', '沈阳', '藏文']

const compactRow = (row) =>
  typeof row[0] === 'number'
    ? row
    : row
        .map((group) =>
          group.every((x) => [...x].length === 1) ? group.join('') : group.map((x) => x + '\r').join('')
        )
        .join('\t')

function build() {
  const root = derive('en')
  const rootRows = root.rows.map((row) => JSON.stringify(compactRow(row)))
  const place = new Map(rootRows.map((row, i) => [row, i]))
  const data = {}
  for (const locale of Object.keys(languages)) {
    const { rows, ...rest } = derive(locale)
    // A language is a list of slices of the shared order and rows of its own.
    const order = []
    for (const row of rows) {
      const compact = compactRow(row),
        i = place.get(JSON.stringify(compact)),
        prior = order.at(-1)
      if (i !== undefined) {
        if (Array.isArray(prior) && prior[1] === i) prior[1]++
        else order.push([i, i + 1])
      } else if ([...compact].length === 1) {
        if (prior?.each) prior.each += compact
        else order.push({ each: compact })
      } else order.push(compact)
    }
    const entry = { order }
    for (const name of ['same', 'expand', 'doubled', 'long'])
      if (JSON.stringify(rest[name]) !== JSON.stringify(root[name])) entry[name] = rest[name]
    data[locale] = entry
  }
  const { same, expand, doubled, long } = root
  return {
    root: { rows: rootRows.map((row) => JSON.parse(row)), same, expand, doubled, long },
    languages: data
  }
}

export async function verify(seed = 1, rounds = 20000) {
  const { collationTable } = await import('../src/collation-plan.mjs')
  const random = (n) => (seed = (seed * 48271) % 2147483647) % n
  const report = {}
  for (const [locale, alphabet] of Object.entries(languages)) {
    const chars = [...alphabet]
    const rules = collationTable(locale)
    const compare = new Intl.Collator(locale).compare
    const word = () => {
      let s = ''
      for (let n = 1 + random(7); n > 0; n--) {
        const c = chars[random(chars.length)]
        s += random(5) ? c : [...c.toUpperCase()].length === 1 ? c.toUpperCase() : c
      }
      if (random(9) === 0)
        s += [' ', '-', "'", '’', ' 12', '.', '9'][random(7)] + chars[random(chars.length)]
      return s
    }
    let wrong = 0
    const examples = []
    for (let i = 0; i < rounds; i++) {
      const start = random(2) ? word() : ''
      const [x, y] = [start + word(), start + word()]
      const [a, b] = [collationKey(rules, x), collationKey(rules, y)]
      if ((a < b ? -1 : a > b ? 1 : 0) !== Math.sign(compare(x, y))) {
        wrong++
        if (examples.length < 3) examples.push(x + ' / ' + y)
      }
    }
    report[locale] = { wrong, examples }
  }
  return report
}

if (process.argv[1]?.endsWith('build-collation.mjs')) {
  if (process.argv[2] === '--verify') {
    const report = Object.entries(await verify(+(process.argv[3] ?? 1)))
    for (const [locale, { wrong, examples }] of report)
      if (wrong) console.log(locale.padEnd(8), wrong + ' of 20000 pairs differ', examples.join(' · '))
    console.log(report.filter(([, r]) => !r.wrong).length + ' of ' + report.length + ' languages match')
  } else {
    const data = build()
    const text =
      '// Generated by tools/build-collation.mjs from Unicode ' +
      process.versions.unicode +
      ' and CLDR ' +
      process.versions.cldr +
      '. Do not edit.\n' +
      '// prettier-ignore\nexport const root = ' +
      JSON.stringify(data.root) +
      '\n' +
      '// prettier-ignore\nexport const languages = {\n' +
      Object.entries(data.languages)
        .map(([k, v]) => JSON.stringify(k) + ':' + JSON.stringify(v))
        .join(',\n') +
      '\n}\n'
    writeFileSync(target, text)
    console.log(Object.keys(data.languages).length + ' languages, ' + Buffer.byteLength(text) + ' bytes')
  }
}
