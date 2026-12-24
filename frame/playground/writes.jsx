import React from 'react'
const phases = {
  optimistic: 'Pending',
  pending: 'Pending',
  confirmed: 'Confirmed',
  rejected: 'Rejected',
  rolledBack: 'Rolled back',
  ignored: 'Ignored',
  cancelled: 'Cancelled'
}
export default function Writes({ model, onHistory, travel }) {
  const lab = model.writes
  const mask = model.debug.maskHostValue
  const owner = [...model.debug.session.active.values()].find((x) => x.getSnapshot().name === 'Rename')
  const demo = owner && model.id === 'Rename'
  const waiting = lab.rows.filter((r) => r.finish).length
  const isPast = model.debug.history.index < model.debug.history.steps.length - 1
  return (
    <section className="writes-panel" aria-label="Server action controls">
      <div className="write-options">
        {demo && (
          <button
            className="race"
            disabled={lab.running || lab.readOnly || !!waiting}
            onClick={() => lab.race(owner)}
          >
            Run race
          </button>
        )}
        <label>
          <input
            type="checkbox"
            disabled={lab.running}
            checked={lab.hold}
            onChange={(e) => lab.change('hold', e.target.checked)}
          />
          Hold writes
        </label>
        <label>
          <input
            type="checkbox"
            disabled={lab.running}
            checked={lab.readOnly}
            onChange={(e) => lab.change('readOnly', e.target.checked)}
          />
          Read-only
        </label>
      </div>
      <div className="write-tip" role="status">
        {isPast
          ? 'Viewing a recorded state. This log shows the live catalog.'
          : lab.readOnly
            ? 'New writes will fail the permission check.'
            : mask(lab.message) ||
              (lab.hold
                ? 'Rename twice. Approve the newer write, then reject the older one.'
                : !lab.rows.length
                  ? 'Rename this preset or run two quick edits with the replies reversed.'
                  : waiting
                    ? 'The heading changes before the local catalog confirms the write.'
                    : 'Try a one-letter title to see validation and rollback.')}
        {!travel && !!lab.rows.length && !waiting && !lab.running && (
          <button className="revision" onClick={onHistory}>
            View history
          </button>
        )}
      </div>
      <div className="write-log" role="log" aria-label="Local catalog writes">
        {!lab.rows.length && (
          <div className="write-idle">
            <span>Local catalog</span>
            <code>catalog.rename</code>
          </div>
        )}
        {lab.rows.map((r) => (
          <div key={r.id} className="write-row" data-phase={r.phase}>
            <code>#{r.id}</code>
            <span className="write-value" title={mask(r.title)}>
              {mask(r.title)}
            </span>
            {r.finish && lab.hold && !lab.running ? (
              <div className="write-buttons">
                <button aria-label={'Approve write ' + r.id} onClick={() => r.finish(true)}>
                  Approve
                </button>
                <button aria-label={'Reject write ' + r.id} onClick={() => r.finish(false)}>
                  Reject
                </button>
              </div>
            ) : (
              <strong title={mask(r.error)}>
                {phases[r.phase]}
                {r.phase === 'ignored' && r.ok === false ? ' · late failure' : ''}
              </strong>
            )}
          </div>
        ))}
      </div>
    </section>
  )
}
