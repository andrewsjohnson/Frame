import React, { useState, useLayoutEffect, useRef } from 'react'
import { styleRows, styleReplacement, addStyle, emitCSS } from '../src/index.mjs'

export const nodeKey = (v, path) => JSON.stringify([path, v.kind, v.id])
const defaults = {
  padding: '12px',
  radius: '10px',
  background: '#243648',
  color: '#82e6ce',
  fontSize: '16px',
  opacity: '0.9',
  gap: '12px'
}
function controls(model) {
  const list = []
  for (const [path, m] of model.active) {
    function walk(nodes) {
      for (const node of nodes) {
        if (!node.component && !node.slot) {
          const text = node.part ?? node.args.label ?? node.args.text
          const label = node.kind + (text ? ' · ' + String(text).slice(0, 26) : '')
          list.push({ node, key: nodeKey(node, path), label })
        }
        walk(node.children)
      }
    }
    walk(m.getSnapshot().view)
  }
  return list
}
function NumberField({ label, value, type, change }) {
  const len = type === 'Length'
  const low = type === 'Columns' ? 1 : 0
  const high = type === 'Opacity' ? 1 : type === 'Scale' ? 10 : type === 'Columns' ? 64 : 4096
  const step = type === 'Opacity' || type === 'Scale' ? 0.05 : 1
  const [draft, setDraft] = useState('')
  const focused = useRef(false)
  const n = parseFloat(value)
  return (
    <span className="number-input">
      <input
        type="number"
        min={low}
        max={high}
        step={step}
        aria-label={label}
        value={focused.current ? draft : n}
        onFocus={() => {
          focused.current = true
          setDraft(String(n))
        }}
        onBlur={() => {
          focused.current = false
          setDraft('')
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur()
        }}
        onChange={(e) => {
          const v = e.target.value
          setDraft(v)
          if (v !== '' && +v >= low && +v <= high && (step !== 1 || Number.isInteger(+v)))
            change(Number(v) + (len ? 'px' : ''))
        }}
      />
      {len && <span>px</span>}
    </span>
  )
}
function Field({ row, label, apply }) {
  const change = (raw) => apply(row, raw)
  if (row.type === 'Color')
    return (
      <label className="paint-input">
        <input
          type="color"
          aria-label={label}
          value={row.raw.toLowerCase()}
          onChange={(e) => change(e.currentTarget.value)}
        />
        {row.raw}
      </label>
    )
  return <NumberField label={label} type={row.type} value={row.raw} change={change} />
}
const propNames = {
  radius: 'borderRadius',
  background: 'backgroundColor',
  weight: 'fontWeight',
  align: 'alignItems',
  justify: 'justifyContent',
  columns: 'gridTemplateColumns',
  shadow: 'boxShadow',
  wrap: 'flexWrap',
  paddingX: 'paddingLeft',
  paddingY: 'paddingTop'
}
function hex(s) {
  const parts = s.match(/^rgb\((\d+), (\d+), (\d+)\)$/)
  return parts
    ? '#' +
        parts
          .slice(1)
          .map((n) => (+n).toString(16).padStart(2, '0'))
          .join('')
    : s
}
export function StylePanel({
  model,
  output,
  pick,
  setPick,
  selection,
  setSelection,
  mode,
  setMode,
  onCode,
  edit,
  sourceMatches,
  I
}) {
  const [error, setError] = useState('')
  const [computed, setComputed] = useState({})
  const [inherited, setInherited] = useState({})
  const [css, setCss] = useState(false)
  const [refresh, reload] = useState(0)
  const [undo, setUndo] = useState([])
  const all = controls(model)
  const selected =
    all.find((x) => x.key === selection) ??
    all.find((x) => x.node.part === 'card') ??
    all.find((x) => x.node.appearance) ??
    all[0]
  const node = selected?.node,
    key = selected?.key
  const source = model.source,
    ir = model.ir
  const context = inherited.key === key ? inherited : {}
  const selectedMode = node?.mode ?? context.mode ?? mode
  const scheme =
    selectedMode === 'auto'
      ? matchMedia('(prefers-color-scheme:dark)').matches
        ? 'dark'
        : 'light'
      : selectedMode
  const rows = node ? styleRows(node, source, ir, context.themes ?? node.skin, scheme) : []
  useLayoutEffect(() => {
    const root = output.current
    if (!root) return
    const changed = new MutationObserver(() => reload((x) => x + 1))
    changed.observe(root, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['data-frame-select', 'data-frame-theme', 'data-frame-mode', 'class']
    })
    return () => changed.disconnect()
  }, [model.n])
  useLayoutEffect(() => {
    const el = [...output.current.querySelectorAll('[data-frame-select]')].find(
      (x) => x.dataset.frameSelect === key
    )
    if (!el) return
    // Follow the actual DOM ancestry through nested Frame components.
    const themes = []
    for (let p = el; p && p !== output.current; p = p.parentElement)
      if (p.dataset.frameTheme) themes.push(p.dataset.frameTheme)
    setInherited({ key, themes, mode: el.closest('[data-frame-mode]')?.dataset.frameMode })
    el.dataset.framePicked = 'yes'
    function measure() {
      if (!el.isConnected) return
      const style = getComputedStyle(el)
      const vals = {}
      for (const row of rows) {
        const v = style[propNames[row.origin] ?? row.origin]
        if (v) vals[row.origin] = hex(v)
      }
      setComputed((old) => (JSON.stringify(old) === JSON.stringify(vals) ? old : vals))
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    const query = matchMedia('(prefers-color-scheme:dark)')
    const update = () => reload((x) => x + 1)
    query.addEventListener('change', update)
    el.addEventListener('transitionend', measure)
    return () => {
      ro.disconnect()
      delete el.dataset.framePicked
      el.removeEventListener('transitionend', measure)
      query.removeEventListener('change', update)
    }
  }, [node, key, model.n, mode, refresh])
  function write(next) {
    if (!sourceMatches || next === source) return
    edit(next)
    setUndo((us) => [...us.slice(-19), { before: source, after: next }])
    setError('')
  }
  function apply(row, raw) {
    try {
      write(styleReplacement(source, row, raw))
    } catch (e) {
      setError(e.message)
    }
  }
  const last = undo.at(-1)
  const unused = Object.keys(defaults).filter(
    (k) =>
      (k !== 'gap' || ['Row', 'Grid', 'Column'].includes(node?.kind)) &&
      !rows.some((r) => r.origin === k && !r.when)
  )
  function add(e) {
    const name = e.currentTarget.value
    if (!name) return
    try {
      write(addStyle(source, node, name, defaults[name]))
    } catch (err) {
      setError(err.message)
    }
  }
  const line = (at) => model.fileLabel?.(at) ?? 'Line ' + source.slice(0, at).split('\n').length
  return (
    <div className="styles-tool">
      <div className="style-actions">
        <button
          type="button"
          title="Pick a control in Preview"
          aria-label="Pick a control"
          aria-pressed={pick}
          onClick={() => setPick(!pick)}
        >
          <I name="inspect" />
          {pick ? 'Cancel' : 'Pick'}
        </button>
        <select
          aria-label="Inspected control"
          value={key ?? ''}
          onChange={(e) => {
            setSelection(e.target.value)
            setPick(false)
          }}
        >
          {all.map((x, i) => (
            <option key={x.key} value={x.key}>
              {x.label}
            </option>
          ))}
        </select>
        <select aria-label="Preview theme mode" value={mode} onChange={(e) => setMode(e.target.value)}>
          <option value="auto">Auto</option>
          <option value="light">Light</option>
          <option value="dark">Dark</option>
        </select>
        <button
          className="css-view"
          aria-label="Generated CSS"
          aria-pressed={css}
          onClick={() => setCss(!css)}
        >
          CSS
        </button>
      </div>
      {pick && (
        <div className="picker-note" role="status">
          Select a control in Preview. Press Escape to cancel.
        </div>
      )}
      {error && (
        <div className="bad" role="alert">
          {error}
        </div>
      )}
      {!sourceMatches ? (
        <div className="picker-note">Apply or fix the current source to edit styles.</div>
      ) : css ? (
        <pre className="generated-css">{emitCSS(ir).replaceAll('}', '}\n')}</pre>
      ) : !node ? (
        <div className="picker-note">No controls are visible.</div>
      ) : (
        <>
          <div className="style-meta">
            <button
              className="jump-style"
              onClick={() => onCode(node.site, node.site + node.kind.length)}
            >
              {node.kind} · {line(node.site)}
            </button>
            <span className="grow" />
            {last && last.after === source && (
              <button
                onClick={() => {
                  edit(last.before)
                  setUndo(undo.slice(0, -1))
                  setError('')
                }}
              >
                Undo style
              </button>
            )}
            {unused.length > 0 && (
              <select aria-label="Add property" value="" onChange={add}>
                <option value="">+ Property</option>
                {unused.map((k) => (
                  <option key={k} value={k}>
                    {k}
                  </option>
                ))}
              </select>
            )}
          </div>
          {rows.map((row, i) => {
            const label = row.origin + (row.when ? ' · ' + row.when : '')
            const def = row.definition
            return (
              <div className="style-value" key={label + i}>
                <button
                  className="jump-style"
                  title={'Go to ' + line(row.at)}
                  onClick={() => onCode(row.at, row.end)}
                >
                  {row.origin}
                  {row.when && <small>{row.when}</small>}
                </button>
                {row.options.length ? (
                  <select
                    aria-label={label + ' token'}
                    value={row.token}
                    onChange={(e) => apply(row, e.currentTarget.value)}
                  >
                    {row.options.map((t) => (
                      <option key={t}>{t}</option>
                    ))}
                  </select>
                ) : row.literal ? (
                  <Field row={row} label={label} apply={apply} />
                ) : (
                  <code title={row.raw}>{row.raw}</code>
                )}
                {def ? (
                  <div
                    className="token-editor"
                    title={'Shared theme value · ' + def.theme + ' · ' + line(def.at)}
                  >
                    <button
                      aria-label={'Go to shared token ' + row.token}
                      onClick={() => onCode(def.at, def.end)}
                    >
                      Shared
                    </button>
                    <Field row={def} label={'Shared ' + row.token} apply={apply} />
                  </div>
                ) : (
                  <span className="computed" title={computed[row.origin]}>
                    {row.when
                      ? row.css?.split(' ').slice(0, 2).join(' ')
                      : (computed[row.origin] ?? row.css)}
                  </span>
                )}
              </div>
            )
          })}
          {!rows.length && (
            <div className="picker-note">Choose + Property to add a style at this call site.</div>
          )}
        </>
      )}
    </div>
  )
}
