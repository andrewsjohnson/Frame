// Serialized into a fresh browser page. Keep the oracle independent of
// Model.frame, data.ts and ReactRelay.tsx. Only the named windows are timed.
export async function workflow({ step, initial, trace = false }) {
  const q = (selector) => document.querySelector(selector)
  const part = (name) => q('[data-frame-part="' + name + '"]')
  const check = (condition, message) => {
    if (!condition) throw Error(message + ' in cycle ' + step)
  }
  const search = q('input[type=search]')
  const sort = q('select[aria-label="Sort issues"]')
  const all = q('.fields input')
  const read = () => JSON.parse(localStorage.getItem('frame-relay:v1'))
  const times = {}
  const phases = []
  const record = ({ detail }) => phases.push(detail.action + '/' + detail.phase)
  window.addEventListener('relay-update', record)
  let board = (window.expectedBoard ??= initial)
  const source = board.issues
  const status = () => q('.alerts [role=status]')?.textContent
  const submitted = (issue) => q('a[href="#FR-' + issue.id + '"] .subject')
  const paint = () => new Promise((done) => requestAnimationFrame(() => done()))
  const write = (el, value) => {
    const input = el instanceof HTMLInputElement
    const proto = input ? HTMLInputElement.prototype : HTMLSelectElement.prototype
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value)
    el.dispatchEvent(new Event(input ? 'input' : 'change', { bubbles: true }))
  }
  // A separate diagnostic pass keeps references to real row nodes. Count
  // unique new elements and retained rows, including moves within the list.
  // Do not allocate these snapshots in the timing runs.
  const changes = {}
  const visibleCount = (nodes) => Array.from(nodes).filter((row) => !row.hidden).length
  const rows = () => new Set(document.querySelectorAll('.table fieldset li'))
  function watch(name) {
    const before = rows()
    const visibleBefore = visibleCount(before)
    const attached = new Set()
    const record = (entries) => {
      for (const entry of entries) {
        for (const node of entry.addedNodes) if (before.has(node)) attached.add(node)
      }
    }
    const observer = new MutationObserver(record)
    observer.observe(q('.table fieldset'), { childList: true, subtree: true })
    return () => {
      record(observer.takeRecords())
      observer.disconnect()
      const after = rows()
      let retained = 0,
        moved = 0,
        insertedElements = 0
      for (const row of after) {
        if (before.has(row)) {
          retained++
          if (attached.has(row)) moved++
        } else insertedElements += 1 + row.querySelectorAll('*').length
      }
      changes[name] = {
        before: before.size,
        after: after.size,
        visibleBefore,
        visibleAfter: visibleCount(after),
        retained,
        moved,
        added: after.size - retained,
        removed: before.size - retained,
        insertedElements
      }
    }
  }
  async function measure(name, action) {
    const finish = trace && watch(name)
    // Keep the original event-to-commit timer. Record a second, inclusive
    // interval through a synchronous layout read on exactly the same action.
    const layout = name === 'Search' || name === 'Restore'
    if (layout) q('.table').getBoundingClientRect()
    const start = performance.now()
    action()
    await Promise.resolve()
    times[name] = (performance.now() - start) * 1000
    if (layout) {
      q('.table').getBoundingClientRect()
      times['Layout' + name] = (performance.now() - start) * 1000
      // Also give the engine a rendering opportunity for visible descendants.
      // Two animation callbacks are a scheduling boundary, not a paint clock.
      await paint()
      await paint()
      times['Frames' + name] = (performance.now() - start) * 1000
    }
    if (trace) finish()
  }
  // Reply delivery crosses a promise boundary. Observe completion of both
  // the controller and the shared status controls, independent of scheduling.
  function deliver(name, done) {
    const finish = trace && watch(name)
    return new Promise((resolve, reject) => {
      const observer = new MutationObserver(() => {
        if (!done()) return
        times[name] = (performance.now() - start) * 1000
        clearTimeout(timeout)
        observer.disconnect()
        if (trace) finish()
        resolve()
      })
      const timeout = setTimeout(() => {
        observer.disconnect()
        reject(Error(name + ' did not settle in cycle ' + step))
      }, 10000)
      observer.observe(q('#app'), {
        subtree: true,
        childList: true,
        attributes: true,
        characterData: true
      })
      const start = performance.now()
      window.relayWrite.deliver()
    })
  }
  const fields = ['id', 'title', 'notes', 'project', 'priority', 'owner', 'status']
  function compare(actual, expected, where) {
    check(actual.length === expected.length, where + ' issue count')
    for (let i = 0; i < expected.length; i++) {
      for (const field of fields) {
        check(actual[i][field] === expected[i][field], where + ' ' + field + ' at ' + i)
      }
    }
  }
  function validateStorage(value) {
    const persisted = read()
    check(persisted.revision === value.revision, 'Stored revision')
    compare(persisted.issues, value.issues, 'Storage')
  }
  async function prepare(action, changes, accept) {
    const tx = window.relayWrite
    check(tx?.action === action, 'Expected one ' + action)
    check(tx.input.expected === board.revision, 'Expected revision')
    compare(tx.input.issues, changes, 'Proposed board')
    check(status() === 'Saving…', 'Missing pending status')
    validateStorage(board)
    const reply = await tx.persist()
    check(reply.ok === accept, 'Unexpected provider result')
    if (accept) {
      const saved = { revision: board.revision + 1, issues: changes }
      validateStorage(saved)
      window.expectedBoard = board = saved
    } else {
      check(reply.failure.tag === 'Invalid', 'Expected validation refusal')
      validateStorage(board)
    }
  }
  let order = sort.value
  let previous = window.previousNodes
  function verify(items, selected = false, busy = false) {
    const orderBy = {
      Recent: (i) => -i.id,
      Alphabetical: (i) => i.title.toLowerCase(),
      Priority: (i) => i.priority,
      Workflow: (i) => i.status
    }[order]
    const expected = items.slice().sort((a, b) => {
      const x = orderBy(a),
        y = orderBy(b)
      return x === y ? 0 : x < y ? -1 : 1
    })
    const links = document.querySelectorAll('li:not([hidden]) > .issue-link')
    const hidden = document.querySelectorAll('.table li[hidden]')
    if (hidden.length) {
      check(hidden.length + links.length === board.issues.length, 'Incorrect retained board size')
      check(getComputedStyle(hidden[0]).display === 'none', 'Hidden row still occupies space')
      check(!q('li[hidden].selected,li[hidden] input:checked'), 'Hidden selection')
    }
    if (links.length) check(links[0].getClientRects().length > 0, 'Matched row is hidden')
    check(links.length === expected.length && +q('h1 small').textContent === links.length, 'DOM count')
    check(q('footer').textContent === links.length + ' of 1000 issues', 'Footer')
    check(all.checked === selected && all.disabled === busy, 'Selection state')
    const nodes = new Map()
    expected.forEach((item, pos) => {
      const link = links[pos]
      const id = 'FR-' + item.id
      const checkbox = link.previousElementSibling
      if (previous?.has(item.id)) check(link === previous.get(item.id), 'Remounted ' + id)
      nodes.set(item.id, link)
      const [number, subject, stage, priority, project, owner] = link.children
      check(
        link.hash === '#' + id &&
          number.textContent === id &&
          subject.textContent === item.title &&
          stage.classList.contains('s' + item.status) &&
          priority.classList.contains('n' + item.priority) &&
          project.firstElementChild.classList.contains('p' + item.project) &&
          owner.classList.contains('a' + item.owner) &&
          checkbox.checked === selected &&
          checkbox.parentElement.classList.contains('selected') === selected &&
          checkbox.matches(':disabled') === busy,
        'Unexpected ' + id + ' at index ' + pos
      )
    })
    window.previousNodes = previous = nodes
  }

  await document.fonts.ready
  await paint()
  validateStorage(board)
  verify(source)
  search.focus()
  const query = step % 2 ? 'fr-10' : 'FR-11'
  await measure('Search', () => write(search, query))
  verify(source.filter((i) => ('fr-' + i.id).includes(query.toLowerCase())))
  check(search === document.activeElement && search.value === query, 'Search lost focus or input')
  await measure('Restore', () => write(search, ''))
  verify(source)
  check(search === document.activeElement && !search.value, 'Restore lost focus or input')
  order = ['Priority', 'Alphabetical', 'Workflow', 'Recent'][step % 4]
  sort.focus()
  await measure('Sort', () => write(sort, order))
  verify(source)
  check(sort === document.activeElement && sort.value === order, 'Sort focus or value')
  const target = source[(step * 173 + 101) % source.length]
  const link = previous.get(target.id)
  link.focus()
  await measure('Open', () => link.click())
  const title = part('title')
  check(title?.value === target.title && document.activeElement === title, 'Open editor')
  check(location.hash === link.hash && part('save').disabled, 'Route or clean editor')
  check(q('textarea').value === target.notes, 'Wrong issue description')
  await measure('Edit', () => write(title, 'X'))
  check(document.activeElement === title && title.value === 'X' && !part('save').disabled, 'Edit title')
  verify(source)
  check(submitted(target).textContent === target.title, 'Unsaved title changed the board')
  const proposed = (value) => [...source.filter((i) => i !== target), { ...target, title: value }]
  await measure('RejectedSave', () => part('save').click())
  check(
    submitted(target).textContent === 'X' && part('savingTitle')?.textContent === 'X',
    'Optimistic title'
  )
  verify(proposed('X'), false, true)
  await prepare('save', proposed('X'), false)
  await deliver('Rollback', () => part('title') && q('.alerts [role=alert]') && status() !== 'Saving…')
  check(
    q('.alerts [role=alert] span').textContent === 'Use 3–120 characters for the title.',
    'Error message'
  )
  check(part('title').value === 'X' && !part('save').disabled, 'Draft lost after rejection')
  verify(source)
  await paint()
  check(part('title') === document.activeElement, 'Focus after rejection')
  const next = 'Updated title ' + step
  write(part('title'), next)
  await Promise.resolve()
  await measure('Save', () => part('save').click())
  const updated = proposed(next)
  check(
    submitted(target).textContent === next && part('savingTitle')?.textContent === next,
    'Optimistic retry'
  )
  verify(updated, false, true)
  await prepare('save', updated, true)
  await deliver('Confirm', () => !part('editor') && status() === 'Issue saved')
  check(
    !location.hash && document.activeElement === link && !q('.alerts [role=alert]'),
    'Return to issue'
  )
  verify(updated)
  all.click()
  await Promise.resolve()
  verify(updated, true)
  const bulk = q('.bulk [aria-label="Set assignee"]')
  const owner = step % 2 ? 3 : 2
  const byId = new Map(updated.map((i) => [i.id, i]))
  const assigned = [...previous.keys()].map((id) => ({ ...byId.get(id), owner }))
  await measure('Bulk', () => write(bulk, String(owner)))
  verify(assigned, true, true)
  await prepare('bulk', assigned, true)
  await deliver('BulkConfirm', () => !q('.bulk') && status() === '1000 updated')
  verify(assigned)
  const counts = [...document.querySelectorAll('nav small')].map((el) => +el.textContent)
  check(counts.join(',') === '1000,0,0,250,250,250,250', 'Sidebar totals')
  window.removeEventListener('relay-update', record)
  check(
    phases.join(',') ===
      'save/optimistic,save/rolledBack,save/optimistic,save/confirmed,bulk/optimistic,bulk/confirmed',
    'Mutation history'
  )
  check(!window.relayWrite && !q('.alerts [role=alert]'), 'Unresolved write')
  return trace ? changes : times
}
