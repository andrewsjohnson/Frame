import { useMemo, useState } from 'react'

// The same stock counter as Gate.frame, written by hand. The handlers and the
// Close button are created once, and one state object changes per press.
export default function Gate({ start = 1, locked = false }: { start?: number; locked?: boolean }) {
  const [state, set] = useState({ stock: start, sold: 0, closed: locked })
  const { sell, restock, close } = useMemo(
    () => ({
      sell: () =>
        set(s => {
          const sold = (s.sold + 1) | 0
          return { ...s, sold, closed: ((s.stock - sold) | 0) === 0 }
        }),
      restock: () => set(s => ({ ...s, stock: (s.stock + 2) | 0, closed: false })),
      close: () => set(s => ({ ...s, closed: true }))
    }),
    []
  )
  const closeButton = useMemo(() => <button type="button" onClick={close}>Close</button>, [close])
  const left = (state.stock - state.sold) | 0
  return (
    <div>
      <h2>{`${left} left, ${state.sold} sold`}</h2>
      <div>
        <button type="button" disabled={!(left > 0 && !state.closed)} onClick={sell}>Sell</button>
        <button type="button" disabled={!(state.closed || left === 0)} onClick={restock}>
          {`Restock ${state.stock}`}
        </button>
        {closeButton}
      </div>
    </div>
  )
}
