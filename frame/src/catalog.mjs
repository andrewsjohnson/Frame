// Sample host adapter. No part of the type checker or scheduler depends on it.
const presetCatalog = [
  { id: 2, title: 'Tidal glass', palette: 'Ocean', ink: '#66efcc', trails: 154 },
  { id: 5, title: 'Solar flare', palette: 'Ember', ink: '#ff986f', trails: 184 },
  { id: 11, title: 'Lunar bloom', palette: 'Iris', ink: '#b89aff', trails: 138 },
  { id: 19, title: 'Blue hour', palette: 'Ocean', ink: '#6eafff', trails: 172 },
  { id: 23, title: 'Copper light', palette: 'Ember', ink: '#ffc368', trails: 124 },
  { id: 8, title: 'Afterglow', palette: 'Iris', ink: '#ed99d5', trails: 166 }
]
export function findPresets({ query }) {
  const term = String(query ?? '')
    .trim()
    .toLowerCase()
  return presetCatalog
    .filter((p) => (p.title + ' ' + p.palette).toLowerCase().includes(term))
    .map((p) => ({ ...p }))
}
export function searchPresets(args, { signal }) {
  return new Promise((resolve, reject) => {
    const stop = () => {
      clearTimeout(timer)
      reject(Error('Search cancelled'))
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', stop)
      resolve(findPresets(args))
    }, 480)
    if (signal.aborted) stop()
    else signal.addEventListener('abort', stop, { once: true })
  })
}
