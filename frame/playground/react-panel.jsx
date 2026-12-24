import React, { useMemo } from 'react'
import { emitDeclarations, hostRequirements, hasDefaultHost } from '../src/index.mjs'

// A second implementation of the same props contract. The selection lives
// in Frame so replacing the host implementation does not replace the app.
function PaletteSelect({ label, options, value, onChange }) {
  return (
    <label className="host-select">
      {label}
      <select value={value} onChange={(e) => onChange(e.currentTarget.value)}>
        {options.map((name, i) => (
          <option key={i}>{name}</option>
        ))}
      </select>
    </label>
  )
}
export const customControls = { PaletteTabs: PaletteSelect }

export function ReactPanel({ model, onCode, sourceMatches, custom, setCustom, saveFile }) {
  const { ir } = model
  const hosts = useMemo(() => hostRequirements(ir), [ir])
  const app = ir.components.find((c) => c.name === ir.entry)
  const picker = hosts.find(hasDefaultHost)
  const declarations = useMemo(() => {
    try {
      return { text: emitDeclarations(ir) }
    } catch (e) {
      return { error: e.message }
    }
  }, [ir])
  function show(d) {
    const at = model.source.indexOf(d.hostName ?? d.name, d.at)
    if (at !== -1) onCode(at, at + (d.hostName ?? d.name).length)
  }
  const state = model.debug.inspectSnapshot(model.m.getSnapshot()).state
  const choices = [
    ['Swatches', false],
    ['Select', true]
  ]
  const filename = ir.entry + '.d.mts'
  return (
    <section aria-label="React integration" className="host-panel">
      {picker && (
        <div className="host-setting">
          <button
            className="host-jump"
            disabled={!sourceMatches}
            title="Show React declaration"
            onClick={() => show(picker)}
          >
            PaletteTabs
          </button>
          <div className="host-switch" role="group" aria-label="React control">
            {choices.map(([label, val]) => (
              <button key={label} aria-pressed={custom === val} onClick={() => setCustom(val)}>
                {label}
              </button>
            ))}
          </div>
        </div>
      )}
      {picker && (
        <div className="host-description">
          {typeof state.palette === 'string' && <code>value="{state.palette}"</code>}
          <span>Swap the React control while Frame keeps your edits.</span>
        </div>
      )}
      {declarations.error ? (
        <p>{declarations.error}</p>
      ) : (
        <>
          <div className="host-setting">
            <details>
              <summary>TypeScript props</summary>
              <pre>{declarations.text.split('export type FrameColor')[0].trim()}</pre>
            </details>
            <button
              className="host-download"
              disabled={!sourceMatches}
              onClick={() => saveFile(declarations.text, filename, 'text/plain;charset=utf-8')}
            >
              Save {filename}
            </button>
          </div>
          {app.params.some((p) => p.type.startsWith('View')) && (
            <details>
              <summary>React usage</summary>
              <pre>
                {'import ' +
                  ir.entry +
                  ' from "./' +
                  ir.entry +
                  '.mjs"\n\n<' +
                  ir.entry +
                  app.params
                    .filter((p) => !p.init && p.type !== 'View?' && p.name !== 'children')
                    .map((p) => ' ' + p.name + '={' + p.name + '}')
                    .join('') +
                  (app.params.some((p) => p.name === 'children' && p.type.startsWith('View'))
                    ? '>\n  <small>Made in React</small>\n</' + ir.entry + '>'
                    : ' />')}
              </pre>
            </details>
          )}
        </>
      )}
    </section>
  )
}
