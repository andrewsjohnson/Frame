import React from 'react'

function describe(v, depth = 0) {
  if (Array.isArray(v)) {
    const names = v
      .slice(0, 6)
      .map((x) => x?.title ?? x?.name ?? x?.id ?? (depth ? '…' : describe(x, depth + 1)))
    return '[' + names.join(', ') + (v.length > 6 ? ', …' : '') + ']'
  }
  if (v?.tag && Array.isArray(v.values))
    return (
      v.tag + (v.values.length ? '(' + v.values.map((x) => describe(x, depth + 1)).join(', ') + ')' : '')
    )
  if (v && typeof v === 'object')
    return depth >= 2
      ? '…'
      : Object.entries(v)
          .slice(0, 4)
          .map(([k, x]) => k + ' ' + describe(x, depth + 1))
          .join(' · ')
  return String(v).slice(0, 120)
}
function Value({ value }) {
  const text = describe(value)
  return (
    <span className="change-value" title={text}>
      {/^#[A-Fa-f0-9]{6}$/.test(text) && <i style={{ background: text }} />}
      {text}
    </span>
  )
}
export default function Timeline({ model, onSeek, onCode, I, sourceMatches }) {
  const { steps, index, branch, branches, busy, limit } = model.debug.history
  const step = steps[index],
    max = steps.length - 1
  const line = step.at == null ? null : model.source.slice(0, step.at).split('\n').length
  function go(i) {
    if (i >= 0 && i <= max && !busy) onSeek(steps[i].id, branch)
  }
  const hint = busy
    ? 'Finish the pending write to move through history.'
    : index < max
      ? 'Change a value here to start a new branch.'
      : max === 0
        ? 'Use a control in the preview to record the first change.'
        : null
  return (
    <section className="timeline" aria-label="Time travel">
      <div className="transport">
        <button
          aria-label="Previous state"
          title="Previous state"
          disabled={busy || !index}
          onClick={() => go(index - 1)}
        >
          <I name="backstep" size={17} />
        </button>
        <button
          aria-label="Next state"
          title="Next state"
          disabled={busy || index === max}
          onClick={() => go(index + 1)}
        >
          <I name="step" size={17} />
        </button>
        <input
          type="range"
          min={0}
          max={max}
          step={1}
          value={index}
          disabled={!max || busy}
          aria-label="History position"
          aria-valuetext={'Step ' + index + ' of ' + max + ', ' + step.name}
          onChange={(e) => go(+e.target.value)}
          style={{ '--progress': (max ? (index / max) * 100 : 0) + '%' }}
        />
        <output>
          {index} / {max}
        </output>
        <button
          className="latest"
          title="Go to the end of this branch"
          disabled={busy || index === max}
          onClick={() => go(max)}
        >
          Latest
        </button>
      </div>
      <div className="event-row">
        <label className="event-select">
          <span className="event-summary">
            {step.component}
            <b>{step.name}</b>
          </span>
          <I name="down" size={14} />
          <select
            aria-label="Recorded state"
            disabled={!max || busy}
            value={index}
            onChange={(e) => go(+e.target.value)}
          >
            {steps.map((x, i) => (
              <option key={x.id} value={i}>
                {i} · {x.component} · {x.name}
              </option>
            ))}
          </select>
        </label>
        {line && sourceMatches && (
          <button
            className="to-code"
            onClick={() => onCode(step.at)}
            title="Go to the action or field declaration"
          >
            {model.fileLabel?.(step.at) ?? 'Line ' + line}
          </button>
        )}
        {branches.length > 1 && (
          <label className="event-select branch-select">
            <I name="branch" size={15} />
            {branches.find((x) => x.id === branch).name}
            <I name="down" size={14} />
            <select
              aria-label="History branch"
              value={branch}
              disabled={busy}
              onChange={(e) => {
                const next = branches.find((x) => x.id === +e.target.value)
                onSeek(next.tip, next.id)
              }}
            >
              {branches.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      <div className="changes" aria-live="polite">
        {step.changes.map((d) => (
          <div key={d.name} className="delta">
            <strong>{d.name}</strong>
            <Value value={d.before} />
            <span className="to">to</span>
            <Value value={d.after} />
          </div>
        ))}
        {step.mutation && (
          <div className="history-hint mutation-note">
            {step.mutation.phase === 'ignored'
              ? 'A later edit already owns this field. The reply left it unchanged.'
              : step.mutation.phase === 'optimistic'
                ? 'Proposed value shown while the write was pending.'
                : step.mutation.phase === 'confirmed'
                  ? 'The server accepted this edit.'
                  : step.mutation.error || 'Write sent.'}{' '}
            Rewind never resends a write.
          </div>
        )}
        {hint && <div className="history-hint">{hint}</div>}
        {model.async && !busy && (
          <div className="history-hint">Storage stays as written. History restores component state.</div>
        )}
      </div>
      <span className="sr">
        Up to {limit} states across all branches. Style edits keep history. Behavior changes start fresh.
      </span>
    </section>
  )
}
