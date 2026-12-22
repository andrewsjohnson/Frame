const byId = (id) => document.getElementById(id)
const nav = byId('chapters'),
  menu = byId('toggle'),
  toc = byId('outline'),
  content = byId('content')
const searchBox = document.querySelector('dialog'),
  searchInput = searchBox.querySelector('input'),
  results = byId('results')
const articles = [...content.querySelectorAll('article')]
let current
const index = []
for (const article of articles) {
  const label = article.querySelector('h1').textContent
  let segment
  for (const node of article.children) {
    if (node.matches('h1,h2,h3')) {
      segment = { id: node.id || article.id, label, title: node.textContent, text: '' }
      index.push(segment)
    } else if (segment) segment.text += ' ' + node.textContent.replace(/\s+/g, ' ')
  }
}
function toggle(open) {
  nav.classList.toggle('open', open)
  menu.setAttribute('aria-expanded', String(open))
}
menu.onclick = () => toggle(!nav.classList.contains('open'))
function anchor(target, label) {
  const el = document.createElement('a')
  el.href = '#' + target
  el.textContent = label
  return el
}
function route() {
  toggle(false)
  const id = location.hash.slice(1)
  if (id === 'content') {
    content.focus()
    return
  }
  const target = byId(id) || byId('why')
  const article = target.closest('article') || byId('why')
  if (current !== article) {
    if (current) current.hidden = true
    current = article
    for (const page of articles) page.hidden = page !== article
    document.title = article.querySelector('h1').textContent + ' · Frame'
    for (const a of nav.querySelectorAll('a')) {
      if (a.hash === '#' + article.id) {
        a.setAttribute('aria-current', 'page')
        nav.scrollTop = a.offsetTop - nav.offsetHeight / 2
      } else a.removeAttribute('aria-current')
    }
    toc.replaceChildren()
    const headings = article.querySelectorAll('h2[id]')
    if (headings.length) {
      const h = document.createElement('h2')
      h.textContent = 'On this page'
      toc.append(h)
      for (const node of headings) toc.append(anchor(node.id, node.textContent))
    } else {
      toc.append(anchor('why', 'Why Frame?'), anchor('start', 'Your first app'))
    }
  }
  if (id) content.focus({ preventScroll: true })
  if (target === article) window.scrollTo(0, 0)
  else target.scrollIntoView()
}
window.addEventListener('hashchange', route)
nav.addEventListener('click', (e) => {
  if (e.target.closest('a')) toggle(false)
})
function findMatches() {
  const term = searchInput.value.toLowerCase().trim()
  const words = term.split(/\s+/)
  results.replaceChildren()
  const matches = index
    .map((row) => {
      const title = row.title.toLowerCase(),
        body = (row.label + ' ' + row.text).toLowerCase()
      const hits = words.every((w) => title.includes(w) || body.includes(w))
      const rank =
        (title.includes(term) ? 5 : 0) +
        (body.includes(term) ? 1 : 0) +
        (row.label === row.title ? 2 : 0)
      return { row, hits, rank }
    })
    .filter((x) => x.hits)
    .sort((a, b) => b.rank - a.rank)
  for (const { row } of matches.slice(0, 24)) {
    const a = anchor(row.id, row.title)
    const small = document.createElement('small')
    const at = row.text.toLowerCase().indexOf(words[0])
    const start = Math.max(0, at - 38)
    small.textContent =
      (row.label === row.title ? '' : row.label + '  ·  ') +
      (start ? '…' : '') +
      row.text.slice(start, start + 125)
    a.append(small)
    a.onclick = () => {
      searchBox.close()
      if (a.hash === location.hash) route()
    }
    results.append(a)
  }
  if (!results.children.length)
    results.textContent = 'No matching chapter. Try “effects”, “testing” or “React”.'
}
function search() {
  toggle(false)
  searchBox.showModal()
  searchInput.value = ''
  findMatches()
  searchInput.focus()
}
byId('find').onclick = search
byId('close').onclick = () => searchBox.close()
searchInput.oninput = findMatches
window.addEventListener('keydown', (e) => {
  if (e.isComposing || e.keyCode === 229) return
  if (searchBox.open) {
    if (e.target === searchInput && e.key === 'Enter') results.querySelector('a')?.click()
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      const item = e.target.closest('a')
      const target =
        e.key === 'ArrowDown'
          ? item
            ? item.nextElementSibling
            : results.firstElementChild
          : item?.previousElementSibling
      if (target) target.focus()
      else if (e.key === 'ArrowUp') searchInput.focus()
    }
    return
  }
  if (e.key === 'Escape' && nav.classList.contains('open')) {
    toggle(false)
    menu.focus()
  }
  if (e.target.matches('input,textarea,select,[contenteditable]')) return
  if ((e.key === '/' && !e.ctrlKey && !e.metaKey) || ((e.metaKey || e.ctrlKey) && e.key === 'k')) {
    e.preventDefault()
    search()
  }
})
for (const b of document.querySelectorAll('.copy')) {
  b.onclick = async () => {
    const code = b.closest('.block').querySelector('code')
    try {
      await navigator.clipboard.writeText(code.textContent)
      b.textContent = 'Copied'
    } catch {
      const range = document.createRange()
      range.selectNodeContents(code)
      const selection = getSelection()
      selection.removeAllRanges()
      selection.addRange(range)
      b.textContent = 'Selected'
    }
    setTimeout(() => (b.textContent = 'Copy'), 1800)
  }
}
let respond
const reject = byId('reject'),
  accept = byId('accept'),
  pending = byId('pending')
const Draft = editor({
  actions: {
    'titles.save': ({ value }) =>
      new Promise((resolve) => {
        pending.textContent = 'Save “' + value + '”?'
        reject.disabled = accept.disabled = false
        respond = (ok) => {
          if (!respond) return
          respond = null
          reject.disabled = accept.disabled = true
          pending.textContent = ok
            ? 'Accepted. The new title is saved.'
            : 'Rejected. The prior title is back.'
          resolve(ok ? { ok: true, value } : { ok: false, failure: { tag: 'Conflict', values: [] } })
          byId('editor').querySelector('input').focus()
        }
      })
  }
})
reject.onclick = () => respond?.(false)
accept.onclick = () => respond?.(true)
createRoot(byId('editor')).render(React.createElement(Draft))
createRoot(byId('score')).render(React.createElement(Score))
createRoot(byId('counter')).render(React.createElement(Counter))
route()

createRoot(byId('slider')).render(React.createElement(Step))
for (const name of ['frame', 'react']) {
  byId('as-' + name).onclick = () => {
    for (const target of ['frame', 'react']) {
      byId(target + '-source').hidden = name !== target
      byId('as-' + target).setAttribute('aria-pressed', String(name === target))
    }
  }
}
