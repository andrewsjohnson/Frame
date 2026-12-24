// React implementation of Relay.frame for the comparison only. Both variants
// use the real host controls, storage provider, generated types and app styles.
import { useEffect, useMemo, useRef, useState } from 'react'
import { inStage } from '../stage.mjs'
import type { options as host } from '../main'
import type {
  ConfiguredProps,
  FrameFilters as Filters,
  FrameIssue as Issue,
  FrameBoard as Board,
  FrameRefusal
} from '../generated/Relay.mjs'

declare const __RELAY_CSS__: string
const empty: Issue = { id: 0, title: '', notes: '', project: 1, owner: 0, status: 1, priority: 2 }

function visible(issues: Board['issues'], f: Filters) {
  const query = f.query.trim().toLowerCase()
  const rows = issues.filter(
    (i) =>
      (!f.project || i.project === f.project) &&
      (f.owner === -1 || i.owner === f.owner) &&
      inStage(i.status, f.status) &&
      (!query || (i.title + ' ' + i.notes + ' FR-' + i.id).toLowerCase().includes(query))
  )
  switch (f.order.tag) {
    case 'Recent':
      return rows.sort((a, b) => b.id - a.id)
    case 'Priority':
      return rows.sort((a, b) => a.priority - b.priority)
    case 'Workflow':
      return rows.sort((a, b) => a.status - b.status)
    case 'Alphabetical':
      return rows.sort((a, b) => {
        const x = a.title.toLowerCase(),
          y = b.title.toLowerCase()
        return x < y ? -1 : x > y ? 1 : 0
      })
  }
}

function errorText(failure: FrameRefusal, saving: boolean) {
  if (failure.tag === 'Invalid') return failure.values[0]
  if (failure.tag === 'Conflict')
    return 'Another tab saved changes. Load the new version before retrying.'
  return saving
    ? 'Browser storage is unavailable. Your draft is still here.'
    : 'Browser storage is unavailable. No issues changed.'
}

export function configure(options: typeof host) {
  const { Workspace, Header, Properties } = options.components
  return function ReactRelay({ initial, start = empty }: ConfiguredProps) {
    const [board, setBoard] = useState(initial)
    const [filters, setFilters] = useState<Filters>({
      project: 0,
      owner: -1,
      status: 0,
      query: '',
      order: { tag: 'Recent', values: [] }
    })
    const [draft, setDraft] = useState(start)
    const [original, setOriginal] = useState(start)
    const [pending, setPending] = useState<'save' | 'bulk' | null>(null)
    const request = useRef<AbortController | null>(null)
    const sequence = useRef(0)
    useEffect(() => () => request.current?.abort(), [])
    const rows = useMemo(() => visible(board.issues, filters), [board.issues, filters])
    const nextId = useMemo(
      () => board.issues.reduce((n, i) => Math.max(n, i.id), 100) + 1,
      [board.issues]
    )
    const busy = pending !== null
    const dirty = (Object.keys(draft) as (keyof Issue)[]).some((key) => draft[key] !== original[key])
    const creating = original.id === nextId || (pending === 'save' && !original.title)
    function open(item: Issue) {
      setOriginal(item)
      setDraft(item)
    }
    async function send(action: 'bulk' | 'save', issues: Board['issues']) {
      if (request.current) return
      const { signal } = (request.current = new AbortController())
      const tx = { name: 'board.commit' as const, action, id: ++sequence.current }
      setPending(action)
      setBoard({ revision: board.revision, issues })
      options.onMutation({ ...tx, phase: 'optimistic', pending: true })
      let error = 'Action failed'
      try {
        const reply = await options.actions['board.commit'](
          { expected: board.revision, issues },
          { ...tx, signal }
        )
        if (signal.aborted) return
        if (reply.ok) {
          setBoard(reply.value)
          if (action === 'save') open(empty)
          setPending(null)
          options.onMutation({ ...tx, phase: 'confirmed', pending: false, ok: true })
          return
        }
        error = 'failure' in reply ? errorText(reply.failure, action === 'save') : reply.error
      } catch {
        if (signal.aborted) return
      } finally {
        request.current = null
      }
      setBoard(board)
      setPending(null)
      options.onMutation({ ...tx, phase: 'rolledBack', pending: false, ok: false, error })
    }
    function save() {
      if (dirty && !busy) void send('save', [...board.issues.filter((i) => i.id !== draft.id), draft])
    }
    return (
      <div className="frame-component" data-frame="Relay">
        <style data-frame-css="Relay">{__RELAY_CSS__}</style>
        <Workspace
          board={board}
          rows={rows}
          filters={filters}
          nextId={nextId}
          original={original}
          draft={draft}
          dirty={dirty}
          busy={busy}
          change={setFilters}
          open={open}
          bulk={(items) => void send('bulk', items)}
          reload={(state) => {
            setBoard(state.board)
            setOriginal(state.original)
            setDraft(state.draft)
          }}
        />
        {original.id !== 0 && (
          <div data-frame-part="editor" className="frame-column">
            <Header
              item={original}
              creating={creating}
              dirty={dirty}
              busy={busy}
              dismiss={() => open(empty)}
            />
            <span data-frame-part="label" className="frame-text">
              Title
            </span>
            {pending === 'save' ? (
              <span data-frame-part="savingTitle" className="frame-text">
                {draft.title}
              </span>
            ) : (
              <input
                type="text"
                className="frame-textfield"
                data-frame-part="title"
                aria-label="Issue title"
                placeholder="What needs doing?"
                autoComplete="off"
                maxLength={65536}
                value={draft.title}
                onChange={(e) => setDraft({ ...draft, title: e.currentTarget.value })}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.nativeEvent.keyCode !== 229) {
                    e.preventDefault()
                    save()
                  }
                }}
              />
            )}
            <Properties item={draft} busy={busy} update={setDraft} />
            <button
              type="button"
              className="frame-button"
              data-frame-part="save"
              onClick={save}
              disabled={!dirty || busy}
            >
              Save issue
            </button>
          </div>
        )}
      </div>
    )
  }
}
