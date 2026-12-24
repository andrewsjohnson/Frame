// Language-aware order that never consults the host. The compiler embeds the
// table a program names, so a server and every browser give the same answer.

// A table lists characters in order. Text holds one row per letter, a tab
// before each accented form and case forms side by side. When some forms have
// two letters, a return ends each form. { each } gives every character its own
// row, and a pair of numbers does the same for a range of code points.
// same: characters with one weight, such as は and ハ.
// expand: one character that sorts as two. doubled: Hungarian ccs is cs, cs.
const collationIndexes = new WeakMap()
function collationIndex(table) {
  let index = collationIndexes.get(table)
  if (index) return index
  const weights = new Map(),
    ranges = []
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
  collationIndexes.set(table, (index = { weights, ranges, longest }))
  return index
}

// Letters that sort as two follow every accented form of the first.
const joinedAccent = 4000

// Turn text into a key that plain string comparison puts in order. Letters
// decide first, then accents, then case.
export function collationKey(table, input) {
  const code = String.fromCharCode
  const { weights, ranges, longest } = collationIndex(table)
  const text = input.normalize('NFC')
  let letters = '',
    accents = '',
    cases = ''
  const add = ([primary, accent, variant]) => {
    letters += code(primary)
    accents += code(accent + 1)
    cases += code(variant + 1)
  }
  for (let i = 0; i < text.length;) {
    let found = 0
    for (let size = Math.min(longest, text.length - i); size > 1 && !found; size--) {
      const part = text.slice(i, i + size)
      if (Object.hasOwn(table.doubled, part)) {
        add(weights.get(table.doubled[part]))
        add(weights.get(table.doubled[part]))
      } else if (weights.has(part)) add(weights.get(part))
      else continue
      found = size
    }
    if (found) {
      i += found
      continue
    }
    const char = String.fromCodePoint(text.codePointAt(i))
    const previous = text[i - 1]
    i += char.length
    if (char === 'ー' && Object.hasOwn(table.long, previous ?? '')) {
      const [primary, accent] = weights.get(table.long[previous])
      add([primary, accent, 0])
    } else if (Object.hasOwn(table.expand, char)) {
      const upper = Number(char !== char.toLowerCase())
      ;[...table.expand[char]].forEach((part, n) => {
        const [primary, accent, variant] = weights.get(part)
        add([primary, n ? accent : joinedAccent, variant + upper])
      })
    } else if (weights.has(char)) add(weights.get(char))
    else {
      const point = char.codePointAt(0)
      const range = ranges.find(([from, to]) => from <= point && point <= to)
      // A rare accented letter belongs with its base letter. Both of these
      // decompositions are fixed by Unicode for every assigned character.
      const [base, mark] = char.normalize('NFD')
      if (range) add([range[2] + point - range[0], 0, 1])
      else if (mark && weights.has(base)) {
        const [primary, accent, variant] = weights.get(base)
        add([primary, joinedAccent + accent + mark.codePointAt(0), variant])
      } else if (point >= 0x300 && point < 0x370) accents += code(joinedAccent + point)
      // Anything else follows every known character, by code point.
      else {
        letters += '\uffff' + code(point >> 16) + code(point & 0xffff)
        accents += '\u0001'
        cases += '\u0001'
      }
    }
  }
  return letters + '\0' + accents + '\0' + cases
}
