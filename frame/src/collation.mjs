// Language-aware order that never consults the host. The compiler embeds the
// table a program names, so a server and every browser give the same answer.
// Nothing here may call normalize, toLowerCase, localeCompare or Intl. Those
// follow the Unicode version of whatever runs them.

// A table lists characters in order. Text holds one row per letter, a tab
// before each accented form and case forms side by side. When some forms have
// two letters, a return ends each form. { each } gives every character its own
// row, and a pair of numbers does the same for a range of code points.
// same: characters with one weight, such as は and ハ.
// expand: one character that sorts as two. doubled: Hungarian ccs is cs, cs.
// marks: combining marks, in order. compose: a line per group of marks, then
// pairs of a base letter and the single character that the two form.
const collationIndexes = new WeakMap()
function collationIndex(table) {
  let index = collationIndexes.get(table)
  if (index) return index
  const weights = new Map(),
    ranges = [],
    marks = new Map(),
    compose = new Map(),
    parts = new Map()
  let primary = 1,
    longest = 1
  for (const part of table.order) {
    if (part.each) for (const char of part.each) weights.set(char, [primary++, 0, 1])
    else if (typeof part !== 'string') {
      ranges.push([...part, primary])
      primary += part[1] - part[0] + 1
    } else
      for (const row of part.split('\n')) {
        row.split('\t').forEach((group, accent) => {
          const forms = group.includes('\r') ? group.split('\r').slice(0, -1) : [...group]
          forms.forEach((form, variant) => {
            weights.set(form, [primary, accent, variant + 1])
            longest = Math.max(longest, form.length)
          })
        })
        primary++
      }
  }
  for (const [item, other] of Object.entries(table.same)) weights.set(item, weights.get(other))
  for (const item of Object.keys(table.doubled)) longest = Math.max(longest, item.length)
  ;[...table.marks].forEach((mark, rank) => marks.set(mark, rank))
  for (const line of table.compose.split('\n')) {
    const [group, pairs] = line.split('\t')
    const chars = [...pairs]
    for (let i = 0; i < chars.length; i += 2) {
      if (group) compose.set(chars[i] + group, chars[i + 1])
      parts.set(chars[i + 1], [chars[i], group])
    }
  }
  // The accent that each group of marks has on each letter.
  // rowAccents lists, for each letter, its accents that are a single mark.
  const accentOf = new Map(),
    rowAccents = new Map()
  for (const [whole, [base, group]] of parts) {
    const weight = weights.get(whole)
    if (!group || !weight || weights.get(base)?.[0] !== weight[0]) continue
    accentOf.set(String.fromCharCode(weight[0]) + group, weight[1])
    if (group.length > 1 || !weight[1]) continue
    if (!rowAccents.has(weight[0])) rowAccents.set(weight[0], [])
    rowAccents.get(weight[0]).push([marks.get(group), weight[1]])
  }
  for (const row of rowAccents.values()) row.sort((a, b) => a[0] - b[0])
  collationIndexes.set(
    table,
    (index = { weights, ranges, longest, marks, compose, parts, accentOf, rowAccents })
  )
  return index
}

// Letters that sort as two, and marks without a row of their own, follow every
// accented form in the table.
const joinedAccent = 4000
// Invisible characters, such as a soft hyphen or a zero-width joiner.
const collationIgnores = (point) =>
  point < 0x20 ||
  (point >= 0x7f && point <= 0x9f) ||
  point === 0xad ||
  point === 0x34f ||
  point === 0x61c ||
  (point >= 0x200b && point <= 0x200f) ||
  (point >= 0x2060 && point <= 0x2064) ||
  (point >= 0xfe00 && point <= 0xfe0f) ||
  point === 0xfeff

// Read text as letters, each with the marks that the table has no form for.
// é and e followed by ́ read the same, so they get the same key.
function collationLetters(table, index, text) {
  const { weights, marks, compose, parts } = index
  const known = (whole) =>
    whole !== undefined && (weights.has(whole) || Object.hasOwn(table.expand, whole))
  const place = (whole) => weights.get(whole)?.[0]
  const read = []
  // An invisible character keeps the letters around it apart.
  let apart = false
  for (let i = 0; i < text.length;) {
    let point = text.codePointAt(i)
    i += point > 0xffff ? 2 : 1
    if (collationIgnores(point)) {
      apart = true
      continue
    }
    // Korean letters typed one by one form the same syllable everywhere.
    const vowel = text.charCodeAt(i) - 0x1161
    if (point >= 0x1100 && point <= 0x1112 && vowel >= 0 && vowel <= 20) {
      const tail = text.charCodeAt(++i) - 0x11a7
      if (tail > 0 && tail <= 27) i++
      point = 0xac00 + ((point - 0x1100) * 21 + vowel) * 28 + (tail > 0 && tail <= 27 ? tail : 0)
    }
    const char = String.fromCodePoint(point)
    if (marks.has(char)) {
      // A mark with no letter before it.
      read.push({ char: '', loose: [char], apart })
      apart = false
      continue
    }
    // Take the letter apart and gather the marks typed after it.
    const [base, joined] = parts.get(char) ?? [char, '']
    const typed = [...joined]
    const start = apart
    apart = false
    while (i < text.length && (marks.has(text[i]) || collationIgnores(text.charCodeAt(i))))
      if (marks.has(text[i++])) typed.push(text[i - 1])
      else apart = true
    const all = typed.sort().slice()
    // First join a mark that makes a letter of its own, such as Swedish ö.
    // Then join marks that make an accented form of that letter.
    let used = [],
      whole = base
    for (const letter of [true, false])
      for (const mark of typed.splice(0)) {
        const group = [...used, mark].sort()
        const next = compose.get(base + group.join(''))
        if (known(next) && (!letter || place(next) !== place(base))) {
          used = group
          whole = next
        } else typed.push(mark)
      }
    read.push({ char: whole, loose: typed.sort(), joined: used.length > 0, base, all, apart: start })
  }
  return read
}

// Turn text into a key that plain string comparison puts in order. Letters
// decide first, then accents, then case.
export function collationKey(table, text) {
  const code = String.fromCharCode
  const index = collationIndex(table)
  const { weights, ranges, longest, marks, accentOf, rowAccents } = index
  let letters = '',
    accents = '',
    cases = ''
  // Each level leaves room for one step between neighbors.
  const add = ([primary, accent, variant], caseStep = 0, accentStep = 0) => {
    letters += code(primary)
    accents += code(accent * 2 + 1 + accentStep)
    cases += code(variant * 2 + 1 + caseStep)
  }
  const addMark = (mark) => (accents += code((joinedAccent + 1 + marks.get(mark)) * 2))
  const read = collationLetters(table, index, text)
  for (let n = 0; n < read.length; n++) {
    // Several letters can share one place, such as Czech ch. Take the longest.
    // The last of them may carry marks, which then apply to the whole.
    let several = read[n].char,
      found
    for (let m = n + 1; m < read.length && several.length < longest; m++) {
      const { char, base, all, apart } = read[m]
      if (apart || read[m - 1].loose.length || !char) break
      const has = (form) => Object.hasOwn(table.doubled, form) || weights.has(form)
      if (has(several + char)) found = { char: several + char, loose: read[m].loose, last: m }
      else if (base !== char && has(several + base))
        found = { char: several + base, loose: all, last: m }
      several += char
    }
    const { char, loose, joined } = found ?? read[n]
    const before = read[n - 1]?.char.at(-1)
    if (found) n = found.last
    const lengthens = char === 'ー' || char === 'ｰ'
    // A letter that takes a mark the table lists on another form of the same
    // letter gets that form's accent, as dotless ı with ́ does from Í.
    const listed =
      !joined && !found && loose.length
        ? accentOf.get(code(weights.get(char)?.[0] ?? 0) + loose.join(''))
        : undefined
    if (!char) {
      // Only marks.
    } else if (Object.hasOwn(table.doubled, char)) {
      // A doubled pair follows the same two pairs written in full.
      const [first, second] = table.doubled[char].split('\r')
      add(weights.get(first), 1)
      add(weights.get(second))
    } else if (lengthens && before !== undefined && Object.hasOwn(table.long, before)) {
      // A long vowel mark repeats the vowel of the kana before it.
      const [primary, accent] = weights.get(table.long[before])
      add([primary, accent, 0], char === 'ー' ? 1 : 0)
    } else if (Object.hasOwn(table.expand, char)) {
      // A return marks a letter that is exactly its two parts. A new line
      // marks one that comes just after them. Any other follows every accent.
      const kind = table.expand[char][0]
      const exact = kind === '\r',
        after = kind === '\n'
      const pieces = [...table.expand[char].slice(exact || after ? 1 : 0)]
      pieces.forEach((part, at) => {
        const [primary, accent, variant] = weights.get(part)
        const step = after && at === pieces.length - 1 ? 1 : 0
        add([primary, at || exact || after ? accent : joinedAccent, variant], 0, step)
      })
    } else if (listed !== undefined) {
      const [primary, , variant] = weights.get(char)
      add([primary, listed, variant])
      continue
    } else if (weights.has(char)) {
      const [primary, accent, variant] = weights.get(char)
      if (accent || !loose.length) add([primary, accent, variant])
      else {
        // A mark that the table does not list for this letter goes before
        // the first listed accent whose mark weighs more.
        const rank = marks.get(loose[0])
        const next = rowAccents.get(primary)?.find(([other]) => other > rank)
        letters += code(primary)
        accents += code(next ? next[1] * 2 : joinedAccent * 2)
        cases += code(variant * 2 + 1)
      }
    } else {
      const point = char.codePointAt(0)
      const range = ranges.find(([from, to]) => from <= point && point <= to)
      if (range) add([range[2] + point - range[0], 0, 1])
      // Anything else follows every known character, by code point.
      else {
        letters += '\uffff' + code(point >> 16) + code(point & 0xffff)
        accents += '\u0001'
        cases += '\u0001'
      }
    }
    loose.forEach(addMark)
  }
  return letters + '\0' + accents + '\0' + cases
}
