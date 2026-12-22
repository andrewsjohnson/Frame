import { useEffect, useRef, useState, useLayoutEffect } from 'react'
import { createRoot } from 'react-dom/client'
import {
  configure,
  type FrameBoard as Board,
  type FrameIssue as Issue,
  type FrameFilters as Filters,
  type WorkspaceProps,
  type HeaderProps,
  type PropertiesProps,
  type MutationEvent
} from './generated/Relay.mjs'
import { key, people, priorities, projects, statuses, seed, repository, reconcile } from './data'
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
  const selected = rows.filter((r) => ids.includes(r.id))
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
  const create = () => openIssue(route('#new', board, p.nextId, f)!)
  function apply(field: 'status' | 'owner' | 'priority', value: string) {
    if (busy || !selected.length || !value) return
    p.bulk(selected.map((item) => ({ ...item, [field]: Number(value) })))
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
      if (!last.current?.isConnected) search.current?.focus()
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
        requestAnimationFrame(() => byPart('title')?.focus())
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
      const links = Array.from(document.querySelectorAll<HTMLElement>('.issue-link'))
      const index = links.indexOf(document.activeElement as HTMLElement)
      if (key === '/') {
        search.current?.focus()
        search.current?.select()
      } else if (key === 'c') create()
      else if (key === '?') shortcutsDialog.current?.showModal()
      else if ((key === 'j' || key === 'k') && links.length) {
        links[
          index === -1
            ? key === 'j'
              ? 0
              : links.length - 1
            : (index + (key === 'j' ? 1 : -1) + links.length) % links.length
        ].focus()
      } else if (key === 'x' && index >= 0) toggle(rows[index].id)
      else return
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
      <small>{board.issues.filter((t) => owner === -1 || t.owner === owner).length}</small>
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
                <small>{board.issues.filter((t) => t.project === n + 1).length}</small>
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
            <ul>
              {rows.map((i) => (
                <li key={i.id} className={ids.includes(i.id) ? 'selected' : ''}>
                  <input
                    type="checkbox"
                    aria-label={'Select FR-' + i.id}
                    disabled={busy}
                    checked={ids.includes(i.id)}
                    onChange={() => toggle(i.id)}
                  />
                  <a
                    className="issue-link"
                    href={fragment(i)}
                    onClick={(e) => {
                      if (!e.metaKey && !e.ctrlKey && !e.shiftKey) {
                        e.preventDefault()
                        openIssue(i)
                      }
                    }}
                  >
                    <span className="number">FR-{i.id}</span>
                    <span className="subject">{i.title}</span>
                    <Status id={i.status} />
                    <Priority id={i.priority} />
                    <Project id={i.project} />
                    <Avatar id={i.owner} />
                  </a>
                </li>
              ))}
            </ul>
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
    byPart('title')?.focus()
  }, [item.id])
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
const Relay = configure({
  actions: { 'board.commit': store.commit },
  components: { Workspace, Header, Properties },
  onMutation(detail) {
    window.dispatchEvent(new CustomEvent('relay-update', { detail }))
  }
})
createRoot(document.getElementById('app')!).render(
  <Relay initial={initial} {...(first ? { start: first } : {})} />
)
