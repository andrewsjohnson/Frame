import React from 'react'
import { findPresets, searchPresets } from '../src/index.mjs'

// This is a controllable local provider. The same runtime accepts a real
// HTTP adapter. Only a manually held reply deliberately ignores abort.
export function requestLab(refresh, writes) {
  let serial = 0,
    closed = false,
    scheduled = false
  const update = () => {
    if (closed || scheduled) return
    scheduled = true
    queueMicrotask(() => {
      scheduled = false
      if (!closed) refresh()
    })
  }
  const lab = {
    hold: false,
    fail: false,
    rows: [],
    shared: false,
    stats: { network: 0, joined: 0, cached: 0 },
    track(e) {
      if (closed) return
      let row = lab.rows.find((r) => r.id === e.id)
      if (!row) {
        if (!['queued', 'debouncing', 'cached'].includes(e.phase)) return
        row = {
          id: e.id,
          n: ++serial,
          name: e.name,
          source: e.source,
          args: e.args,
          debounce: e.debounce
        }
        lab.rows.unshift(row)
        if (lab.rows.length > 16) lab.rows.pop().finish?.(false)
      }
      if (e.shared) {
        lab.shared = true
        if (Object.hasOwn(lab.stats, e.phase)) lab.stats[e.phase]++
        if (e.phase === 'joined') row.peer = lab.rows.find((r) => r.id === e.requestId)?.n
        if (e.phase === 'cached') row.cached = true
      }
      if (e.phase === 'cancelled') {
        // A timer superseded during typing did not reach the provider.
        lab.rows = lab.rows.filter((r) => r !== row)
      } else {
        if (e.phase === 'started') row.start = performance.now()
        if (row.start && ['ready', 'failed', 'aborted', 'ignored'].includes(e.phase))
          row.elapsed = Math.round(performance.now() - row.start)
        row.phase = e.phase === 'ignored' && !row.manual && row.phase === 'aborted' ? 'aborted' : e.phase
      }
      update()
    },
    search: (args, ctx) =>
      lab.read(
        args,
        ctx,
        () => findPresets(args),
        () => searchPresets(args, ctx)
      ),
    title: (args, ctx) => lab.read(args, ctx, () => writes?.title ?? 'Tidal glass'),
    async read(args, ctx, value, search) {
      const row = lab.rows.find((r) => r.id === ctx.id)
      const fail = lab.fail
      lab.fail = false
      const reason = 'Simulated request failure. Try again to reload the catalog.'
      if (!row || !lab.hold) {
        update()
        const values = search ? await search() : value()
        if (fail) throw Error(reason)
        return values
      }
      return new Promise((resolve, reject) => {
        row.manual = true
        row.fail = fail
        row.finish = (ok) => {
          row.finish = null
          if (ok) resolve(value())
          else reject(Error(reason))
          update()
        }
        update()
      })
    },
    holdReplies(value) {
      lab.hold = value
      if (!value) for (const row of lab.rows) row.finish?.(!row.fail)
      update()
    },
    failNext(value) {
      lab.fail = value
      update()
    },
    close() {
      closed = true
      for (const row of lab.rows) row.finish?.(false)
      lab.rows = []
    }
  }
  return lab
}
const labels = {
  network: 'In flight',
  joined: 'Shared',
  cached: 'Cached',
  queued: 'Queued',
  debouncing: 'Debouncing',
  started: 'In flight',
  ready: 'Ready',
  failed: 'Failed',
  aborted: 'Cancelled',
  ignored: 'Ignored'
}
function formatCall(row, mask) {
  const args = Object.values(mask(row.args)).map((x) => {
    const value = JSON.stringify(x)
    return value.length > 46 ? value.slice(0, 45) + '…' : value
  })
  return row.source + '(' + args.join(', ') + ')'
}
export function Requests({ lab, mask = (value) => value }) {
  return (
    <div className="requests">
      <div className="request-options">
        <span className="local-provider">
          <i />
          Local catalog
        </span>
        <label>
          <input
            type="checkbox"
            checked={lab.hold}
            onChange={(e) => lab.holdReplies(e.target.checked)}
          />
          Hold replies
        </label>
        <label>
          <input type="checkbox" checked={lab.fail} onChange={(e) => lab.failNext(e.target.checked)} />
          Fail next
        </label>
      </div>
      {lab.shared && (
        <div className="request-counts" aria-label="Resource activity">
          <span>
            <b>{lab.stats.network}</b> {lab.stats.network === 1 ? 'request' : 'requests'}
          </span>
          <span>
            <b>{lab.stats.joined}</b> shared
          </span>
          <span>
            <b>{lab.stats.cached}</b> cached
          </span>
        </div>
      )}
      <div className="request-hint">
        {lab.rows.some((r) => r.source === 'api.title')
          ? 'Successful writes refresh the catalog title. Hold replies to delay a read.'
          : lab.hold
            ? 'Search twice. Release the newer reply first, then the older one.'
            : lab.fail
              ? 'Refresh or change the search to trigger a failure.'
              : lab.shared
                ? lab.stats.joined
                  ? 'Both readers can share a request. Revisit a recent search to use its cache.'
                  : 'Try another search, then return within 30 seconds for a cache hit.'
                : 'Hold replies to test out-of-order results.'}
      </div>
      <div className="request-log" aria-label="Request log" role="log">
        {lab.rows.map((row) => {
          const held = !!row.finish,
            stale = row.phase === 'aborted'
          const text = held
            ? stale
              ? 'Superseded'
              : row.fail
                ? 'Will fail'
                : 'Held'
            : row.cached
              ? 'Cached'
              : row.peer && ['joined', 'ready'].includes(row.phase)
                ? 'Shared #' + row.peer
                : labels[row.phase]
          const call = formatCall(row, mask)
          return (
            <div className="request-entry" key={row.n} data-phase={row.phase}>
              <span className="request-no">#{row.n}</span>
              <code title={row.name + ' · ' + call}>{call}</code>
              <span className="request-status">{text}</span>
              {held ? (
                <button
                  className="deliver"
                  aria-label={'Release request ' + row.n}
                  onClick={() => row.finish?.(!row.fail)}
                >
                  Release
                </button>
              ) : (
                <span className="duration">
                  {row.cached
                    ? '0 reads'
                    : row.elapsed != null
                      ? row.elapsed + ' ms'
                      : row.debounce
                        ? row.debounce + ' ms'
                        : '…'}
                </span>
              )}
            </div>
          )
        })}
        {!lab.rows.length && <div className="request-hint">Waiting for a resource to mount.</div>}
      </div>
    </div>
  )
}
export function PausedReads({ model }) {
  const paused = []
  for (const instance of model.active.values()) {
    for (const [name, data] of Object.entries(instance.getSnapshot().resources)) {
      if (data.paused) paused.push({ instance, name })
    }
  }
  if (!paused.length) return null
  return (
    <div className="paused-reads">
      <span>Recorded loading state · Requests paused</span>
      <button
        onClick={() => {
          for (const { instance, name } of paused) instance.retry(name)
        }}
      >
        Resume
      </button>
    </div>
  )
}
