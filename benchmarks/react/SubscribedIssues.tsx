import { useState, useSyncExternalStore } from 'react'

type Issue = { id: number; title: string; closed: boolean }

function cell<T>(initial: T) {
  const listeners = new Set<() => void>()
  const state = {
    value: initial,
    read: (): T => state.value,
    subscribe(fn: () => void) {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    notify() {
      listeners.forEach((fn) => fn())
    }
  }
  return state
}

function board(initial: Issue[]) {
  const open = cell(initial.filter((item) => !item.closed).length)
  const rows = initial.map((item) => {
    const closed = cell(item.closed)
    return {
      id: item.id,
      title: item.title,
      closed,
      update(next: boolean) {
        if (next === closed.value) return
        // Install both snapshots before notifying either subscriber.
        closed.value = next
        open.value += next ? -1 : 1
        closed.notify()
        open.notify()
      }
    }
  })
  return { open, rows }
}

type Board = ReturnType<typeof board>

function Heading({ open }: { open: Board['open'] }) {
  const count = useSyncExternalStore(open.subscribe, open.read, open.read)
  return <h2>{count} open</h2>
}

function IssueRow({ row }: { row: Board['rows'][number] }) {
  const { closed } = row
  const checked = useSyncExternalStore(closed.subscribe, closed.read, closed.read)
  return (
    <div>
      <span>{`#${row.id} ${row.title}`}</span>
      <label>
        Closed
        <input type="checkbox" checked={checked} onChange={(e) => row.update(e.currentTarget.checked)} />
      </label>
    </div>
  )
}

export default function SubscribedIssues({ initial }: { initial: Issue[] }) {
  const [state] = useState(() => board(initial))
  return (
    <div>
      <Heading open={state.open} />
      {state.rows.map((row) => (
        <IssueRow key={row.id} row={row} />
      ))}
    </div>
  )
}
