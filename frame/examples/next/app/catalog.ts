import type { FramePreset } from './frame/Frame.client.mjs'

// Public demo data for offline use. A production host could use a database
// on the server and its own HTTP adapter for later browser searches.
const presets: readonly FramePreset[] = [
  { id: 2, title: 'Tidal glass', palette: 'Ocean', ink: '#66efcc', trails: 154 },
  { id: 5, title: 'Solar flare', palette: 'Ember', ink: '#ff986f', trails: 184 },
  { id: 11, title: 'Lunar bloom', palette: 'Iris', ink: '#b89aff', trails: 138 },
  { id: 19, title: 'Blue hour', palette: 'Ocean', ink: '#6eafff', trails: 172 },
  { id: 23, title: 'Copper light', palette: 'Ember', ink: '#ffc368', trails: 124 },
  { id: 8, title: 'Afterglow', palette: 'Iris', ink: '#ed99d5', trails: 166 }
]

export function search({ query }: { query: string }) {
  const text = query.trim().toLowerCase()
  return presets.filter((p) => (p.title + ' ' + p.palette).toLowerCase().includes(text))
}
