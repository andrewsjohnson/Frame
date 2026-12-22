'use client'

import * as React from 'react'
import Studio, { type PaletteTabsProps } from './Studio.mjs'

// A plain controlled React input. The Frame action still owns the data.
export function PaletteSelect({ label, options, value, onChange }: PaletteTabsProps) {
  return (
    <label className="studio-select">
      {label}
      <select value={value} onChange={(e) => onChange(e.currentTarget.value)}>
        {options.map((name) => (
          <option key={name}>{name}</option>
        ))}
      </select>
    </label>
  )
}

const controls = { PaletteTabs: PaletteSelect }

export default function Host() {
  const [custom, setCustom] = React.useState(true)
  const [note, setNote] = React.useState('Print study')
  return (
    <main className="studio-page">
      <header>
        <strong>
          Frame <span>/ React</span>
        </strong>
        <label>
          <input type="checkbox" checked={custom} onChange={(e) => setCustom(e.currentTarget.checked)} />{' '}
          Use React select
        </label>
      </header>
      <Studio heading="Preset studio" components={custom ? controls : undefined}>
        <label className="studio-note">
          React caption
          <input
            value={note}
            placeholder="Name this study"
            maxLength={64}
            onChange={(e) => setNote(e.currentTarget.value)}
          />
        </label>
      </Studio>
      <footer>
        <p>Choose a palette, then change the control. Frame keeps the current palette and density.</p>
        <span>The caption comes from React and appears in the Frame footer slot.</span>
      </footer>
    </main>
  )
}
