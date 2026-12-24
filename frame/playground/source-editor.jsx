import React, { useState, useRef, useEffect, useLayoutEffect } from 'react'
import { formatFrame } from '../src/format.mjs'
import { complete } from '../src/index.mjs'

function marked(line, problems, highlight) {
  if (!problems?.length) return highlight(line)
  const out = []
  let start = 0
  for (const issue of problems) {
    const left = issue.column - 1
    const end = left + issue.end - issue.at
    out.push(<React.Fragment key={'s' + left}>{highlight(line.slice(start, left))}</React.Fragment>)
    out.push(
      <span className="squiggle" key={'e' + left}>
        {line.slice(left, end) || '\u00a0'}
      </span>
    )
    start = end
  }
  out.push(<React.Fragment key="rest">{highlight(line.slice(start))}</React.Fragment>)
  out.push(
    <span key="inline" className="inline-note">
      {problems[0].message}
    </span>
  )
  return out
}

function signatureText(signature, parameter) {
  if (!parameter) return signature
  const from = signature.indexOf(parameter + ':')
  if (from < 0) return signature
  const to = from + signature.slice(from).search(/[,)]/)
  return (
    <>
      {signature.slice(0, from)}
      <b>{signature.slice(from, to)}</b>
      {signature.slice(to)}
    </>
  )
}

export default function Editor({
  format,
  test = false,
  editorLabel = 'Frame source',
  completeSource = complete,
  statusLabel = 'Compiled',
  source,
  file,
  tabId,
  positions,
  onNavigate,
  getDefinition,
  onEdit,
  run,
  problems,
  jump,
  auto,
  ir,
  applied,
  suggest,
  I,
  highlight
}) {
  const field = useRef(),
    mirror = useRef(),
    gutter = useRef(),
    popup = useRef(),
    locked = useRef(false)
  const [menu, setMenu] = useState(null),
    [choice, setChoice] = useState(0)
  const [pos, setPos] = useState([1, 1])
  const [notice, setNotice] = useState(null)
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(null), 2200)
    return () => clearTimeout(timer)
  }, [notice])
  const [problemIndex, setProblem] = useState(0)
  const issue = problems[problemIndex] || problems[0]
  const canFix = issue?.fix && issue.file === file
  const lines = source.split('\n')
  const byLine = new Map()
  for (const e of problems) {
    if (e.file !== file) continue
    if (!byLine.has(e.line)) byLine.set(e.line, [])
    byLine.get(e.line).push(e)
  }
  function place() {
    const tip = popup.current,
      t = field.current
    if (!tip || !t) return
    const box = t.parentElement,
      style = getComputedStyle(t)
    const before = t.value.slice(0, t.selectionStart).split('\n')
    const line = mirror.current.children[before.length - 1]
    if (!line) return
    // Measure text in the same highlighted, scrolled line as the textarea.
    const range = document.createRange()
    const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT)
    let col = before.at(-1).length,
      n
    while ((n = walker.nextNode()) && n.length < col) col -= n.length
    const rect = box.getBoundingClientRect()
    let x = t.offsetLeft
    if (n) {
      range.setStart(n, Math.min(col, n.length))
      range.collapse(true)
      const r = range.getBoundingClientRect()
      if (r.height) x = r.left - rect.left
    }
    const h = parseFloat(style.lineHeight)
    const y = parseFloat(style.paddingTop) + (before.length - 1) * h - t.scrollTop
    const below = rect.height - y - h - 7,
      above = y - 6
    const down = below >= Math.min(245, above)
    tip.style.maxHeight = Math.max(64, Math.min(320, down ? below : above)) + 'px'
    tip.classList.toggle('compact', Math.max(above, below) < 142)
    tip.style.top =
      Math.max(
        2,
        Math.min(rect.height - tip.offsetHeight - 3, down ? y + h + 3 : y - tip.offsetHeight - 3)
      ) + 'px'
    tip.style.left = Math.max(5, Math.min(rect.width - tip.offsetWidth - 8, x - 12)) + 'px'
    tip.style.visibility = y + h < 0 || y > rect.height ? 'hidden' : 'visible'
  }
  function sync() {
    const t = field.current
    mirror.current.style.transform = 'translate(' + -t.scrollLeft + 'px,' + -t.scrollTop + 'px)'
    gutter.current.style.transform = 'translateY(' + -t.scrollTop + 'px)'
    place()
  }
  function caret() {
    const t = field.current
    const a = t.value.slice(0, t.selectionStart).split('\n')
    setPos([a.length, a.at(-1).length + 1])
    const found = problems.findIndex((e) => e.file === file && e.line === a.length)
    if (found >= 0) setProblem(found)
  }
  function offer(manual = false) {
    const t = field.current
    const before = t.value.slice(0, t.selectionStart)
    const slot = /(?:\(|,|:|\bbind|\bslot)\s*$/.test(before)
    if (!manual && (t.selectionStart !== t.selectionEnd || (!slot && !/[.\w]$/.test(before)))) {
      setMenu(null)
      return
    }
    const c = completeSource(t.value, t.selectionStart, { ir, explicit: manual || slot })
    if (
      !manual &&
      (!c.items.length ||
        (slot && !c.signature && !before.trimEnd().endsWith(':')) ||
        (c.items.length === 1 &&
          c.prefix === c.items[0].name &&
          !c.items[0].text.startsWith(c.prefix + '(')))
    ) {
      setMenu(null)
      return
    }
    setChoice(0)
    setMenu({ ...c, manual, items: c.items.slice(0, 60) })
  }
  function insert(from, to, text, select = [text.length, text.length]) {
    const t = field.current
    const expected = t.value.slice(0, from) + text + t.value.slice(to)
    setMenu(null)
    if (expected.length > t.maxLength) return
    t.focus({ preventScroll: true })
    locked.current = true
    try {
      t.setSelectionRange(from, to)
      // Native insertion preserves the browser's undo stack when supported.
      try {
        document.execCommand?.('insertText', false, text)
      } catch {}
      if (t.value !== expected) t.value = expected
      if (expected !== source) onEdit(expected)
      t.setSelectionRange(from + select[0], from + select[1])
    } finally {
      locked.current = false
    }
    caret()
    sync()
  }
  function applyFormat() {
    const t = field.current
    setMenu(null)
    try {
      const next = formatFrame(t.value, { test })
      if (next === t.value) {
        setNotice({ text: 'Already formatted' })
        return
      }
      if (next.length > t.maxLength) {
        setNotice({ text: 'File too large', error: true })
        return
      }
      // Re-anchor both ends of a selection by their non-space characters.
      // No identifiers or comments are rewritten by the formatter.
      const map = (offset) => {
        if (offset === t.value.length) return next.length
        const count = t.value.slice(0, offset).replace(/\s/g, '').length
        let at = 0,
          seen = 0
        while (at < next.length && seen < count) if (!/\s/.test(next[at++])) seen++
        if (t.value[offset] && !/\s/.test(t.value[offset]))
          while (at < next.length && /\s/.test(next[at])) at++
        return at
      }
      const selection = [map(t.selectionStart), map(t.selectionEnd)]
      insert(0, t.value.length, next, selection)
      setNotice({ text: 'Formatted' })
    } catch (error) {
      if (Number.isInteger(error.at)) jump.current(error.at)
      setNotice({ text: 'Check syntax first', error: true })
    }
  }
  function accept(item) {
    if (!item || !menu) return
    insert(menu.from, menu.to, item.text, item.select)
    if (
      item.text.endsWith(': ') ||
      item.text === 'bind ' ||
      item.text === 'slot ' ||
      item.text.endsWith('.')
    )
      offer()
  }
  function showProblem(i) {
    const e = problems[i]
    if (!e) return
    if (e.file !== file) onNavigate(e)
    else jump.current(e.at, e.end)
    setProblem(i)
  }
  function showDefinition(e) {
    const location = getDefinition?.(field.current.selectionStart)
    if (!location) return
    e.preventDefault()
    onNavigate(location)
  }
  function key(e) {
    const t = field.current
    if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return
    if (e.altKey && e.shiftKey && e.code === 'KeyF') {
      e.preventDefault()
      applyFormat()
      return
    }
    if (e.key === 'F12' && getDefinition) return showDefinition(e)
    if (e.key === '.' && (e.ctrlKey || e.metaKey) && canFix) {
      e.preventDefault()
      insert(issue.at, issue.end, issue.fix.text)
      return
    }
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault()
      setMenu(null)
      run()
      return
    }
    if (e.code === 'Space' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault()
      offer(true)
      return
    }
    if (e.key === 'F8' && problems.length) {
      e.preventDefault()
      showProblem((problemIndex + (e.shiftKey ? -1 : 1) + problems.length) % problems.length)
      return
    }
    if (menu) {
      if (e.key === 'Escape') {
        e.preventDefault()
        setMenu(null)
        return
      }
      if (menu.items.length && ['ArrowUp', 'ArrowDown'].includes(e.key)) {
        e.preventDefault()
        setChoice((i) => (i + (e.key === 'ArrowDown' ? 1 : -1) + menu.items.length) % menu.items.length)
        return
      }
      if (
        menu.items.length &&
        !e.shiftKey &&
        (e.key === 'Tab' || (e.key === 'Enter' && (menu.prefix || menu.manual)))
      ) {
        e.preventDefault()
        accept(menu.items[choice])
        return
      }
      if (
        ['ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown', 'Tab', 'Enter'].includes(
          e.key
        ) ||
        e.ctrlKey ||
        e.metaKey
      )
        setMenu(null)
    }
    if ((e.key === 'Tab' || e.key === 'Enter') && !e.shiftKey) {
      e.preventDefault()
      const before = t.value.slice(0, t.selectionStart).split('\n').at(-1)
      const add =
        e.key === 'Tab'
          ? '    '
          : '\n' + (before.match(/^\s*/)?.[0] || '') + (before.trimEnd().endsWith('{') ? '    ' : '')
      insert(t.selectionStart, t.selectionEnd, add)
    }
  }
  useLayoutEffect(() => {
    if (!file) return
    const t = field.current
    const saved = positions.current[file]
    if (saved) {
      t.setSelectionRange(saved.start, saved.end)
      t.scrollTop = saved.top
      t.scrollLeft = saved.left
      caret()
    }
    return () => {
      positions.current[file] = {
        start: t.selectionStart,
        end: t.selectionEnd,
        top: t.scrollTop,
        left: t.scrollLeft
      }
    }
  }, [file])
  useLayoutEffect(() => {
    sync()
    const option = popup.current?.querySelector('[aria-selected=true]')
    if (option) {
      const parent = option.parentElement
      const top = option.offsetTop,
        bottom = top + option.offsetHeight
      if (top < parent.scrollTop) parent.scrollTop = top
      if (bottom > parent.scrollTop + parent.clientHeight)
        parent.scrollTop = bottom - parent.clientHeight
    }
  }, [source, menu, choice, problems])
  useEffect(() => {
    const obs = new ResizeObserver(sync)
    obs.observe(field.current)
    return () => obs.disconnect()
  }, [])
  useLayoutEffect(() => {
    jump.current = (at, end = at) => {
      setMenu(null)
      const t = field.current
      t.focus({ preventScroll: true })
      t.setSelectionRange(at, end)
      const before = source.slice(0, at).split('\n')
      const style = getComputedStyle(t)
      t.scrollTop = Math.max(0, (before.length - 3) * parseFloat(style.lineHeight))
      const canvas = document.createElement('canvas').getContext('2d')
      canvas.font = style.fontSize + ' ' + style.fontFamily
      t.scrollLeft = Math.max(0, canvas.measureText(before.at(-1)).width - t.clientWidth * 0.55)
      caret()
      sync()
    }
    format.current = applyFormat
    suggest.current = () => {
      field.current.focus({ preventScroll: true })
      offer(true)
    }
  })
  return (
    <div
      className="editor-body"
      role={file ? 'tabpanel' : undefined}
      id={file ? 'file-editor' : undefined}
      aria-labelledby={tabId}
    >
      <div className="editor">
        <div className="gutter" aria-hidden="true" ref={gutter}>
          {lines.map((_, i) => (
            <div key={i} className={byLine.has(i + 1) ? 'bad marker' : pos[0] === i + 1 ? 'here' : ''}>
              {i + 1}
            </div>
          ))}
        </div>
        <div className="mirror" aria-hidden="true">
          <div ref={mirror}>
            {lines.map((line, i) => (
              <div
                key={i}
                className={byLine.has(i + 1) ? 'bugline' : pos[0] === i + 1 ? 'active-line' : ''}
              >
                {marked(line, byLine.get(i + 1), highlight)}
                {'\u200b'}
              </div>
            ))}
          </div>
        </div>
        <textarea
          ref={field}
          value={source}
          aria-label={editorLabel}
          aria-invalid={byLine.size > 0}
          aria-describedby={issue ? 'diagnostic' : undefined}
          aria-autocomplete="list"
          aria-controls={menu ? 'suggestions' : undefined}
          aria-activedescendant={menu?.items.length ? 'completion-' + choice : undefined}
          onChange={(e) => {
            if (locked.current) return
            onEdit(e.target.value)
            setProblem(0)
            if (!e.nativeEvent.isComposing && e.nativeEvent.inputType !== 'insertFromPaste') offer()
            else setMenu(null)
            caret()
          }}
          onBlur={() => setMenu(null)}
          onPointerDown={() => setMenu(null)}
          maxLength={100000}
          wrap="off"
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          autoComplete="off"
          onKeyDown={key}
          onClick={(e) => {
            if (e.ctrlKey || e.metaKey) showDefinition(e)
          }}
          onScroll={sync}
          onSelect={caret}
        />
        {menu && (
          <div className="complete" ref={popup} onMouseDown={(e) => e.preventDefault()}>
            {menu.signature && (
              <div className="call-hint">{signatureText(menu.signature, menu.parameter)}</div>
            )}
            <div id="suggestions" role="listbox" aria-label="Completions">
              {menu.items.map((item, i) => (
                <div
                  key={item.name}
                  role="option"
                  aria-label={item.name}
                  aria-selected={i === choice}
                  id={'completion-' + i}
                  onClick={() => accept(item)}
                  title={item.detail || item.text}
                >
                  <span className={'symbol-kind k-' + item.kind}>{item.kind}</span>
                  <strong>{item.name}</strong>
                  <span className="detail">{item.detail}</span>
                </div>
              ))}
              {!menu.items.length && <div className="empty">No suggestions here</div>}
            </div>
            <div className="keys">
              <span>Tab to insert</span>
              <span>Esc to close</span>
            </div>
          </div>
        )}
      </div>
      {issue && (
        <div className={file ? 'diagnostic project-problem' : 'diagnostic'} id="diagnostic" role="alert">
          <button
            className="locate"
            onClick={() => showProblem(problems.indexOf(issue))}
            title="Jump to issue"
          >
            <strong>
              {issue.code} · {issue.file ? issue.file + ' · ' : ''}Line {issue.line}, column{' '}
              {issue.column}
            </strong>
            <span>{issue.message}</span>
            {issue.hint && <small>{issue.hint}</small>}
          </button>
          <div className="repairs">
            {issue.related && (
              <button
                className="related"
                title={issue.related.message}
                onClick={() => onNavigate(issue.related)}
              >
                {issue.related.file} · Line {issue.related.line}
              </button>
            )}
            {canFix && (
              <button className="fix" onClick={() => insert(issue.at, issue.end, issue.fix.text)}>
                {issue.fix.label}
              </button>
            )}
            {problems.length > 1 && (
              <button onClick={() => showProblem((problems.indexOf(issue) + 1) % problems.length)}>
                Next · {problems.indexOf(issue) + 1}/{problems.length}
              </button>
            )}
          </div>
        </div>
      )}
      <div className="status">
        {notice ? (
          <span role="status" className={notice.error ? 'bad' : ''}>
            {notice.text}
          </span>
        ) : (
          <span className={issue ? 'bad' : ''}>
            <I name={issue ? 'x' : 'tick'} size={15} />
            {issue
              ? problems.length + ' issue' + (problems.length === 1 ? '' : 's')
              : applied
                ? statusLabel
                : auto
                  ? 'Checking…'
                  : 'Uncompiled edits'}
          </span>
        )}
        <span>
          Ln {pos[0]}, Col {pos[1]}
        </span>
        <span>{FRAME_TITLE}</span>
      </div>
    </div>
  )
}
