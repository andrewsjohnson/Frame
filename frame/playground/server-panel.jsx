import React, { useMemo } from 'react'
import { splitProgram } from '../src/index.mjs'

export function ServerPanel({ model, sourceMatches, onCode, saveFile }) {
  const graph = useMemo(() => splitProgram(model.ir), [model.ir])
  const jump = (d) => {
    const at = model.source.indexOf(d.name, d.at)
    if (at >= 0) onCode(at, at + d.name.length)
  }
  return (
    <section className="server-panel" aria-label="Server and client dependencies">
      <div className="delivery-link">
        <span>The editor runs both sides locally.</span>
        <a href="Server.html" target="_blank" rel="noopener">
          Open prerendered sample
        </a>
      </div>
      {['server', 'client'].map((k) => {
        const side = graph[k]
        const entries = [...side.components, ...side.sources, ...side.functions]
        return (
          <div key={k} className="graph-row">
            <b>{k === 'server' ? 'Server' : 'Browser'}</b>
            <div>
              {entries.length ? (
                entries.map((d) => (
                  <button
                    key={d.name}
                    type="button"
                    title={'Show ' + d.name + ' in source'}
                    disabled={!sourceMatches}
                    onClick={() => jump(d)}
                  >
                    {d.mutation ? '↗ ' : ''}
                    {d.name}
                  </button>
                ))
              ) : (
                <span>No dependencies</span>
              )}
            </div>
          </div>
        )
      })}
      <div className="graph-footer">
        <span>Choose a name to jump to its declaration.</span>
        {graph.client.entry && (
          <button
            type="button"
            className="host-download"
            disabled={!sourceMatches}
            onClick={() =>
              saveFile(JSON.stringify(graph.client, null, 2) + '\n', 'Browser.json', 'application/json')
            }
          >
            Save browser IR
          </button>
        )}
      </div>
    </section>
  )
}
