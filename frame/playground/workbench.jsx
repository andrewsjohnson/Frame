import React, {
  useEffect,
  useRef,
  useState,
  useLayoutEffect,
  useMemo,
  useSyncExternalStore
} from 'react'
import { createRoot } from 'react-dom/client'
import { renderInsights, describeRenderer, describeField } from '../src/render-insights.mjs'
import { allSteps } from '../src/values.mjs'
import { createServerActions, createDebugSession, emitWasm, projectFileIR } from '../src/index.mjs'
import {
  Library,
  entry,
  fileNames,
  ProjectTabs,
  buildDraft,
  checkDraft,
  sameDraft,
  definitionAt,
  locate,
  editedFile,
  zipProject
} from './project-editor.jsx'
import { ReactPanel, customControls } from './react-panel.jsx'
import { ServerPanel } from './server-panel.jsx'
import { mutationLab } from './mutation-lab.mjs'
import Tidepress from './tidepress.jsx'
import Identity from './identity.jsx'
import TestDesk, { suites } from './suites.jsx'
import Writes from './writes.jsx'
import Arrivals from '../examples/Arrivals.frame'
import { arrivalLab } from './arrivals.mjs'
import Rename from '../examples/Rename.frame'
import Server from '../examples/Server.frame'
import Studio from '../examples/Studio.frame'
import Chains from '../examples/Chains.frame'
import Editor from './source-editor.jsx'
import Timeline from './timeline.jsx'
import { requestLab, Requests, PausedReads } from './requests.jsx'
import { StylePanel, nodeKey } from './style-panel.jsx'
import Styles from '../examples/Styles.frame'
import Search from '../examples/Search.frame'
import Tasks from '../examples/Tasks.frame'
import Gallery from '../examples/Gallery.frame'
import Models from '../examples/Models.frame'
import Trails from '../examples/Trails.frame'
import Content from '../docs/Content.frame'
import Counter from '../examples/Counter.frame'
import Checkout from '../examples/Checkout.frame'
import ParkGuide from '../examples/Guide.frame'
import Exposure from '../examples/Exposure.frame'
import Components from '../examples/Components.frame'
import Scratch from '../examples/Scratch.frame'
import formerRename from './Rename-v012.frame'
import formerStyles from './Styles-v012.frame'
const examples = {
  Rename,
  Arrivals,
  Server,
  Studio,
  Library,
  Chains,
  Styles,
  Search,
  Tasks,
  Gallery,
  Counter,
  Checkout,
  Guide: ParkGuide,
  Content,
  Trails,
  Models,
  Components,
  Exposure,
  Scratch
}
const $ = document
const programKey = 'frame:v1:'
const local = (key, fallback) => {
  try {
    return localStorage.getItem(programKey + key) ?? fallback
  } catch {
    return fallback
  }
}
const remember = (key, val) => {
  try {
    localStorage.setItem(programKey + key, val)
    return true
  } catch {
    return false
  }
}
// A browser may have saved a pristine 0.12 sample on restore. Load new
// samples only on exact equality. No draft is erased or rewritten here.
function readExample(id, src) {
  const saved = local(id, src)
  if (id === 'Styles' && saved === formerStyles) return src
  if (id === 'Rename' && saved === formerRename) return src
  return saved
}
const data = Object.fromEntries(
  Object.entries(examples).map(([id, src]) => [
    id,
    id === 'Library'
      ? Object.fromEntries(fileNames.map((file) => [file, local('Library:' + file, Library[file])]))
      : readExample(id, src)
  ])
)
const lastFile = local('Library:file', entry)
const glyphs = {
  inspect:
    'M9 3H4a1 1 0 0 0-1 1v5m12-6h5a1 1 0 0 1 1 1v5M3 15v5a1 1 0 0 0 1 1h5M9 9l4.6 12 2.2-5.2L21 14Z',
  history: 'M3 11a9 9 0 1 1 2.7 7.4M3 5v6h6M12 7v5l3 2',
  format: 'M3 5h18M8 10h13M8 15h9M3 20h18',
  suggest: 'M4 5h16M4 11h8M4 17h7M15 14l4 4-4 4M19 18h-7',
  backstep: 'M5 5v14M19 5L9 12l10 7Z',
  step: 'M19 5v14M5 5l10 7-10 7Z',
  branch:
    'M6 7v10M6 16c0-7 12-1 12-9M8 5a2 2 0 1 1-4 0 2 2 0 0 1 4 0M20 5a2 2 0 1 1-4 0 2 2 0 0 1 4 0M8 19a2 2 0 1 1-4 0 2 2 0 0 1 4 0',
  run: 'M6.5 4.8a1 1 0 0 1 1.53-.85l11.5 7.2a1 1 0 0 1 0 1.7l-11.5 7.2a1 1 0 0 1-1.53-.85Z',
  restart: 'M3 5v6h6M4 10a8 8 0 1 1 1 7',
  download: 'M12 3v11m-5-5 5 5 5-5M4 14v5a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-5',
  folder: 'M3 5h6l2.5 3H21v11H3Z',
  file: 'M13 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9ZM13 2v7h7M8 13h8M8 17h5',
  book: 'M12 6C9 4 5 4 2 5v14c3-1 7-1 10 1 3-2 7-2 10-1V5c-3-1-7-1-10 1v14',
  eye: 'M2 12Q12 -3 22 12Q12 27 2 12ZM15 12a3 3 0 1 1-6 0a3 3 0 1 1 6 0',
  tick: 'M4 12l5 5L20 6',
  x: 'M6 6l12 12M6 18 18 6',
  code: 'M8 7l-6 5 6 5M16 7l6 5-6 5M14 4l-4 16',
  database: 'M4 6a8 3 0 1 1 16 0 8 3 0 0 1-16 0Zm0 0v12a8 3 0 0 0 16 0V6M4 12a8 3 0 0 0 16 0',
  down: 'M6 9l6 6 6-6',
  expand: 'M9 3H3v6M15 3h6v6M3 15v6h6M21 15v6h-6',
  collapse: 'M3 9h6V3M15 3v6h6M3 15h6v6M21 15h-6v6'
}
function I({ name, size = 17 }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={name === 'run' ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={glyphs[name]} />
    </svg>
  )
}
function Tool({ name, label, onClick, children, more = '', ...props }) {
  return (
    <button className={'tool ' + more} onClick={onClick} aria-label={label} title={label} {...props}>
      <I name={name} />
      {children}
    </button>
  )
}
function highlight(s) {
  const pattern =
    /(\/\/.*$)|("(?:[^"\\]|\\.)*")|(\b(?:import|export|from|as|test|expect|advance|enter|into|press|take|resolve|reject|with|absent|enabled|disabled|mount|none|calls|server|client|optimistic|invalidates|react|slot|component|resource|source|theme|style|when|web|model|own|type|match|for|in|record|fn|return|state|let|view|bind|if|else|edit|action|single|try|await|latest|parallel|throws|recover|retry|fail|after|perform|key|true|false)\b)|(\b[A-Z]\w*\b)|(#[\da-fA-F]{6}|\b\d+\b)|(\b[a-z_]\w*(?=\())|(\b\w+(?=:))/g
  let last = 0,
    out = []
  for (const m of s.matchAll(pattern)) {
    out.push(s.slice(last, m.index))
    const c = ['', 'comment', 'string', 'keyword', 'type', 'number', 'function', 'label'][
      m.findIndex((x, i) => i > 0 && x !== undefined)
    ]
    out.push(
      <span key={m.index} className={c}>
        {m[0]}
      </span>
    )
    last = m.index + m[0].length
  }
  out.push(s.slice(last))
  return out
}
let notify = () => {}
let pending = null,
  paused = false,
  last = null,
  paints = 0,
  serial = 0,
  live
const store = {
  write(value, { signal }) {
    if (pending) throw Error('The playground disk is busy')
    return new Promise((resolve, reject) => {
      const item = { value, resolve, reject }
      pending = item
      signal.addEventListener(
        'abort',
        () => {
          if (pending === item) settle(false, 'Cancelled')
        },
        { once: true }
      )
      if (!paused)
        item.timer = setTimeout(() => {
          if (pending === item) settle(true)
        }, 780)
      notify()
    })
  }
}
function settle(ok, message) {
  if (!pending) return
  const item = pending
  clearTimeout(item.timer)
  pending = null
  if (ok) {
    try {
      localStorage.setItem(programKey + 'disk:' + live.id, JSON.stringify(item.value))
      last = item.value
      item.resolve()
    } catch {
      item.reject(Error('Browser storage unavailable'))
    }
  } else item.reject(Error(message || 'Simulated write failure'))
  notify()
}
let report = () => {}
function prepare(id, draft, preserve) {
  const build = buildDraft(draft)
  const { ir } = build
  const prior = preserve && live?.id === id ? live : null
  if (prior && prior.debug.restyle(ir)) {
    live = { ...prior, ...build }
    return
  }
  const writes = ir.sources.some((s) => s.mutation)
    ? mutationLab(ir, createServerActions, () => notify(), prior?.writes?.title)
    : null
  const lab = requestLab(() => notify(), writes)
  const arrivals = id === 'Arrivals' ? arrivalLab(() => notify()) : null
  const config = {
    store,
    inspect: nodeKey,
    sources: {
      ...(arrivals && { 'transit.arrival': arrivals.read }),
      'api.search': lab.search,
      'archive.featured': async () => 'Ocean',
      'api.title': lab.title
    },
    actions: writes ? { 'catalog.rename': writes.rename } : undefined,
    onMutation: writes?.track,
    onResource: lab.track,
    onError: (e) => report(e),
    onPaint: () => {
      paints++
      notify()
    }
  }
  const debug = createDebugSession(React, ir, { ...config, onHistory: () => notify() }, prior)
  const session = debug.session
  const old = live
  live = {
    id,
    ...session,
    ...build,
    debug,
    lab,
    arrivals,
    writes,
    server: ir.components.some((c) => c.placement === 'server' && c.name === ir.entry),
    interop: ir.version === 7 || ir.components.some((c) => c.react),
    reads: ir.components.some((c) => c.fields.some((d) => d.k === 'resource')),
    n: ++serial,
    async: ir.components.some((c) =>
      c.actions.some((a) =>
        allSteps(a.steps).some((s) => s.k === 'await' && s.value.name === 'store.write')
      )
    )
  }
  old?.debug.dispose()
  old?.lab.close()
  old?.writes?.close()
  if (pending) settle(false, 'Reloaded')
  paints = 0
  try {
    last = JSON.parse(local('disk:' + id, 'null'))
  } catch {
    last = null
  }
}
function Value({ v }) {
  if (typeof v === 'function') return <span className="dim">Pure function</span>
  if (v?.kind === 'Paths') return <span className="dim">{v.count} paths</span>
  if (Array.isArray(v))
    return (
      <span className="items">
        {v.slice(0, 6).map((x, i) => (
          <Value key={i} v={x} />
        ))}
        {v.length > 6 ? '… ' + (v.length - 6) + ' more' : !v.length ? '[]' : null}
      </span>
    )
  if (v?.tag && Array.isArray(v.values))
    return (
      <span className="v">
        {v.tag}
        {v.values.length > 0 && (
          <>
            {' '}
            (<Value v={v.values} />)
          </>
        )}
      </span>
    )
  if (typeof v === 'object' && v !== null)
    return (
      <span className="object">
        {Object.entries(v).map(([k, x]) => (
          <span key={k}>
            {k} <Value v={x} />
          </span>
        ))}
      </span>
    )
  if (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v))
    return (
      <span className="v">
        <i style={{ backgroundColor: v }} />
        {v}
      </span>
    )
  return <span className={typeof v === 'boolean' ? 'keyword' : 'number'}>{String(v)}</span>
}
function saveFile(bytes, name, type) {
  const url = URL.createObjectURL(new Blob([bytes], { type }))
  const link = $.createElement('a')
  link.href = url
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 5000)
}
function Updates({ ir, snapshot }) {
  const info = useMemo(() => renderInsights(ir), [ir])
  if (!info) return <p>Open a component to inspect its updates.</p>
  const values = { ...snapshot.props, ...snapshot.state, ...snapshot.derived }
  return (
    <section aria-label="Update impact" className="frame-impact">
      <div className="plan">{describeRenderer(info)}</div>
      {info.fields.length > 0 && (
        <table>
          <thead>
            <tr>
              <th scope="col">Field</th>
              <th scope="col">Possible updates</th>
            </tr>
          </thead>
          <tbody>
            {info.fields.map((field) => {
              const status = snapshot.status?.[field.name]
              const value = info.writes?.includes(field.name) && status
                ? status.pending ? 'pending' : status.error ? 'failed' : 'idle'
                : values[field.name]
              return (
                <tr key={field.name}>
                  <th scope="row">
                    {field.name.replace('$', '.')}
                    {['number', 'boolean', 'string'].includes(typeof value) && (
                      <span>{' '}{String(value).slice(0, 32)}{String(value).length > 32 ? '…' : ''}</span>
                    )}
                  </th>
                  <td>{describeField(field)}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      )}
      {info.renderer === 'local' && (
        <p>
            {info.fields.some((field) => field.conditions > 0) &&
              'Counts include both branches. Only the active branch updates. '}
            Open Computations to see how often derived values ran.
          </p>
      )}
    </section>
  )
}

function Inspector({ s, model, tab, setTab, settings, custom, setCustom, onHistory, travel }) {
  const tabs = [
    ...(model.writes ? ['Writes'] : []),
    ...(model.server ? ['Server'] : model.interop ? ['React'] : []),
    ...(model.reads ? ['Requests'] : []),
    'Styles',
    'State',
    'Updates',
    'Computations',
    ...(model.async ? ['Storage'] : [])
  ]
  const active = tabs.includes(tab) ? tab : 'State'
  const display = model.debug.inspectSnapshot(s)
  return (
    <div className="inspector">
      <div className="inspect-head">
        {tabs.map((t) => (
          <button key={t} aria-pressed={active === t} onClick={() => setTab(t)}>
            {t}
          </button>
        ))}
      </div>
      <div className="readings">
        {active === 'Writes' && <Writes model={model} onHistory={onHistory} travel={travel} />}
        {active === 'Server' && <ServerPanel model={model} {...settings} saveFile={saveFile} />}
        {active === 'React' && (
          <ReactPanel
            model={model}
            {...settings}
            saveFile={saveFile}
            custom={custom}
            setCustom={setCustom}
          />
        )}
        {active === 'Styles' && <StylePanel model={model} {...settings} I={I} />}
        {active === 'Requests' && <Requests lab={model.lab} mask={model.debug.maskHostValue} />}
        {active === 'State' && (
          <>
            {Object.entries({ ...display.state, ...display.derived }).map(([name, v]) => (
              <div className="reading" key={name}>
                <span>{name.replace('$', '.')}</span>
                <span className="vartype">
                  {s.types[name] || (s.resources[name] ? 'resource' : 'let')}
                </span>
                <Value v={v} />
              </div>
            ))}
            {pending && (
              <div className="reading">
                <span>sent</span>
                <span className="vartype">pending</span>
                <Value v={model.debug.maskHostValue(pending.value)} />
              </div>
            )}
          </>
        )}
        {active === 'Updates' && <Updates ir={model.ir} snapshot={display} />}
        {active === 'Computations' && (
          <>
            {model.projectStats && (
              <div className="measure">
                <span>Modules</span>
                <span className="dim" title={model.projectStats.parsed.join(', ')}>
                  {model.projectStats.parsed.length} parsed
                </span>
                <span title={model.projectStats.reused.join(', ')}>
                  {model.projectStats.reused.length} reused
                </span>
              </div>
            )}
            {!model.server && s.wasm.length > 0 && (
              <div className="measure">
                <span>Wasm</span>
                <span className="dim">{s.wasm.join(', ')}</span>
                <button
                  className="export"
                  onClick={() => saveFile(emitWasm(model.ir), model.id + '.wasm', 'application/wasm')}
                >
                  Save .wasm
                </button>
              </div>
            )}
            {model.ir.wasmFallback && <p>Interpreter active · {model.ir.wasmFallback}</p>}
            {Object.entries(s.metrics).map(([k, x]) => (
              <div className="measure" key={k}>
                <span>{k}</span>
                <span className="dim">{x.reads.join(', ') || 'constant'}</span>
                <span>× {x.runs}</span>
              </div>
            ))}
            {paints > 0 && (
              <div className="measure">
                <span>paint</span>
                <span className="dim">canvas draws</span>
                <span>× {paints}</span>
              </div>
            )}
            {!paints && !Object.keys(s.metrics).length && <p>No derived values at the root.</p>}
          </>
        )}
        {active === 'Storage' && (
          <>
            <p>{pending ? 'Write in progress' : 'Last successful write in this browser'}</p>
            <pre>{JSON.stringify(model.debug.maskHostValue(pending ? pending.value : last), null, 2) ?? 'Empty'}</pre>
          </>
        )}
      </div>
    </div>
  )
}
class Boundary extends React.Component {
  state = { error: null }
  static getDerivedStateFromError(error) {
    return { error }
  }
  render() {
    return this.state.error ? <div className="bad">{this.state.error.message}</div> : this.props.children
  }
}
function Preview({ model, toggle, expanded, reset, stale, onCode, sourceMatches, editStyles }) {
  const [tab, changeTab] = useState(
    model.writes
      ? 'Writes'
      : model.server
        ? 'Server'
        : model.interop
          ? 'React'
          : model.reads
            ? 'Requests'
            : model.id === 'Styles'
              ? 'Styles'
              : 'State'
  )
  const [custom, setCustom] = useState(false)
  const [pick, setPick] = useState(false)
  const [selection, setSelection] = useState(null)
  const [mode, setMode] = useState('auto')
  const output = useRef()
  const setTab = (t) => {
    setPick(false)
    changeTab(t)
  }
  const styles = tab === 'Styles'
  const settings = {
    output,
    selection,
    setSelection,
    pick,
    setPick,
    onCode,
    mode,
    setMode,
    edit: editStyles,
    sourceMatches
  }
  useEffect(() => {
    if (!pick) return
    const cancel = (e) => {
      if (e.key === 'Escape') setPick(false)
    }
    window.addEventListener('keydown', cancel)
    return () => window.removeEventListener('keydown', cancel)
  }, [pick])
  function selectTarget(e) {
    if (!pick) return
    const el = e.target.closest('[data-frame-select]')
    if (!el) return
    e.preventDefault()
    e.stopPropagation()
    setSelection(el.dataset.frameSelect)
    setPick(false)
  }
  const [travel, setTravel] = useState(false)
  const { steps, index } = model.debug.history
  function seek(id, branch) {
    try {
      const next = model.debug.seek(id, branch)
      if (model === live && model.m !== next.m) {
        paints = 0
        live = { ...model, ...next, n: ++serial }
        notify()
      }
    } catch (e) {
      report(e)
    }
  }
  const m = model.m,
    Render = model.Render
  const s = useSyncExternalStore(m.subscribe, m.getSnapshot, m.getSnapshot)
  return (
    <section className="right-pane">
      <div className="bar preview-bar">
        <span className="preview-heading">
          <I name="eye" />
          Preview
        </span>
        <span className="component-name">{s.name}</span>
        {stale && <span className="stale">Last good build</span>}
        <span className="grow" />
        <Tool
          name="inspect"
          more="pick-tool"
          label="Inspect styles"
          aria-pressed={pick}
          onClick={() => {
            changeTab('Styles')
            setPick(!pick)
          }}
        />
        <Tool
          name="history"
          more="history-button"
          label="Time travel"
          aria-pressed={travel}
          onClick={() => setTravel(!travel)}
        >
          <span>History</span>
          {steps.length > 1 && (
            <b>{index === steps.length - 1 ? steps.length - 1 : index + '/' + (steps.length - 1)}</b>
          )}
        </Tool>
        <Tool name="restart" label="Restart component state" onClick={reset} />
        <Tool
          name={expanded ? 'collapse' : 'expand'}
          label={expanded ? 'Show editor' : 'Expand preview'}
          onClick={toggle}
        />
      </div>
      {travel && (
        <Timeline model={model} onSeek={seek} onCode={onCode} I={I} sourceMatches={sourceMatches} />
      )}
      {model.reads && <PausedReads model={model} />}
      <div
        className={
          'runtime' +
          (model.writes ? ' mutation-mode' : '') +
          (model.reads ? ' resource-mode' : '') +
          (styles ? ' styling' : '')
        }
      >
        <div
          ref={output}
          className={'output' + (pick ? ' picking' : '')}
          onClickCapture={selectTarget}
          onPointerDownCapture={(e) => {
            if (pick) {
              e.preventDefault()
              e.stopPropagation()
            }
          }}
        >
          <Boundary key={model.n}>
            <Render
              instance={m}
              host={{ frameMode: mode, components: custom ? customControls : undefined }}
            />
          </Boundary>
        </div>
        {model.arrivals && (
          <div className="disk arrival-tools">
            <label>
              On refresh
              <select
                value={model.arrivals.choice}
                onChange={(e) => {
                  model.arrivals.choice = e.target.value
                  notify()
                }}
              >
                <option value="brief">Brief outage</option>
                <option value="ok">On time</option>
                <option value="late">Train delayed</option>
                <option value="closed">Line closed</option>
                <option value="offline">Extended outage</option>
              </select>
            </label>
            <span aria-live="polite">{model.arrivals.last}</span>
          </div>
        )}
        {model.async && (
          <div className="disk">
            <label>
              <input
                type="checkbox"
                checked={paused}
                onChange={(e) => {
                  paused = e.target.checked
                  if (pending) {
                    clearTimeout(pending.timer)
                    if (!paused) settle(true)
                  }
                  notify()
                }}
              />
              Pause writes
            </label>
            {pending ? (
              <>
                <button onClick={() => settle(true)}>Finish</button>
                <button className="fail" onClick={() => settle(false)}>
                  Fail
                </button>
              </>
            ) : (
              <span>
                <I name="database" size={14} />
                Local storage
              </span>
            )}
          </div>
        )}
        <Inspector
          key={model.id + String(model.reads)}
          onHistory={() => setTravel(true)}
          travel={travel}
          s={s}
          model={model}
          tab={tab}
          setTab={setTab}
          settings={settings}
          custom={custom}
          setCustom={setCustom}
        />
      </div>
    </section>
  )
}
function Guide({ dialog }) {
  return (
    <dialog
      ref={dialog}
      onClick={(e) => {
        if (e.target === e.currentTarget) dialog.current.close()
      }}
    >
      <article>
        <div className="dialog-title">
          <h2>{FRAME_TITLE}</h2>
          <Tool label="Close guide" name="x" onClick={() => dialog.current.close()} />
        </div>
        <p>
          With <b>Live</b> on, the preview updates as you type. Pause it to use <b>Run</b> or Ctrl / ⌘ +
          Enter. An error keeps the last working preview on screen. Select a diagnostic to jump to the
          problem. Source stays in this browser.
        </p>
        <p>
          State you changed survives a rebuild at the same component and key. Untouched fields use their
          new defaults. Changing a key or type, switching examples or pressing the Preview reset arrow
          starts fresh. Behavior changes cancel pending writes. Style edits keep them running.
        </p>
        <h3>Tests and the component catalog</h3>
        <p>
          Open Tests in Arrivals, Rename, Search, Tasks, Library, Styles or Counter. Each suite runs in
          isolation with its own clock and providers. Select a trace step to find the line in the test
          file. Edit the test, then use Run tests or Ctrl / ⌘ + Enter.
        </p>
        <p>
          Use <code>let first = take api.title(2)</code> to capture a request. Finish it with{' '}
          <code>resolve first with "Ocean"</code> or <code>reject first with "Offline"</code>. Advance
          time with <code>advance 300ms</code>. Use Ctrl + Space for suggestions.
        </p>
        <p>
          The Catalog tab lists client components, props and theme tokens. Add usage notes with{' '}
          <code>///</code> above a component. Copy or save the JSON to give a design assistant context.
          Check the included test data before sharing.
        </p>
        <h3>Reference app</h3>
        <p>
          <a href="#Tidepress">Open Tidepress</a> to edit a three-module print studio, try its React
          controls and run its tests. Print changes stay in memory until you leave.
        </p>
        <h3>Arrivals · Typed recovery</h3>
        <p>
          Select a response under the train board, then press Refresh. Brief outage succeeds on the
          second try. Train delayed uses a fallback. Line closed preserves the board and reports the
          reason. Try Cancel during an extended outage.
        </p>
        <p>
          Format the active source or test file with the Format button or Shift + Alt + F. A syntax error
          leaves the draft intact.
        </p>
        <h3>Rename · Server actions</h3>
        <p>
          The Writes tab simulates a local catalog. Select <b>Run race</b> to send two titles in quick
          succession. Watch the second title stick when the older write fails. Open <b>History</b> to
          inspect each step without repeating a write.
        </p>
        <p>
          Use <b>Hold writes</b> to choose the order yourself. Try a one-letter title for validation or
          enable <b>Read-only</b> to deny new writes. A successful rename invalidates the cached title.
          The Requests tab shows that read.
        </p>
        <h3>Server · Trail archive</h3>
        <p>
          The Server tab shows which components, functions and sources each side uses. The editor runs a
          local example of both sides. Change the filter to <b>ember</b> or hide the counts. Try calling{' '}
          <code>edition(query)</code> inside Finder to see a server-only dependency error.
        </p>
        <p>
          Open the{' '}
          <a href="Server.html" target="_blank" rel="noopener">
            prerendered sample
          </a>{' '}
          to see the original page with its real data before interaction. Browser reads start at zero.
          The SDK includes the React Server Components build and a Next.js app. Local edits stay in this
          editor.
        </p>
        <h3>Studio · Frame and React</h3>
        <p>
          Choose <b>Ember</b>, press <b>Remix</b> and adjust the density. In the <b>React</b> inspector,
          switch between <b>Swatches</b> and <b>Select</b>. Both controls use the same value and
          callback. Use the arrow keys to change the palette, then rewind a step in History.
        </p>
        <p>
          The <b>Panel</b> component lays out the default children and two named slots. The button in{' '}
          <code>slot tools</code> and the slider in <code>slot footer</code> update Studio.{' '}
          <code>View?</code> marks optional content. Click <b>PaletteTabs</b> to see its React
          declaration or open <b>TypeScript props</b> to inspect its types.
        </p>
        <h3>Library · three files</h3>
        <p>
          Search uses a type and a data source from Catalog and renders a PresetCard for each result.
          Select a file tab to edit it. Place the cursor on an imported name and press F12, or Ctrl / ⌘ +
          click it, to open its declaration. Download saves all three files together.
        </p>
        <p>
          In <b>Requests</b>, enable <b>Hold replies</b> and search for <code>ember</code>. Once the
          reply is held, open <b>PresetCard.frame</b> and change “trails” to “paths” inside the caption
          string. Release the reply. Both cards show the new caption and the log keeps the original
          request number.
        </p>
        <h3>Chains · shared reads</h3>
        <p>
          <code>query.trim().lower()</code> calls <code>lower(trim(query))</code>. Type a dot after a
          value to see functions for that type. Follow the list through
          <code> items.byDensity()</code> to see how a function you write can join the chain.
        </p>
        <p>
          The summary and list make one catalog request. Toggle the summary off and on. Search for{' '}
          <code>ocean</code>, then return to <code>ember</code> within 30 seconds. The request log counts
          cache hits. Older results stay visible during a refresh for up to five minutes. A manual
          refresh skips the delay and updates both readers.
        </p>
        <h3>Editor</h3>
        <p>
          Type <code>Bu</code> inside a view, or <code>draft.</code> in Trails. Press <b>Ctrl + Space</b>{' '}
          or tap the suggestions button beside the file tabs. Use the arrow keys, then Tab or Enter.
          Escape dismisses the list. Blue argument hints use the signature of the current call.
        </p>
        <p>
          Red underlines mark compiler errors even with Live off. Tap an issue to focus its source. F8
          cycles through problems. When a spelling fix is available, select it or press Ctrl / ⌘ + period
          to apply that change.
        </p>
        <h3>Time travel</h3>
        <p>
          Select <b>History</b> above the preview. Change a density in Gallery and reverse the cards. Go
          back one step and rotate them instead. The branch menu lets you revisit both outcomes. Select
          the event name to jump to a step, or its line number to see the declaration.
        </p>
        <p>
          History holds the latest 100 states in memory across all branches. A slider drag counts as one
          edit. Changing behavior, switching examples or pressing reset starts fresh. Finish any pending
          write before rewinding. External storage and temporary pending or error indicators stay outside
          the timeline.
        </p>
        <h3>Styles and themes</h3>
        <p>
          Open <b>Styles</b>. Change ink or remix the drawing. Use the <b>Styles</b> tab to try light and
          dark themes, change padding, or select a token. A <b>Shared</b> field edits the theme
          definition for every use. <b>Undo style</b> reverses inspector edits.
        </p>
        <p>
          Choose <b>Pick</b> and select a control in Preview. The picker intercepts that click. Choose a
          property name to reach the expression in source. Computed expressions stay intact. <b>CSS</b>{' '}
          shows the generated sheet.
        </p>
        <p>
          Style edits apply without remounting the app. They keep the current history and active
          requests. In Search, hold a reply, edit the tile radius and release it. The request stays in
          the log.
        </p>
        <h3>Asynchronous resources</h3>
        <p>
          In <b>Search</b>, enter <code>ocean</code>. The resource waits 300 ms after a change, then asks
          the local catalog for matching presets. A new query cancels older work. The host checks each
          reply against the declared type.
        </p>
        <p>
          In <b>Requests</b>, turn on <b>Hold replies</b>. Search for <code>ember</code>, wait for Held,
          then try <code>iris</code>. Release iris first and ember second. The older result is marked
          Ignored. Turn off Hold replies, enable <b>Fail next</b> and press <b>Refresh</b> to test
          recovery.
        </p>
        <p>
          History records completed reads. Rewinding restores recorded values without new requests.
          Choose <b>Resume</b> on a paused loading step to start a new read. The request log shows actual
          traffic for the current build across branches.
        </p>
        <h3>Try the language</h3>
        <p>
          <b>Tasks</b> · Press Enter to add a task. Sort A–Z and search for “keyboard”. Change the title,
          then press Enter or leave the field to commit. Escape cancels a rename. The list uses each
          task’s ID to update the original row. Open History to inspect the field that changed. Your task
          data lasts for this run.
        </p>
        <p>
          <b>Pure functions</b> · Use <code>filter</code>, <code>map</code>, <code>reduce</code> and
          <code> sortBy</code> with lambdas or named functions. A lambda can read surrounding values.
          Changing one of those values updates the calculation.
        </p>
        <pre>
          {
            'let names = map(tasks, t => t.title)\nlet open = filter(tasks, t => !t.done)\nlet sorted = sortBy(open, t => lower(t.title))'
          }
        </pre>
        <p>
          <b>Bindings</b> · A child receiving <code>Binding&lt;String&gt;</code> can read that input and
          pass it on with <code>bind</code>. A keyed loop can bind a field through filtering or sorting.
          A call to <code>map</code> creates new values, so its rows are read-only.
        </p>
        <p>
          <b>Gallery</b> · Drag a density, reverse the list, then edit <code>n * 3</code> to{' '}
          <code>n * 4</code>. Each card keeps its own state across both changes. Remove the Picked arm to
          see the checker flag the missing case. Computations lets you save the compiled integer
          functions as WebAssembly.
        </p>
        <p>
          <b>Models</b> · The same Score model supplies independent state and typed actions for two
          teams. Remove State from an effect set to see why the compiler needs it.
        </p>
        <p>
          <b>Trails</b> · Switch to Computations and change the ink. Only the paint count should rise.
          Enable Pause writes, press Save, pick a new ink, then Finish. The earlier preset is saved while
          the new edit stays open.
        </p>
        <p>
          <b>Counter</b> · Open Updates to see which fields affect the text and controls. Change <code>count += step</code> to <code>count += step * 2</code>. A pair of
          edits in one block applies in order.
        </p>
        <p>
          <b>Components</b> · Change rounds to remount both keyed score counters. Removing Guest also
          discards its local state.
        </p>
        <h3>Quick reference</h3>
        <p>
          The last Frame component is the entry point. Give its data inputs defaults and make entry slots
          optional for the playground. Start a new program in Scratch. Use Int, Bool, String, Color,
          Length (12px), or records. A child can accept an Action parameter for a button callback. A
          color has six hex digits. Values declared with <code>let</code> track the fields they read.
        </p>
        <pre>
          {Counter.slice(0, Counter.indexOf('    view')) +
            '    view {\\n        Button("Add", onPress: increment)\\n    }\\n}'.replaceAll('\\n', '\n')}
        </pre>
        <p>
          <b>Views</b> · Column, Row, Title, Text, Button, TextField, Spinner, Toggle, Slider,
          Select, Link, Image, Palette, Plot and ErrorText. A control can write only to a bound state field. <code>trace(n)</code>{' '}
          accepts 1–512 paths.
        </p>
        <p>
          <b>Storage</b> · To write data, use <code>try await store.write(value)</code> in a single
          action. Stored values appear under Storage. Restarting the example uses the source
          initializers.
        </p>
      </article>
    </dialog>
  )
}
const [exampleLink, deskLink] = (location.hash.slice(1) || document.documentElement.dataset.project || '').split('/')
const initial = Object.hasOwn(examples, exampleLink)
  ? exampleLink
  : Object.hasOwn(examples, local('active', ''))
    ? local('active', '')
    : 'Rename'
let lastLibrary = Library
let initialError = null
const studioMode = exampleLink === 'Tidepress'
window.addEventListener('hashchange', () => {
  if ((location.hash.split('/')[0] === '#Tidepress') !== studioMode) location.reload()
})
if (!studioMode)
  try {
    prepare(initial, data[initial], false)
  } catch (e) {
    initialError = e
    prepare(initial, examples[initial], false)
  }
function Playground() {
  const [desk, setDesk] = useState(
    deskLink === 'catalog' ? 'catalog' : deskLink === 'tests' && suites[initial] ? 'results' : null
  )
  const [auto, setAuto] = useState(() => local('live', 'yes') === 'yes')
  const [id, setId] = useState(initial),
    [draft, setDraft] = useState(data[initial]),
    [file, setFile] = useState(fileNames.includes(lastFile) ? lastFile : entry),
    [problems, setProblems] = useState(() =>
      initialError ? checkDraft(data[initial], live.ir, initialError) : []
    )
  const [, refresh] = useState(0),
    [wide, setWide] = useState(false),
    [pane, setPane] = useState('preview')
  const dialog = useRef(),
    confirm = useRef(),
    jump = useRef(),
    destination = useRef(),
    positions = useRef({}),
    format = useRef(),
    suggest = useRef()
  const project = id === 'Library'
  const source = project ? draft[file] : draft
  const applied = sameDraft(draft, live.draft)
  const ir = live.ir
  const editorIR = useMemo(() => (project ? projectFileIR(ir, file) : ir), [project, ir, file])
  notify = () => refresh((n) => n + 1)
  report = (e) => {
    if (!applied) return
    setProblems(checkDraft(draft, live.ir, e))
    setWide(false)
    setPane('code')
  }
  function chooseFile(name) {
    if (!fileNames.includes(name)) return
    setFile(name)
    remember('Library:file', name)
  }
  function showLocation(location) {
    if (project) chooseFile(location.file)
    setWide(false)
    if (pane === 'preview') setPane('code')
    destination.current = location
    notify()
  }
  // A cross-file jump needs the destination textarea mounted and visible.
  useLayoutEffect(() => {
    const next = destination.current
    if (!next) return
    destination.current = null
    jump.current(next.at, next.end)
  })
  function open(name, text, preserve = false, reveal = false, automatic = false) {
    try {
      prepare(name, text, preserve)
      setProblems([])
      notify()
      if (reveal) setPane('preview')
    } catch (e) {
      if (name !== live.id) prepare(name, name === 'Library' ? lastLibrary : examples[name], false)
      const errors = checkDraft(text, live.ir, e)
      setProblems(errors)
      if (!automatic) {
        setPane('code')
        setWide(false)
        if (reveal && errors[0]?.file) showLocation(errors[0])
      }
    }
  }
  useEffect(() => {
    if (sameDraft(draft, live.draft)) return
    const pending = () => live.id === id && data[id] === draft && !sameDraft(draft, live.draft)
    const inspect =
      project && auto
        ? null
        : setTimeout(() => {
            if (pending()) setProblems(checkDraft(draft, live.ir))
          }, 165)
    const timer = auto
      ? setTimeout(() => {
          if (pending()) open(id, draft, true, false, true)
        }, 320)
      : null
    return () => {
      clearTimeout(inspect)
      clearTimeout(timer)
    }
  }, [draft, id, auto])
  useEffect(() => {
    $.querySelector('.tabs button[aria-pressed=true]')?.scrollIntoView({
      block: 'nearest',
      inline: 'nearest'
    })
  }, [id])
  function switchDesk(next) {
    setDesk(next)
    try {
      history.replaceState(
        null,
        '',
        '#' + id + (next === 'results' ? '/tests' : next === 'catalog' ? '/catalog' : '')
      )
    } catch {}
  }
  function select(name) {
    if (name === id) return
    if (project) lastLibrary = live.draft
    remember('active', name)
    if (Object.hasOwn(examples, location.hash.slice(1))) {
      try {
        history.replaceState(null, '', '#' + name)
      } catch {}
    }
    setId(name)
    setDraft(data[name])
    open(name, data[name])
    setWide(false)
  }
  function save(next) {
    if (project) {
      for (const name of fileNames) {
        if (next[name] !== draft[name]) remember('Library:' + name, next[name])
      }
    } else remember(id, next)
    data[id] = next
    setDraft(next)
    setProblems([])
  }
  function edit(value) {
    save(project ? { ...draft, [file]: value } : value)
  }
  function restore(current) {
    confirm.current.close()
    const next = current ? { ...draft, [file]: Library[file] } : examples[id]
    save(next)
    open(id, next)
  }
  function run() {
    open(id, draft, true, true)
  }
  function download() {
    if (project) saveFile(zipProject(draft), 'Library.zip', 'application/zip')
    else saveFile(source, id + '.frame', 'text/plain;charset=utf-8')
  }
  return (
    <>
      {desk && (
        <TestDesk
          key={id}
          {...{
            id,
            model: live,
            initialTab: desk,
            hasBuild: applied,
            close: () => switchDesk(null),
            local,
            remember,
            saveFile,
            highlight,
            Tool,
            I,
            guide: () => dialog.current.showModal()
          }}
        />
      )}
      <div
        style={desk ? { display: 'none' } : undefined}
        className={'shell ' + (wide ? 'wide ' : '') + pane}
      >
        <header>
          <a
            className="brand-link"
            title="Frame visual identity"
            aria-label="Frame visual identity"
            href={
              location.protocol === 'file:' ? '../brand/Frame-specimen.html' : './Frame-specimen.html'
            }
            target="_blank"
            rel="noopener"
          >
            <Identity />
          </a>
          <span className="product">Playground</span>
          <div className="grow" />
          <button
            type="button"
            aria-label="Live preview"
            title="Update preview while typing"
            aria-pressed={auto}
            className="live-switch"
            onClick={() => {
              remember('live', auto ? 'no' : 'yes')
              setAuto(!auto)
            }}
          >
            <i />
            Live
          </button>
          <Tool
            name="tick"
            more="suite-toggle"
            label={suites[id] ? 'Tests' : 'Catalog'}
            onClick={() => switchDesk(suites[id] ? 'results' : 'catalog')}
          >
            <span>{suites[id] ? 'Tests' : 'Catalog'}</span>
          </Tool>
          <Tool name="book" label="Language guide" onClick={() => dialog.current.showModal()}>
            <span>Guide</span>
          </Tool>
          <Tool
            name="download"
            label="Download source"
            title={project ? 'Download Library.zip · 3 files' : 'Download source'}
            onClick={download}
          />
          <Tool name="run" more="run" label="Run source" onClick={run}>
            <span>Run</span>
            <kbd>{/Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl'} ↵</kbd>
          </Tool>
        </header>
        <div className="mobile-panes">
          <label className="choice">
            <select aria-label="Example" value={id} onChange={(e) => select(e.target.value)}>
              {Object.keys(examples).map((k) => (
                <option key={k}>{k}</option>
              ))}
            </select>
            <I name="down" size={14} />
          </label>
          <div className="grow" />
          {['code', 'both', 'preview'].map((p) => (
            <button
              key={p}
              aria-pressed={pane === p}
              onClick={() => {
                setPane(p)
                setWide(false)
              }}
            >
              {p}
            </button>
          ))}
        </div>
        <main>
          <section className="left-pane">
            <div className="bar file-bar">
              <div className="tabs">
                {Object.keys(examples).map((k) => (
                  <button key={k} aria-pressed={k === id} onClick={() => select(k)}>
                    {k === id && <I name={project ? 'folder' : 'file'} size={15} />}
                    {k}
                    {k === id && !project ? '.frame' : ''}
                  </button>
                ))}
              </div>
              <span className="mobile-filename">
                {id}
                {project ? ' · 3 files' : '.frame'}
              </span>
              <label className="all-files" title="Choose example">
                <I name="down" size={16} />
                <select aria-label="All examples" value={id} onChange={(e) => select(e.target.value)}>
                  {Object.keys(examples).map((k) => (
                    <option key={k}>{k}</option>
                  ))}
                </select>
              </label>
              <span className="grow" />
              <Tool
                name="format"
                label="Format source"
                title="Format active file (Shift + Alt + F)"
                more="format-tool"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => format.current?.()}
              >
                <span>Format</span>
              </Tool>
              <Tool
                name="suggest"
                label="Show suggestions"
                title="Show suggestions (Ctrl + Space)"
                more="suggest-tool"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => suggest.current()}
              />
              <Tool
                name="restart"
                label="Restore example source"
                disabled={sameDraft(draft, examples[id])}
                onClick={() => confirm.current.showModal()}
              />
            </div>
            {project && (
              <ProjectTabs file={file} choose={chooseFile} draft={draft} problems={problems} I={I} />
            )}
            {!desk && (
              <Editor
                key={project ? id + file : id}
                {...{
                  source,
                  file: project ? file : undefined,
                  tabId: project ? 'project-file-' + fileNames.indexOf(file) : undefined,
                  positions,
                  onNavigate: showLocation,
                  onEdit: edit,
                  run,
                  problems,
                  jump,
                  auto,
                  ir: editorIR,
                  getDefinition:
                    project && applied ? (offset) => definitionAt(live, file, offset) : undefined,
                  applied,
                  suggest,
                  format,
                  I,
                  highlight
                }}
              />
            )}
          </section>
          <Preview
            key={live.id}
            model={live}
            editStyles={(next) => {
              if (!applied || !sameDraft(data[id], live.draft))
                throw Error('Finish the pending edit first.')
              const change = editedFile(live, next)
              prepare(id, change.draft, true)
              save(change.draft)
              if (change.file) chooseFile(change.file)
            }}
            stale={problems.length > 0 && !applied}
            sourceMatches={applied}
            onCode={(at, end) => showLocation(locate(live.ir, at, end))}
            expanded={wide}
            toggle={() => setWide(!wide)}
            reset={() => {
              const errors = problems
              open(id, live.draft)
              if (!applied) setProblems(errors)
            }}
          />
        </main>
        <dialog ref={confirm}>
          <article>
            <h2>
              Restore {id}
              {project ? '' : '.frame'}?
            </h2>
            <p>
              {project
                ? 'Replace changes to the current file or all three Library files in this browser.'
                : 'This replaces your changes to this example in this browser.'}
            </p>
            <div className={project ? 'actions project-restore' : 'actions'}>
              <button onClick={() => confirm.current.close()}>Cancel</button>
              {project && (
                <button disabled={draft[file] === Library[file]} onClick={() => restore(true)}>
                  Restore {file}
                </button>
              )}
              <button className="run" onClick={() => restore(false)}>
                {project ? 'Restore all' : 'Restore'}
              </button>
            </div>
          </article>
        </dialog>
      </div>
      <Guide dialog={dialog} />
    </>
  )
}
createRoot($.getElementById('root')).render(
  studioMode ? <Tidepress {...{ local, remember, saveFile, highlight, Tool, I }} /> : <Playground />
)
