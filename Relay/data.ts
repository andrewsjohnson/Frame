import type {
  FrameIssue as Issue,
  FrameBoard as Board,
  Actions,
  ActionReply,
  FrameRefusal
} from './generated/Relay.mjs'

export const projects = ['All projects', 'Compiler', 'Studio', 'Runtime', 'Docs']
export const people = ['Unassigned', 'Alex Kim', 'Mira Chen', 'Noah Reed', 'Jo Patel']
export const statuses = ['All', 'To do', 'In progress', 'In review', 'Done', 'Open']
export const priorities = ['Any priority', 'High', 'Medium', 'Low']
const issue = (
  id: number,
  title: string,
  project: number,
  status: number,
  priority: number,
  owner: number,
  notes: string
): Issue => ({ id, title, project, status, priority, owner, notes })

export const seed: Board = {
  revision: 0,
  issues: [
    issue(
      118,
      'Keep drafts intact after a failed save',
      3,
      2,
      1,
      2,
      'When a write fails, restore the last accepted list and keep the title field editable. Cover a second attempt in the tests.'
    ),
    issue(
      117,
      'Trace a render error back to Frame source',
      1,
      3,
      2,
      1,
      'Check the mapped stack for an imported component. Include both client and server builds.'
    ),
    issue(
      116,
      'Make the command menu keyboard accessible',
      2,
      1,
      2,
      4,
      'Arrow keys should move the cursor. Escape should restore focus to the control that opened the menu.'
    ),
    issue(
      115,
      'Document the TypeScript host contract',
      4,
      2,
      2,
      3,
      'Show a checked pure helper and a foreign function. Include the strict effects audit.'
    ),
    issue(
      114,
      'Profile memory during long editing sessions',
      3,
      1,
      1,
      1,
      'Track the heap after repeated edits, navigation, and reloads. Check for stale subscribers.'
    ),
    issue(
      113,
      'Restore selection after formatting',
      2,
      3,
      3,
      0,
      'Exercise a selection spanning more than one component in the playground.'
    ),
    issue(
      112,
      'Add an upgrade example for 1.0',
      4,
      4,
      3,
      3,
      'Migrate a small application from an older SDK and record the required changes.'
    ),
    issue(
      111,
      'Preserve comments on multiline imports',
      1,
      2,
      2,
      2,
      'Format, reparse and compare the order of leading and trailing comments.'
    ),
    issue(
      110,
      'Check stale reads after invalidation',
      3,
      4,
      1,
      4,
      'A late request must not replace a newer successful result.'
    ),
    issue(
      109,
      'Tune sidebar contrast in dark mode',
      2,
      1,
      3,
      0,
      'Check both the selected item and keyboard focus indicator.'
    ),
    issue(
      108,
      'Map diagnostics to the original file',
      1,
      3,
      2,
      1,
      'Test a nested relative import with two exported names.'
    ),
    issue(
      107,
      'Explain cancellation in the starter guide',
      4,
      1,
      3,
      0,
      'Use a quick sequence of edits to show what happens to the oldest request.'
    ),
    issue(
      106,
      'Support narrow screens in the inspector',
      2,
      2,
      2,
      4,
      'Keep the primary action reachable at a width of 320 CSS pixels.'
    ),
    issue(
      105,
      'Check first render after hydration',
      3,
      4,
      1,
      2,
      'Verify that the first render reuses the initial data without a second request.'
    ),
    issue(
      104,
      'Publish a keyboard shortcut reference',
      4,
      1,
      3,
      3,
      'Describe navigation keys and highlight shortcuts for text editing.'
    ),
    issue(
      103,
      'Validate action payloads before dispatch',
      1,
      4,
      1,
      1,
      'Reject the entire update if any row fails validation.'
    ),
    issue(
      102,
      'Check replay with cached reads',
      3,
      3,
      2,
      0,
      'Restore several historical snapshots and compare the request counts.'
    ),
    issue(
      101,
      'Polish empty search states',
      2,
      4,
      3,
      3,
      'Offer a direct way to clear active filters from an empty list.'
    )
  ]
}

// Equivalent to applying upsert in selection order. Keep the other rows
// in source order, then append the replacements. One pass handles select-all.
export function bulkChanges(
  issues: Board['issues'],
  selected: Board['issues'],
  field: 'status' | 'owner' | 'priority',
  value: number
): Board['issues'] {
  const ids = new Set(selected.map((item) => item.id))
  return [
    ...issues.filter((item) => !ids.has(item.id)),
    ...selected.map((item) => ({ ...item, [field]: value }))
  ]
}

export const key = 'frame-relay:v1'
export function validate(rows: Board['issues']) {
  if (!Array.isArray(rows) || rows.length > 1000) return 'Relay holds up to 1,000 issues.'
  const seen = new Set<number>()
  for (const i of rows) {
    if (!i || !Number.isSafeInteger(i.id) || i.id < 1 || i.id > 1_000_000 || seen.has(i.id))
      return 'Check issue numbers.'
    seen.add(i.id)
    if (typeof i.title !== 'string' || i.title.trim().length < 3 || i.title.length > 120)
      return 'Use 3–120 characters for the title.'
    if (typeof i.notes !== 'string' || i.notes.length > 4000)
      return 'Use up to 4,000 characters for the description.'
    const valid = (n: number, min: number, max: number) => Number.isInteger(n) && n >= min && n <= max
    if (
      !valid(i.owner, 0, 4) ||
      !valid(i.project, 1, 4) ||
      !valid(i.status, 1, 4) ||
      !valid(i.priority, 1, 3)
    )
      return 'Check project, assignee, status and priority.'
  }
}
type Store = Pick<Storage, 'getItem' | 'setItem'>
export function repository(storage: () => Store) {
  function read(): Board {
    const raw = storage().getItem(key)
    if (raw === null) return seed
    const data: Board = JSON.parse(raw)
    if (!data || !Number.isSafeInteger(data.revision) || data.revision < 0 || validate(data.issues))
      throw Error('Unreadable issue list')
    return data
  }
  const commit: Actions['board.commit'] = async ({ expected, issues }, { signal, action }) => {
    const invalid = validate(issues)
    if (invalid) return { ok: false, failure: { tag: 'Invalid', values: [invalid] } }
    function persist(): ActionReply<Board, FrameRefusal> {
      const current = read()
      if (current.revision !== expected) return { ok: false, failure: { tag: 'Conflict', values: [] } }
      if (action === 'bulk') {
        const ids = new Set(issues.map((i) => i.id))
        if (ids.size !== current.issues.length || current.issues.some((i) => !ids.has(i.id))) {
          return {
            ok: false,
            failure: { tag: 'Invalid', values: ['Bulk edits must keep every issue.'] }
          }
        }
      }
      if (signal.aborted) throw Error('Cancelled')
      const value = { revision: expected + 1, issues }
      storage().setItem(key, JSON.stringify(value))
      return { ok: true, value }
    }
    try {
      if (globalThis.navigator?.locks) return await navigator.locks.request(key, { signal }, persist)
      return persist()
    } catch {
      return { ok: false, failure: { tag: 'Unavailable', values: [] } }
    }
  }
  return { read, commit }
}

export function reconcile(board: Board, original: Issue, draft: Issue, keep: boolean) {
  const empty = { id: 0, title: '', notes: '', project: 1, owner: 0, status: 1, priority: 2 }
  if (!original.id) return { board, original: empty, draft: empty }
  const existing = board.issues.find((t) => t.id === original.id)
  if (original.title === '' || !existing) {
    if (!keep) return { board, original: empty, draft: empty }
    const id = board.issues.reduce((n, t) => Math.max(n, t.id), 100) + 1
    return { board, original: { ...empty, id }, draft: { ...draft, id } }
  }
  return { board, original: existing, draft: keep ? draft : existing }
}
