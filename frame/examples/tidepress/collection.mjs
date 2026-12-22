// Only public print parameters are kept in the demo. Validate stored copies too.
export const palettes = {
  Pacific: ['#f5e6c7', '#f05736', '#a7c6b4', '#53a3a3', '#217c83', '#15516a', '#102e49'],
  Mesa: ['#f4d7ac', '#df4131', '#eaaa64', '#e57b3f', '#c14d2b', '#953837', '#4a2030'],
  Grove: ['#ede7bd', '#ed9d23', '#bfd497', '#7fa671', '#487e62', '#1c5a51', '#133c3a'],
  Iris: ['#e8dbdc', '#f07870', '#c9b4c4', '#a495c2', '#776faf', '#464884', '#27274a'],
  Dusk: ['#f7d2b5', '#e75538', '#db9c86', '#b96d61', '#685169', '#3c435b', '#182d40'],
  Ink: ['#e8e8df', '#424c4e', '#caccbe', '#9ca29b', '#687374', '#454e52', '#222d32']
}
export const firstEdition = [
  [1, 'High tide', 'Pacific', 92, 59, 19],
  [2, 'Red canyon', 'Mesa', 77, 74, 78],
  [3, 'Valley mist', 'Grove', 105, 47, 131],
  [4, 'Night bloom', 'Iris', 68, 82, 45],
  [5, 'Last light', 'Dusk', 99, 36, 354],
  [6, 'North shore', 'Ink', 118, 67, 249]
].map(([id, title, palette, density, swell, seed]) => ({ id, title, palette, density, swell, seed }))
export function problem(item) {
  const int = (n, lo, hi) => Number.isInteger(n) && n >= lo && n <= hi
  if (
    !item ||
    !int(item.id, 1, firstEdition.length) ||
    !int(item.seed, 0, 996) ||
    !int(item.density, 24, 144) ||
    !int(item.swell, 10, 90) ||
    typeof item.palette !== 'string' ||
    !Object.hasOwn(palettes, item.palette)
  )
    return { tag: 'WriteFailed', values: [] }
  if (
    typeof item.title !== 'string' ||
    Array.from(item.title.trim()).length < 2 ||
    Array.from(item.title).length > 36 ||
    /[\u0000-\u001f\u007f]/.test(item.title)
  )
    return { tag: 'InvalidTitle', values: ['Use 2–36 characters for the title.'] }
}
export function readEdition(raw) {
  if (!raw) return firstEdition
  const parsed = JSON.parse(raw)
  if (
    !Array.isArray(parsed) ||
    parsed.length !== firstEdition.length ||
    parsed.some((p, i) => problem(p) || p.id !== i + 1)
  )
    throw Error('Invalid collection')
  return parsed.map(({ id, title, palette, density, swell, seed }) => ({
    id,
    title,
    palette,
    density,
    swell,
    seed
  }))
}
export function update(edition, item) {
  if (problem(item)) throw Error('Invalid print')
  return edition.map((p) => (p.id === item.id ? item : p))
}
export function find(edition, query) {
  const term = query.toLowerCase().trim()
  return edition.filter((p) => (p.title + ' ' + p.palette).toLowerCase().includes(term))
}
