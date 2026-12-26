// The digits of a number as people write them, from the shortest text that
// reads back as the same number. Exponents are spelled out.
function digitsOf(x, shift) {
  const [mantissa, power = '0'] = String(x).split('e')
  const [whole, part = ''] = mantissa.split('.')
  const at = whole.length + +power + shift
  let digits = whole + part
  if (at <= 0) return ['0', '0'.repeat(-at) + digits]
  if (at >= digits.length) digits += '0'.repeat(at - digits.length)
  return [digits.slice(0, at).replace(/^0+(?=\d)/, ''), digits.slice(at)]
}

// Write a number with a language's grouping, point and signs. Halves round
// away from zero, and a value that rounds to zero carries no minus sign.
export function numberText(value, format) {
  let [whole, part] = digitsOf(Math.abs(value), format.percent ? 2 : 0)
  const places = format.decimals
  if (part.length > places) {
    const up = part[places] >= '5'
    let digits = (whole + part.slice(0, places)).split('')
    for (let i = digits.length - 1; up && i >= 0; i--) {
      if (digits[i] !== '9') {
        digits[i] = String(+digits[i] + 1)
        break
      }
      digits[i] = '0'
      if (i === 0) digits.unshift('1')
    }
    digits = digits.join('')
    whole = digits.slice(0, digits.length - places)
    part = digits.slice(digits.length - places)
  } else part = part.padEnd(places, '0')
  const [last, rest] = format.sizes
  let text = whole
  if (format.group && whole.length >= last + format.least) {
    text = whole.slice(-last)
    for (let end = whole.length - last; end > 0; end -= rest)
      text = whole.slice(Math.max(0, end - rest), end) + format.group + text
  }
  if (places) text += format.point + part
  const [before, after] = value < 0 && /[1-9]/.test(whole + part) ? format.minus : format.plus
  return before + text + after
}
