// Bundled by pack-direct-board.mjs using the production React fixture loader.
import { createRoot } from 'react-dom/client'
import { useEffect } from 'react'
import Direct from 'bench:Direct'
import Frame from 'bench:Frame'
import { MemoIssues as Memo } from 'bench:Memo'
import Subscribed from 'bench:Subscribed'
const metrics = ARCHIVED_METRICS
const names = {
  Direct: 'Frame Direct',
  Frame: 'Frame default',
  Memo: 'React.memo',
  Subscribed: 'Subscribed React'
}
const apps = { Direct, Frame, Memo, Subscribed }
const ids = Object.keys(names)
const $ = (id) => document.getElementById(id)
const board = $('board'),
  size = $('size'),
  kind = $('kind'),
  stat = $('stat'),
  result = $('result')
const buttons = [$('run'), $('reset'), kind, size]
function lock(b) {
  for (const el of buttons) el.disabled = b
}
function chart() {
  const index = +stat.value,
    values = metrics[size.value]
  const unit = ['µs', 'ms', 'ms', 'bytes'][index],
    digits = [2, 1, 1, 0][index]
  const max = Math.max(...ids.map((k) => values[k][index]))
  const format = (x) =>
    x.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })
  $('chart').replaceChildren(
    ...ids.map((k) => {
      const row = document.createElement('div'),
        val = values[k][index]
      row.className = 'bar' + (k === kind.value ? ' active' : '')
      row.innerHTML =
        '<span>' +
        names[k] +
        '</span><b><i style="width:' +
        (val / max) * 100 +
        '%"></i></b><strong>' +
        format(val) +
        ' ' +
        unit +
        '</strong>'
      return row
    })
  )
  $('caption').textContent = [
    'Median time per synthetic checkbox edit. The click and state checks exclude paint.',
    'Median time from mounting a fresh board to the first React commit.',
    'Median time to the first React commit on an existing server-rendered board.',
    'Gzipped production build including React and React DOM. Each build was measured separately.'
  ][index]
}
let serial = 0
const root = createRoot(board)
function Board({ App, items }) {
  useEffect(() => {
    lock(false)
    board.scrollTop = 0
  }, [])
  return <App initial={items} />
}
function reset() {
  lock(true)
  chart()
  result.textContent = 'Toggle any row or run a batch.'
  const items = Array.from({ length: +size.value }, (_, i) => ({
    id: 101 + i * 7,
    title: ['Improve keyboard shortcuts', 'Review offline mode', 'Polish editor'][i % 3],
    closed: i % 4 === 0
  }))
  root.render(<Board key={++serial} App={apps[kind.value]} items={items} />)
}
async function run() {
  lock(true)
  try {
    const boxes = [...board.querySelectorAll('input')]
    const before = boxes.map((el) => el.checked)
    const touched = new Set()
    for (let i = 0; i < 64; i++) {
      const j = (i * 37) % boxes.length
      touched.add(j)
      boxes[j].click()
      await Promise.resolve()
    }
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
    const after = [...board.querySelectorAll('input')]
    const open = after.filter((el) => !el.checked).length
    const correct =
      after.length === +size.value &&
      after.every(
        (el, i) => el === boxes[i] && el.checked === (touched.has(i) ? !before[i] : before[i])
      ) &&
      board.querySelector('h2').textContent === open + ' open'
    result.textContent = correct
      ? '64 edits verified. All ' + after.length.toLocaleString('en-US') + ' inputs retained.'
      : 'The board changed unexpectedly. Reset to retry.'
  } finally {
    lock(false)
  }
}
stat.onchange = chart
kind.onchange = size.onchange = $('reset').onclick = reset
$('run').onclick = run
reset()
