import { memo, useEffect, useMemo, useRef, useState, useLayoutEffect, type ComponentType } from 'react'
import { createRoot } from 'react-dom/client'
import {
  type ConfiguredProps,
  type FrameBoard as Board,
  type FrameIssue as Issue,
  type FrameFilters as Filters,
  type WorkspaceProps,
  type HeaderProps,
  type PropertiesProps,
  type MutationEvent
} from './generated/Relay.mjs'
import {
  key,
  people,
  priorities,
  projects,
  statuses,
  seed,
  repository,
  reconcile,
  bulkChanges
} from './data'
import { Brand, Icon, Avatar, Project, Priority, Status } from './icons'

const store = repository(() => localStorage)
let initial: Board,
  unreadable = false
try {
  initial = store.read()
} catch {
  initial = seed
  unreadable = true
}

const base: Filters = {
  project: 0,
  status: 0,
  owner: -1,
  query: '',
  order: { tag: 'Recent', values: [] }
}
const sorts = {
  Recent: 'Newest first',
  Priority: 'Priority',
  Alphabetical: 'Title A–Z',
  Workflow: 'Status'
}
const byPart = (s: string) => document.querySelector<HTMLElement>('[data-frame-part="' + s + '"]')
const fragment = (issue: Issue) => (issue.title ? '#FR-' + issue.id : '#new')
function route(hash: string, board: Board, next: number, f: Filters) {
  if (hash === '#new')
    return {
      id: next,
      project: f.project || 1,
      owner: f.owner < 0 ? 1 : f.owner,
      title: '',
      notes: '',
      priority: 2,
      status: f.status > 0 && f.status < 5 ? f.status : 1
    }
  return board.issues.find((i) => fragment(i) === hash)
}
function navigate(hash: string, replace = false) {
  if (location.hash === hash) return
  const url = hash || location.href.split('#')[0]
  try {
    if (replace) history.replaceState(null, '', url)
    else history.pushState(null, '', url)
  } catch {
    location.replace(url)
  }
}
const next = initial.issues.reduce((n, i) => Math.max(n, i.id), 100) + 1
const first = route(location.hash, initial, next, base)
const invalidLink = location.hash && !first
if (invalidLink) navigate('', true)
const closeEditor = () => document.getElementById('dismiss')?.click()
const shortcuts = [
  ['C', 'New issue'],
  ['/', 'Search issues'],
  ['J / K', 'Next / previous issue'],
  ['Enter', 'Open focused issue'],
  ['X', 'Select focused issue'],
  ['⌘ / Ctrl + Enter', 'Save issue'],
  ['Esc', 'Close or clear selection'],
  ['?', 'Show shortcuts']
]

type Handlers = { readonly current: { toggle(id: number): void; open(item: Issue): void } }

// These icons and their labels depend only on the immutable catalogue.
// Reuse their React elements across selection edits and changed owners.
const statusCells = statuses.map((_, id) => <Status id={id} />)
const priorityCells = priorities.map((_, id) => <Priority id={id} />)
const projectCells = projects.map((_, id) => <Project id={id} />)
const avatarCells = people.map((_, id) => <Avatar id={id} />)

// Pass scalar props to the memoized row. Validation after a save can return
// fresh issue objects with the same fields, including the hidden notes.
const IssueRow = memo(function IssueRow({
  handlers,
  boxes,
  ...item
}: Issue & { handlers: Handlers; boxes: Map<number, HTMLInputElement> }) {
  return (
    <li>
      <input
        ref={(node) => {
          if (node) boxes.set(item.id, node)
          else boxes.delete(item.id)
        }}
        type="checkbox"
        aria-label={'Select FR-' + item.id}
        defaultChecked={false}
        onChange={() => handlers.current.toggle(item.id)}
      />
      <a
        className="issue-link"
        href={fragment(item)}
        onClick={(e) => {
          if (!e.metaKey && !e.ctrlKey && !e.shiftKey) {
            e.preventDefault()
            handlers.current.open(item)
          }
        }}
      >
        <span className="number">FR-{item.id}</span>
        <span className="subject">{item.title}</span>
        {statusCells[item.status]}
        {priorityCells[item.priority]}
        {projectCells[item.project]}
        {avatarCells[item.owner]}
      </a>
    </li>
  )
})

// With one immutable board and sort, every filtered result is an ordered
// subset of the full list. Keep at most that one complete list, never a
// history of searches. A partial first render uses only the matching rows.
type FullList = {
  source: Board['issues']
  order: Filters['order']['tag']
  rows: WorkspaceProps['rows']
}
const IssueList = memo(function IssueList({
  source,
  order,
  rows,
  ids,
  handlers
}: FullList & {
  ids: ReadonlySet<number>
  handlers: Handlers
}) {
  const complete = rows.length === source.length
  const [full, setFull] = useState<FullList | null>(() => (complete ? { source, order, rows } : null))
  // Invalidate in the current render. An edit, rollback, remote reload or
  // different sort must never commit content from a previous board.
  const retained = full && full.source === source && full.order === order ? full.rows : null
  if (!retained && (complete || full)) setFull(complete ? { source, order, rows } : null)
  const mounted = retained ?? rows
  const [boxes] = useState(() => new Map<number, HTMLInputElement>())
  const list = useMemo(
    () => (
      <ul>
        {mounted.map((item) => (
          <IssueRow key={item.id} {...item} handlers={handlers} boxes={boxes} />
        ))}
      </ul>
    ),
    [mounted, handlers, boxes]
  )
  // The hidden attribute removes nonmatches from layout, keyboard traversal
  // and the accessibility tree. Only write when visibility actually changed.
  const filtered = useRef(false)
  useLayoutEffect(() => {
    const subset = mounted.length !== rows.length
    if (subset || filtered.current) {
      const visible = subset ? new Set(rows.map((row) => row.id)) : null
      for (const [id, box] of boxes) {
        const row = box.parentElement
        const hide = visible !== null && !visible.has(id)
        if (row && row.hidden !== hide) row.hidden = hide
      }
    }
    filtered.current = subset
  }, [rows, mounted, boxes])
  // Selection is separate from issue content. Synchronize only the native
  // checkbox property and its row highlight, including after moves/remounts.
  // React owns ordering, content, event delegation and node lifetime.
  const before = useRef<ReadonlySet<number> | null>(null)
  useLayoutEffect(() => {
    if (ids.size || before.current?.size) {
      for (const [id, box] of boxes) {
        const checked = ids.has(id)
        if (box.checked !== checked) box.checked = checked
        box.parentElement?.classList.toggle('selected', checked)
      }
    }
    before.current = ids
  }, [ids, list, boxes])
  return list
})

function Workspace(p: WorkspaceProps) {
  const { board, rows, filters: f, original, draft, busy, dirty } = p
  const current = original.id
  const [ids, select] = useState<number[]>([])
  const [nav, setNav] = useState(false)
  const [notice, notify] = useState('')
  const [error, warn] = useState(invalidLink ? 'This issue does not exist on this device.' : '')
  const [remote, remoteChange] = useState<Board | null>(null)
  const [review, showReview] = useState(false)
  const shortcutsDialog = useRef<HTMLDialogElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const last = useRef<HTMLElement | null>(null)
  const navButton = useRef<HTMLButtonElement>(null)
  const active = useRef(0)
  const selectedIds = useMemo(() => new Set(ids), [ids])
  const selected = useMemo(
    () => (selectedIds.size ? rows.filter((r) => selectedIds.has(r.id)) : []),
    [rows, selectedIds]
  )
  const totals = useMemo(() => {
    const byProject = projects.map(() => 0)
    const byOwner = people.map(() => 0)
    for (const item of board.issues) {
      byProject[item.project]++
      byOwner[item.owner]++
    }
    return { byProject, byOwner }
  }, [board.issues])
  const title = f.project
    ? projects[f.project]
    : f.owner === 1
      ? 'My issues'
      : f.owner === 0
        ? 'Unassigned'
        : 'All issues'
  const navigateFilters = (patch: Partial<Filters>) => {
    select([])
    p.change({ ...f, ...patch })
    setNav(false)
  }
  // The first selection introduces a fixed toolbar below the visible rows.
  useLayoutEffect(() => {
    const row = document.activeElement
    if (selected.length && row?.closest('li')) row.scrollIntoView({ block: 'nearest' })
  }, [selected.length])
  function toggle(id: number) {
    if (busy) return
    select(ids.includes(id) ? ids.filter((i) => i !== id) : [...ids, id])
  }
  function openIssue(item: Issue, fromHistory = false) {
    if (busy || current) return
    last.current = document.activeElement as HTMLElement
    warn('')
    select([])
    setNav(false)
    if (!fromHistory) navigate(fragment(item))
    p.open(item)
  }
  // Keep the latest committed handlers even when the list skips a render.
  const handlers = useRef({ open: openIssue, toggle })
  useLayoutEffect(() => {
    handlers.current = { open: openIssue, toggle }
  })
  const create = () => openIssue(route('#new', board, p.nextId, f)!)
  function apply(field: 'status' | 'owner' | 'priority', value: string) {
    if (busy || !selected.length || !value) return
    p.bulk(bulkChanges(board.issues, selected, field, Number(value)))
  }
  function reconcileChanges(keep: boolean) {
    if (!remote || busy) return
    p.reload(reconcile(remote, original, draft, keep))
    remoteChange(null)
    showReview(false)
    select([])
    warn('')
    notify(keep ? 'Latest version loaded. Check your draft before saving.' : 'Latest version loaded.')
  }
  useLayoutEffect(() => {
    if (active.current && !current) {
      navigate('', true)
      warn('')
      if (!last.current?.isConnected || last.current.closest('[hidden]')) search.current?.focus()
      else last.current.focus({ preventScroll: true })
      last.current = null
    }
    active.current = current
  }, [current])
  useEffect(() => {
    if (!notice) return
    const timeout = setTimeout(() => notify(''), 3200)
    return () => clearTimeout(timeout)
  }, [notice])
  useEffect(() => {
    const check = () => {
      try {
        const latest = store.read()
        if (latest.revision !== board.revision) remoteChange(latest)
      } catch {
        warn('Cannot read browser storage. Changes will not be saved.')
      }
    }
    function listen(e: StorageEvent) {
      if (e.key === key || e.key === null) check()
    }
    function mutation(e: Event) {
      const m = (e as CustomEvent<MutationEvent>).detail
      if (m.phase === 'confirmed') {
        notify(m.action === 'bulk' ? selected.length + ' updated' : 'Issue saved')
        select([])
        warn('')
        if (original.title === '' && current) navigateFilters({ ...base })
      } else if (m.error) {
        warn(m.error)
        if (m.error.includes('Another tab')) check()
      } else warn('')
    }
    function historyChange() {
      const item = route(location.hash, board, p.nextId, f)
      if (busy) {
        navigate(current ? fragment(original) : '', true)
        return
      }
      if (current && item?.id === current) {
        navigate(fragment(original), true)
        return
      }
      if (current && dirty && !confirm('Discard this unsaved draft?')) {
        navigate(fragment(original), true)
        return
      }
      warn('')
      if (item) {
        if (current) p.open(item)
        else openIssue(item, true)
      } else {
        if (current) p.reload(reconcile(board, { ...original, id: 0 }, draft, false))
        if (location.hash) {
          navigate('', true)
          warn('This issue does not exist on this device.')
        }
      }
    }
    const protect = (e: BeforeUnloadEvent) => {
      if (dirty || busy) {
        e.preventDefault()
        e.returnValue = true
      }
    }
    window.addEventListener('storage', listen)
    window.addEventListener('relay-update', mutation)
    window.addEventListener('hashchange', historyChange)
    window.addEventListener('beforeunload', protect)
    return () => {
      window.removeEventListener('storage', listen)
      window.removeEventListener('relay-update', mutation)
      window.removeEventListener('hashchange', historyChange)
      window.removeEventListener('beforeunload', protect)
    }
  })
  useEffect(() => {
    function keyboard(e: KeyboardEvent) {
      if (
        e.isComposing ||
        e.keyCode === 229 ||
        e.defaultPrevented ||
        e.altKey ||
        shortcutsDialog.current?.open
      )
        return
      if (current) {
        if (e.key === 'Tab' && !e.ctrlKey && !e.metaKey) {
          // Conflict and retry buttons live outside the drawer. Include them
          // in the focus loop while the underlying work list is inert.
          const fields = Array.from(
            document.querySelectorAll<HTMLElement>(
              '.alerts button:enabled, [data-frame-part="editor"] :is(button,input,textarea,select):enabled'
            )
          )
          const first = fields[0],
            last = fields.at(-1)
          if (first && last && document.activeElement === (e.shiftKey ? first : last)) {
            e.preventDefault()
            ;(e.shiftKey ? last : first).focus()
          }
        }
        if (e.key === 'Escape') {
          e.preventDefault()
          closeEditor()
        }
        if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
          e.preventDefault()
          byPart('save')?.click()
        }
        return
      }
      if (e.metaKey || e.ctrlKey) return
      if (e.key === 'Escape') {
        if (nav) {
          setNav(false)
        } else if (document.activeElement === search.current) {
          navigateFilters({ query: '' })
          search.current?.blur()
        } else {
          select([])
          warn('')
        }
        return
      }
      if (nav || document.activeElement?.matches('textarea,input:not([type=checkbox]),select')) return
      const key = e.key.toLowerCase()
      if (key === '/') {
        search.current?.focus()
        search.current?.select()
      } else if (key === 'c') create()
      else if (key === '?') shortcutsDialog.current?.showModal()
      else if (key === 'j' || key === 'k' || key === 'x') {
        const links = Array.from(
          document.querySelectorAll<HTMLElement>('li:not([hidden]) > .issue-link')
        )
        if (!links.length) return
        const index = links.indexOf(document.activeElement as HTMLElement)
        if (key === 'x') {
          if (index === -1) return
          toggle(rows[index].id)
        } else {
          const next =
            index === -1
              ? key === 'j'
                ? 0
                : links.length - 1
              : (index + (key === 'j' ? 1 : -1) + links.length) % links.length
          links[next].focus()
        }
      } else return
      e.preventDefault()
    }
    window.addEventListener('keydown', keyboard)
    return () => window.removeEventListener('keydown', keyboard)
  })
  const wasOpen = useRef(false)
  useLayoutEffect(() => {
    // Restore focus only after React removes inert from the main area.
    if (nav) document.querySelector<HTMLButtonElement>('nav button')?.focus()
    else if (wasOpen.current) navButton.current?.focus()
    wasOpen.current = nav
  }, [nav])
  useEffect(() => {
    document.title = (current ? (original.title ? 'FR-' + current : 'New issue') : title) + ' · Relay'
  }, [current, title, original.title])
  const takeover = !!current
  const latest = remote?.issues.find((i) => i.id === current)
  const changedFields = latest
    ? (['title', 'notes', 'owner', 'project', 'priority', 'status'] as const)
        .filter((field) => latest[field] !== original[field])
        .map(
          (field) =>
            ({
              title: 'title',
              notes: 'description',
              owner: 'assignee',
              project: 'project',
              priority: 'priority',
              status: 'status'
            })[field]
        )
    : []
  useEffect(() => {
    const media = matchMedia('(min-width: 1041px)')
    const resize = () => {
      if (media.matches) setNav(false)
    }
    media.addEventListener('change', resize)
    return () => media.removeEventListener('change', resize)
  }, [])
  const menu = (owner: number, name: string, icon: 'inbox' | 'user' | 'unassigned') => (
    <button
      aria-current={!f.project && f.owner === owner ? 'page' : undefined}
      onClick={() => navigateFilters({ ...base, owner })}
    >
      <Icon name={icon} />
      {name}
      <small>{owner === -1 ? board.issues.length : totals.byOwner[owner]}</small>
    </button>
  )
  return (
    <>
      <div className={'layout' + (nav ? ' nav-open' : '')} inert={takeover}>
        {nav && <div className="nav-shade" onClick={() => setNav(false)} />}
        <aside>
          <div className="logo">
            <Brand />
            <button
              aria-label="Close navigation"
              className="compact mobile"
              onClick={() => setNav(false)}
            >
              <Icon name="close" />
            </button>
          </div>
          <nav aria-label="Issue views">
            <h2>Workspace</h2>
            {menu(-1, 'All issues', 'inbox')}
            {menu(1, 'My issues', 'user')}
            {menu(0, 'Unassigned', 'unassigned')}
            <h2>Projects</h2>
            {projects.slice(1).map((project, n) => (
              <button
                key={project}
                aria-current={f.project === n + 1 ? 'page' : undefined}
                onClick={() => navigateFilters({ ...base, project: n + 1 })}
              >
                <Project id={n + 1} />
                <small>{totals.byProject[n + 1]}</small>
              </button>
            ))}
          </nav>
          <div className="bottom">
            <button className="shortcuts" onClick={() => shortcutsDialog.current?.showModal()}>
              <Icon name="help" />
              Shortcuts<kbd>?</kbd>
            </button>
            <div className="profile">
              <Avatar id={1} />
              <span>
                Alex Kim<small>Local workspace</small>
              </span>
            </div>
          </div>
        </aside>
        <main inert={nav}>
          <header>
            <button
              ref={navButton}
              className="compact mobile"
              aria-label="Open navigation"
              onClick={() => setNav(true)}
            >
              <Icon name="menu" size={22} />
            </button>
            <div className="crumb">
              <Icon name="stack" />
              Frame<span>/</span>Issues
            </div>
            <button className="primary" aria-label="New issue" disabled={busy} onClick={create}>
              <Icon name="new" />
              New issue<kbd>C</kbd>
            </button>
          </header>
          <section className="toolbar">
            <div className="headline">
              <h1>
                {title} <small>{rows.length}</small>
              </h1>
              <label className="search">
                <Icon name="search" />
                <input
                  type="search"
                  placeholder="Search issues"
                  aria-label="Search issues"
                  ref={search}
                  value={f.query}
                  onChange={(e) => navigateFilters({ query: e.target.value })}
                />
                {!f.query && <kbd>/</kbd>}
              </label>
            </div>
            <div className="tools">
              <div className="tabs" aria-label="Filter by status" role="group">
                {[0, 5, 2, 4].map((n) => (
                  <button
                    key={n}
                    aria-pressed={f.status === n}
                    onClick={() => navigateFilters({ status: n })}
                  >
                    {statuses[n]}
                  </button>
                ))}
              </div>
              <label className="sort">
                <Icon name="sort" size={16} />
                {sorts[f.order.tag]}
                <Icon name="down" size={15} />
                <select
                  aria-label="Sort issues"
                  value={f.order.tag}
                  onChange={(e) =>
                    navigateFilters({ order: { tag: e.target.value as keyof typeof sorts, values: [] } })
                  }
                >
                  {Object.entries(sorts).map(([id, value]) => (
                    <option key={id} value={id}>
                      {value}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </section>
          <div
            className="table"
            onFocus={(e) => {
              if (e.target.closest('li')) e.target.scrollIntoView({ block: 'nearest' })
            }}
          >
            <div className="fields">
              <input
                type="checkbox"
                aria-label="Select all visible issues"
                disabled={!rows.length || busy}
                ref={(el) => {
                  if (el) el.indeterminate = selected.length > 0 && selected.length < rows.length
                }}
                checked={!!rows.length && rows.length === selected.length}
                onChange={(e) => select(e.target.checked ? rows.map((i) => i.id) : [])}
              />
              <span>ID</span>
              <span>Title</span>
              <span>Status</span>
              <span>Priority</span>
              <span>Project</span>
              <span>Owner</span>
            </div>
            <fieldset disabled={busy} aria-label="Issues">
              <IssueList
                source={board.issues}
                order={f.order.tag}
                rows={rows}
                ids={selectedIds}
                handlers={handlers}
              />
            </fieldset>
            {!rows.length && (
              <div className="empty">
                <Icon name="search" size={28} />
                <h2>No matching issues</h2>
                <button onClick={() => navigateFilters(base)}>Clear filters</button>
              </div>
            )}
            {rows.length > 0 && (
              <footer>
                {rows.length} of {board.issues.length} issues
              </footer>
            )}
          </div>
          {selected.length > 0 && (
            <div className="bulk" aria-label="Bulk edit" role="group">
              <b>{selected.length} selected</b>
              {(['status', 'owner', 'priority'] as const).map((field, n) => (
                <label key={field}>
                  {['Status', 'Assign', 'Priority'][n]}
                  <Icon name="down" size={15} />
                  <select
                    disabled={busy}
                    value=""
                    aria-label={['Set status', 'Set assignee', 'Set priority'][n]}
                    onChange={(e) => apply(field, e.target.value)}
                  >
                    <option disabled value="">
                      Choose
                    </option>
                    {[statuses, people, priorities][n].map((v, i) =>
                      (i !== 0 || n === 1) && i < 5 ? (
                        <option key={i} value={i}>
                          {v}
                        </option>
                      ) : null
                    )}
                  </select>
                </label>
              ))}
              <button
                className="compact"
                disabled={busy}
                aria-label="Clear selection"
                onClick={() => select([])}
              >
                <Icon name="close" />
              </button>
            </div>
          )}
        </main>
      </div>
      {current !== 0 && <div className="shade" onClick={closeEditor} />}
      <div className="alerts">
        {unreadable && <div role="alert">Browser storage unavailable. This preview may not save.</div>}
        {remote ? (
          <div className="remote" role="alert">
            <strong>Changes in another tab</strong>
            {review && current !== 0 && dirty && (
              <p>
                {original.title === ''
                  ? 'Your new issue will get a fresh ID.'
                  : !latest
                    ? 'This issue was removed. Keep your draft as a new issue.'
                    : changedFields.length
                      ? 'Another tab changed the ' +
                        changedFields.join(', ') +
                        '. Saving your draft later replaces those fields.'
                      : 'The other tab changed different issues. Your draft can be kept.'}
              </p>
            )}
            {dirty && current !== 0 && !review ? (
              <button onClick={() => showReview(true)}>Review changes</button>
            ) : (
              <>
                <button disabled={busy} onClick={() => reconcileChanges(false)}>
                  {dirty ? 'Discard draft & load' : 'Load latest'}
                </button>
                {dirty && (
                  <button disabled={busy} onClick={() => reconcileChanges(true)}>
                    Keep my draft
                  </button>
                )}
              </>
            )}
          </div>
        ) : error ? (
          <div role="alert">
            <span>{error}</span>
            <button className="compact" aria-label="Dismiss error" onClick={() => warn('')}>
              <Icon name="close" />
            </button>
          </div>
        ) : null}
        {(busy || notice) && (
          <div role="status">
            <Icon name="check" />
            {busy ? 'Saving…' : notice}
          </div>
        )}
      </div>
      <dialog ref={shortcutsDialog} aria-label="Keyboard shortcuts">
        <div className="between">
          <h2>Keyboard shortcuts</h2>
          <button
            className="compact"
            onClick={() => shortcutsDialog.current?.close()}
            aria-label="Close shortcuts"
          >
            <Icon name="close" />
          </button>
        </div>
        {shortcuts.map(([ch, action]) => (
          <p className="between" key={ch}>
            {action}
            <kbd>{ch}</kbd>
          </p>
        ))}
      </dialog>
    </>
  )
}

function Header({ item, creating, dirty, busy, dismiss }: HeaderProps) {
  useLayoutEffect(() => {
    const drawer = byPart('editor')
    drawer?.setAttribute('role', 'dialog')
    drawer?.setAttribute('aria-label', creating ? 'New issue' : 'Edit FR-' + item.id)
    // A rejected write replaces the pending label with a fresh title input.
    // Focus it at commit. A scheduled animation frame can precede that commit.
    if (!busy) byPart('title')?.focus()
  }, [item.id, busy])
  return (
    <div className="between drawer-title">
      <strong>{creating ? 'New issue' : 'FR-' + item.id}</strong>
      <button
        id="dismiss"
        disabled={busy}
        aria-label="Close issue"
        className="compact"
        onClick={() => {
          if (!dirty || confirm('Discard this unsaved draft?')) dismiss()
        }}
      >
        <Icon name="close" size={21} />
      </button>
    </div>
  )
}
function Properties({ item, busy, update }: PropertiesProps) {
  return (
    <fieldset disabled={busy}>
      <label>
        Description
        <textarea
          placeholder="Add context or steps to reproduce…"
          rows={5}
          value={item.notes}
          maxLength={4000}
          onChange={(e) => update({ ...item, notes: e.target.value })}
        />
      </label>
      <div className="properties">
        {(['project', 'owner', 'status', 'priority'] as const).map((field, n) => (
          <label key={field}>
            {['Project', 'Assignee', 'Status', 'Priority'][n]}
            <select
              aria-label={['Project', 'Assignee', 'Status', 'Priority'][n]}
              value={item[field]}
              onChange={(e) => update({ ...item, [field]: Number(e.target.value) })}
            >
              {[projects, people, statuses, priorities][n].map((text, id) =>
                (id || n === 1) && id < 5 ? (
                  <option key={id} value={id}>
                    {text}
                  </option>
                ) : null
              )}
            </select>
          </label>
        ))}
      </div>
    </fieldset>
  )
}
export const options = {
  actions: { 'board.commit': store.commit },
  components: { Workspace, Header, Properties },
  onMutation(detail: MutationEvent) {
    window.dispatchEvent(new CustomEvent('relay-update', { detail }))
  }
}

export function mount(Relay: ComponentType<ConfiguredProps>) {
  createRoot(document.getElementById('app')!).render(
    <Relay initial={initial} {...(first ? { start: first } : {})} />
  )
}
