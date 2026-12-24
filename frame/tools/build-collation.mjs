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
  ...range(0x591, 0x5f4), // Hebrew
  ...arabic,
  ...range(0x2010, 0x2027),
  ...range(0x20a0, 0x20bf),
  ...range(0xff01, 0xff5e) // Full-width forms
].filter(listed)
const narrow = range(0xff61, 0xff9f)
const extra = {
  cy: 'ẀẁẂẃẄẅỲỳ',
  ja: [...kana, ...narrow],
  vi: range(0x1ea0, 0x1ef9)
}
// Combining marks of the supported scripts. The runtime knows no others.
const markRanges = [
  [0x300, 0x34e],
  [0x350, 0x36f],
  [0x591, 0x5c7], // Hebrew points
  [0x610, 0x61a],
  [0x64b, 0x65f], // Arabic vowel signs
  [0x670, 0x670],
  [0x6d6, 0x6ed],
  [0x3099, 0x309a] // Japanese voicing
]
const marks = markRanges.flatMap(([from, to]) => range(from, to)).filter((c) => /^\p{Mn}$/u.test(c))
// Letters that Unicode defines as a base letter and marks. This is recorded
// once, from the Unicode version named in the data file.
const composedRanges = [
  [0xc0, 0x24f],
  [0x340, 0x52f],
  [0x622, 0x6d3],
  [0x1e00, 0x1fff],
  [0x3040, 0x30ff],
  [0xfb1d, 0xfb4e]
]
function composition() {
  const groups = new Map()
  for (const [from, to] of composedRanges)
    for (const char of range(from, to)) {
      const [base, ...rest] = char.normalize('NFD')
      if (base === char || !rest.every((mark) => marks.includes(mark))) continue
      const group = rest.sort().join('')
      groups.set(group, (groups.get(group) ?? '') + base + char)
    }
  return [...groups].map(([group, pairs]) => group + '\t' + pairs).join('\n')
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

// Languages that Unicode sorts by its root order, which this Node lists
// under no name of their own. They are derived from English, which uses it.
const rootOrder = ['eu']
function collator(locale, options) {
  const known = Intl.Collator.supportedLocalesOf([locale]).length > 0
  if (!known && !rootOrder.includes(locale)) throw Error('This Node has no sort rules for ' + locale)
  const made = new Intl.Collator(known ? locale : 'en', options)
  const resolved = made.resolvedOptions().locale
  if (resolved.split('-')[0] !== (known ? locale.split('-')[0] : 'en'))
    throw Error('Asked for ' + locale + ' and got ' + resolved)
  return made
}

function derive(locale) {
  const alphabets = [...shared, ...(extra[locale] ?? '')]
  const make = (sensitivity) => collator(locale, { sensitivity }).compare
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
  // A doubled pair keeps the case of each half.
  const doubled = {},
    cased = make('case')
  for (const pair of [...pairs, ...merged])
    for (const form of caseForms(pair[0] + pair)) {
      if (base(form, pair + pair) !== 0) continue
      const halves = caseForms(pair).filter((half) => base(half, pair) === 0)
      for (const first of halves)
        for (const second of halves)
          if (cased(form, first + second) === 0) doubled[form] ??= first + '\r' + second
    }

  // Single characters that sort as two, such as æ in English.
  const expand = {}
  for (const c of alphabets.filter((c) => c > '~' && /\p{Script=Latin}/u.test(c))) {
    if (!/\p{L}/u.test(c) || ascii.some((a) => base(a, c) === 0)) continue
    for (const x of ascii)
      for (const y of ascii)
        if (base(c, x + y) === 0 && !pairs.includes(x + y))
          expand[c] ??= caseForms(x + y).find((form) => cased(c, form) === 0) ?? x + y
  }
  const weighted = arabic.filter((c) => /\p{L}/u.test(c) && base(c, '') !== 0)
  // \r marks a letter that is exactly its two parts. \n marks one that comes
  // just after them, such as Arabic آ after ءا.
  for (const c of weighted) {
    const twins = weighted
      .flatMap((x) => weighted.map((y) => x + y))
      .filter((pair) => !pair.includes(c) && base(c, pair) === 0)
      .sort(full)
    if (!twins.length) continue
    const exact = twins.find((pair) => full(c, pair) === 0)
    const below = twins.filter((pair) => full(pair, c) < 0).at(-1)
    if (!exact && !below) throw Error('No place for ' + c + ' in ' + locale)
    expand[c] = exact ? '\r' + exact : '\n' + below
  }
  // The long vowel mark repeats the vowel before it.
  const long = {}
  for (const k of extra[locale]?.includes('ｶ') ? [...kana, ...narrow] : [])
    for (const vowel of 'アイウエオ') if (accent(k + 'ー', k + vowel) === 0) long[k] ??= vowel

  // Narrow kana with a voicing mark is one letter.
  const voiced = []
  if (extra[locale]?.includes('ｶ'))
    for (const k of narrow)
      for (const mark of 'ﾞﾟ')
        if (kana.some((wide) => base(k + mark, wide) === 0 && base(k, wide) !== 0)) voiced.push(k + mark)
  // Marks, in the order of their weight on a letter.
  // Use letters that no language joins with a mark into another letter.
  const carrier = locale === 'he' ? 'א' : ['ar', 'fa', 'ur'].includes(locale) ? 'ب' : 'p'
  const ranked = [...marks].sort((x, y) => full(carrier + x, carrier + y) || (x < y ? -1 : 1))
  const items = [
    ...voiced,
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
  return { rows, same, expand, doubled, long, marks: ranked.join('') }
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
    for (const name of ['same', 'expand', 'doubled', 'long', 'marks'])
      if (JSON.stringify(rest[name]) !== JSON.stringify(root[name])) entry[name] = rest[name]
    data[locale] = entry
  }
  const { same, expand, doubled, long, marks } = root
  return {
    root: {
      rows: rootRows.map((row) => JSON.parse(row)),
      same,
      expand,
      doubled,
      long,
      marks,
      compose: composition()
    },
    languages: data
  }
}

// Text that has gone wrong before, or that random words rarely contain.
const targeted = {
  ar: 'أحمد احمد آدم إبراهيم مُحَمَّد محمد مَحمد علي على آ إئ اا أ ءء أء',
  cs: 'Hradec Cvikov Ivančice Čáslav Cheb Chrudim chata CHATA Chata cHata cena',
  da: 'Zoo Aarhus Østerbro Ærø Ålborg Aalborg Odense AAlborg aalborg',
  de: 'Zürich Strasse Müller Apfel Mueller Äpfel Straße Muller STRASSE STRAẞE',
  el: 'ά α\u0301 α ἀ ᾳ β Άννα Αθήνα Ωμέγα ώρα',
  en: "Ａ A a ａ b Æ AE ae æ Ae ß ss SS ẞ co\u00adop coop e\u0301 é e ê\u0323 ệ ễ ḥa hä ha hb Ǆ dz O'Neil Oneil résumé resume Resume",
  es: 'Oviedo Nunez Ñuñoa Nuñez llama luz chico cine n\u0303u ñu',
  fa: 'می\u200cخواهم میخواهم میز کتاب كتاب',
  he: 'אָ אב א אַב אבא ב בָּ בַּ בּ שׁ שׂ ש שָׁלוֹם שלום',
  hu: 'CCS Ccs ccs cscs Cscs CsCs CSCS cCs ccS ddzs dzsdzs Ddzs ggy gygy meggy menny',
  ja: 'カ ｶ キ ｷ ク ｸ ガ ｶﾞ か が ｶｰ カー かあ ﾊﾟ パ ぱ は スーパー すし サービス ｻｰﾋﾞｽ 東京 大阪',
  ko: '\u1100\u1161 가 \u1100\u1161\u11a8 각 나 서울 부산',
  sv: 'a\u030a å z ä a\u0308 ö Åsa Östen Ärlig Zorn',
  tr: 'ılık ilik İzmir Iğdır çay cam şeker su I\u0307zmir',
  vi: 'e\u0302\u0323 ệ ê ế ề e ăn an ân đi da ơn on ôn',
  zh: '天津 重庆 北京 上海 abc 广州 沈阳 深圳'
}
// Accepted differences. Random words leave these two patterns out, and each
// pair here must still differ, so that a fix removes its entry.
const accepted = [
  ['tr', 'ı\u0308', 'Ï', 'A mark on dotless ı, which Turkish does not write, loses its case'],
  [
    'hu',
    'o\u0301\u0308z',
    'o\u0308\u0301a',
    'Two marks of one kind are read in a fixed order, not as typed'
  ]
]

const lowerOf = (c) => ([...c.toLowerCase()].length === 1 ? c.toLowerCase() : c)
const upperOf = (c) => ([...c.toUpperCase()].length === 1 ? c.toUpperCase() : c)
export async function verify(seed = 1, rounds = 20000) {
  const data = await import(target)
  const { collationTable } = await import('../src/collation-plan.mjs')
  if (data.unicode !== process.versions.unicode || data.cldr !== process.versions.cldr)
    throw Error(
      'The tables are from Unicode ' +
        data.unicode +
        ' and CLDR ' +
        data.cldr +
        '. This Node has ' +
        process.versions.unicode +
        ' and ' +
        process.versions.cldr +
        ', so it cannot check them.'
    )
  const random = (n) => (seed = (seed * 48271) % 2147483647) % n
  const report = {}
  for (const [locale, alphabet] of Object.entries(languages)) {
    const chars = [...alphabet]
    const rules = collationTable(locale)
    const compare = collator(locale).compare
    const key = (text) => collationKey(rules, text)
    const ours = (x, y) => (key(x) < key(y) ? -1 : key(x) > key(y) ? 1 : 0)
    // Marks that each script really takes.
    const marksFor = (c) =>
      /[a-zA-Z]/.test(c)
        ? '\u0301\u0308\u0323\u030c'
        : /[\u05d0-\u05ea]/.test(c)
          ? '\u05b7\u05b8\u05bc\u05b4\u05c1\u05c2'
          : /[\u0621-\u06d3]/.test(c)
            ? '\u064e\u064f\u0650\u0651\u0652'
            : /[\u3041-\u30fa]/.test(c)
              ? '\u3099\u309a'
              : ''
    const word = () => {
      let s = ''
      for (let n = 1 + random(7); n > 0; n--) {
        let c = chars[random(chars.length)]
        if (random(3) === 0) c = upperOf(c)
        // Full-width forms, separate marks and invisible characters.
        if (random(12) === 0 && c >= '!' && c <= '~') c = String.fromCharCode(c.charCodeAt(0) + 0xfee0)
        if (random(6) === 0) c = c.normalize('NFD')
        if (c.length > 2) c = c.normalize('NFC')
        s += c
        const extras = marksFor(c)
        if (random(10) === 0 && extras && c.normalize('NFD').length === 1)
          s += extras[random(extras.length)]
        if (random(40) === 0) s += ['\u200c', '\u00ad', '\u200d'][random(3)]
      }
      if (random(9) === 0)
        s += [' ', '-', "'", '’', ' 12', '.', '9'][random(7)] + chars[random(chars.length)]
      return s
    }
    let wrong = 0
    const examples = []
    const differ = (x, y) => {
      if (ours(x, y) === Math.sign(compare(x, y))) return
      wrong++
      if (examples.length < 3) examples.push(JSON.stringify(x) + ' / ' + JSON.stringify(y))
    }
    for (let i = 0; i < rounds; i++) {
      const start = random(2) ? word() : ''
      // Half of the pairs differ only in case, accents or width.
      const first = start + word()
      const second = random(2)
        ? start + word()
        : [...first].map((c) => (random(3) ? c : random(2) ? upperOf(c) : lowerOf(c))).join('')
      differ(first, second)
    }
    const words = (targeted[locale] ?? '').split(' ').filter(Boolean)
    for (const x of words) for (const y of words) differ(x, y)
    report[locale] = { wrong, examples }
    for (const [language, x, y, reason] of accepted)
      if (language === locale && ours(x, y) === Math.sign(compare(x, y)))
        throw Error('No longer differs, so remove it from the accepted list: ' + reason)
  }
  return report
}

if (process.argv[1]?.endsWith('build-collation.mjs')) {
  if (process.argv[2] === '--verify') {
    const report = Object.entries(await verify(+(process.argv[3] ?? 1)))
    for (const [locale, { wrong, examples }] of report)
      if (wrong) console.log(locale.padEnd(8), wrong + ' pairs differ', examples.join(' · '))
    for (const [locale, , , reason] of accepted) console.log('accepted', locale + ':', reason)
    if (report.some(([, r]) => r.wrong)) process.exitCode = 1
    console.log(report.filter(([, r]) => !r.wrong).length + ' of ' + report.length + ' languages match')
  } else {
    const data = build()
    const text =
      '// Generated by tools/build-collation.mjs from Unicode ' +
      process.versions.unicode +
      ' and CLDR ' +
      process.versions.cldr +
      '. Do not edit.\n' +
      'export const unicode = ' +
      JSON.stringify(process.versions.unicode) +
      '\n' +
      'export const cldr = ' +
      JSON.stringify(process.versions.cldr) +
      '\n' +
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
