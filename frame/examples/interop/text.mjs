export function titleCase(text) {
  return text.toLowerCase().replace(/\b[a-z]/g, letter => letter.toUpperCase())
}
