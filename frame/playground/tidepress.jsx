// The Frame compiler checks all three modules. The iframe isolates the
// print studio's global CSS. Only bundled assets enter its static document.
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  checkTests,
  completeTests,
  createLivePreview,
  createProjectCompiler,
  projectFileIR,
  resourceSnapshot,
  runTests
} from '../src/index.mjs'
import { allErrors } from '../src/parser.mjs'
import { definitionAt, zipProject } from './project-editor.jsx'
import Identity from './identity.jsx'
import Editor from './source-editor.jsx'
import Studio from '../examples/tidepress/Studio.frame'
import Catalog from '../examples/tidepress/Catalog.frame'
import Page from '../examples/tidepress/Page.frame'
import Tests from '../tests/Tidepress.test.frame'
import { makePrintControls } from '../examples/tidepress/controls.mjs'
import { firstEdition } from '../examples/tidepress/collection.mjs'
import { localLibrary } from '../examples/tidepress/local.mjs'
import css from '../examples/tidepress/app/studio.css'
import sans from '../examples/tidepress/app/fonts/dm-sans.woff2'
import serif from '../examples/tidepress/app/fonts/newsreader.woff2'

const suite = 'Tidepress.test.frame'
const originals = {
  'Studio.frame': Studio,
  'Catalog.frame': Catalog,
  'Page.frame': Page,
  [suite]: Tests
}
const names = Object.keys(originals)
const styles = css.replace('./fonts/dm-sans.woff2', sans).replace('./fonts/newsreader.woff2', serif)
const sheet =
  '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Tidepress preview</title><style>' +
  styles +
  '</style></head><body><main></main></body></html>'

function studioHost() {
  const values = new Map()
  const store = { getItem: (key) => values.get(key), setItem: (key, value) => values.set(key, value) }
  const library = localLibrary(() => store)
  const config = {
    ...library,
    sources: { ...library.sources, 'archive.first': () => library.read()[0] ?? firstEdition[0] },
    components: makePrintControls(React, 'memory')
  }
  const buildPage = createProjectCompiler(),
    buildClient = createProjectCompiler()
  let session
  function build(draft) {
    const ir = buildPage(draft, 'Page.frame')
    const studio = buildClient(draft, 'Studio.frame')
    if (!session?.restyle(ir)) {
      // Supply the same first print as the simulated server before React
      // commits. A transient Loading tree would discard the edited Studio
      // child before hot replacement can adopt its draft and undo state.
      const page = ir.components.find((c) => c.name === ir.entry)
      const initialResources = page.fields
        .filter((f) => f.k === 'resource' && f.value.name === 'archive.first' && !f.value.args.length)
        .map((f) =>
          resourceSnapshot(f, {
            args: {},
            value: { tag: 'Ready', values: [config.sources['archive.first']()] }
          })
        )
      const next = createLivePreview(React, ir, { ...config, initialResources }, session)
      session?.dispose()
      session = next
    }
    return { ir, studio, session, draft }
  }
  return { build, dispose: () => session?.dispose() }
}

function problem(error, files, fallback) {
  const file = Object.hasOwn(files, error.file) ? error.file : fallback
  const text = files[file],
    at = Math.max(0, Math.min(error.at ?? 0, text.length))
  const lines = text.slice(0, at).split('\n')
  return {
    file,
    at,
    end: at + (text.slice(at).match(/^\w+/)?.[0].length || 1),
    line: lines.length,
    column: lines.at(-1).length + 1,
    code: error.code ?? 'Frame',
    message: error.message,
    hint: error.hint
  }
}

class StudioBoundary extends React.Component {
  static getDerivedStateFromError(error) {
    return { error }
  }
  componentDidUpdate(prev) {
    if (this.state?.error && prev.ir !== this.props.ir) this.setState({ error: null })
  }
  render() {
    return this.state?.error ? (
      <p role="alert">Preview stopped. {this.state.error.message}</p>
    ) : (
      this.props.children
    )
  }
}

function PrintFrame({ model }) {
  const [target, setTarget] = useState(null)
  const { Render, m } = model.session
  return (
    <>
      <iframe
        title="Tidepress live preview"
        srcDoc={sheet}
        onLoad={(e) => setTarget(e.currentTarget.contentDocument.querySelector('main'))}
      />
      {target &&
        createPortal(
          <StudioBoundary ir={model.ir}>
            <Render instance={m} />
          </StudioBoundary>,
          target
        )}
    </>
  )
}

export default function Tidepress({ local, remember, saveFile, highlight, Tool, I }) {
  const [host] = useState(studioHost)
  const [files, setFiles] = useState(() =>
    Object.fromEntries(names.map((n) => [n, local('tidepress:' + n, originals[n])]))
  )
  const [file, choose] = useState('Studio.frame')
  const [mode, setMode] = useState('split')
  const [model, setModel] = useState(() => host.build(originals))
  const [error, setError] = useState(null)
  const [checked, setChecked] = useState(null)
  const [report, setReport] = useState(null)
  const [running, setRunning] = useState(false)
  const [saved, setSaved] = useState(false)
  const jump = useRef(),
    suggest = useRef(),
    format = useRef(),
    positions = useRef({}),
    pending = useRef(),
    job = useRef()
  const isTest = file === suite
  const current = names.slice(0, -1).every((name) => files[name] === model.draft[name])
  const editorIR = useMemo(() => (isTest ? model.studio : projectFileIR(model.ir, file)), [model, file])
  const testError = useMemo(() => {
    try {
      const result = checkTests(files[suite], model.studio)
      if (result.entry !== '../examples/tidepress/Studio.frame')
        throw Object.assign(Error('Keep the Studio.frame test target.'), { at: result.at })
    } catch (e) {
      return problem(e, files, suite)
    }
  }, [files, model])
  function build() {
    try {
      const next = host.build(files)
      setModel(next)
      setError(null)
      return next
    } catch (e) {
      setError(allErrors(e).map((x) => problem(x, files, 'Page.frame')))
      return null
    } finally {
      setChecked(files)
    }
  }
  useEffect(() => {
    if (current || checked === files) return
    const timer = setTimeout(build, 320)
    return () => clearTimeout(timer)
  }, [files, current, checked])
  useEffect(
    () => () => {
      job.current?.abort()
      host.dispose()
    },
    [host]
  )
  function edit(text) {
    job.current?.abort()
    setRunning(false)
    setReport(null)
    setError(null)
    setFiles({ ...files, [file]: text })
    setSaved(remember('tidepress:' + file, text) !== false)
  }
  function navigate(loc) {
    if (!names.includes(loc.file)) return
    choose(loc.file)
    if (mode === 'preview') setMode('code')
    if (file === loc.file) jump.current(loc.at, loc.end)
    else pending.current = loc
  }
  useLayoutEffect(() => {
    const next = pending.current
    if (next?.file === file) {
      pending.current = null
      jump.current(next.at, next.end)
    }
  }, [file])
  async function run() {
    if (mode === 'code') setMode('split')
    if (current && testError) {
      navigate(testError)
      return
    }
    const next = current ? model : build()
    if (!next) return
    job.current?.abort()
    const controller = new AbortController()
    job.current = controller
    setRunning(true)
    setReport(null)
    try {
      const result = await runTests(files[suite], next.studio, { signal: controller.signal })
      if (!controller.signal.aborted) setReport(result)
    } catch (e) {
      if (!controller.signal.aborted) setError(allErrors(e).map((x) => problem(x, files, suite)))
    } finally {
      if (!controller.signal.aborted) setRunning(false)
    }
  }
  function download() {
    const bundle = Object.fromEntries(
      names.map((n) => [n === suite ? 'tests/' + suite : 'examples/tidepress/' + n, files[n]])
    )
    saveFile(zipProject(bundle), 'Tidepress-source.zip', 'application/zip')
  }
  const problems = [
    ...(error ?? []),
    isTest && testError,
    ...(report?.results ?? []).filter((r) => r.error).map((r) => problem(r.error, files, suite))
  ].filter(Boolean)
  const status = error ? 'Last good preview' : current ? 'Live preview' : 'Checking…'
  return (
    <div className={'shell tp-shell tp-' + mode}>
      <header>
        <a className="tp-back" href="#Arrivals" aria-label="Back to playground">
          <Identity />
          <span>← Playground</span>
        </a>
        <div className="grow" />
        <button
          className="tp-choice"
          aria-pressed={mode === 'code'}
          onClick={() => setMode(mode === 'code' ? 'split' : 'code')}
        >
          Code
        </button>
        <button
          className="tp-choice"
          aria-pressed={mode === 'preview'}
          onClick={() => setMode(mode === 'preview' ? 'split' : 'preview')}
        >
          Preview
        </button>
        <Tool name="download" label="Download project sources" onClick={download} />
        <Tool name="run" more="run" label="Run Tidepress tests" onClick={run} disabled={running}>
          <span>{running ? 'Running…' : 'Run tests'}</span>
        </Tool>
      </header>
      <main>
        <section className="left-pane">
          <div className="bar tp-files">
            <div className="tp-list" role="tablist" aria-label="Tidepress files">
              {names.map((n) => (
                <button
                  key={n}
                  id={'tp-' + n}
                  role="tab"
                  aria-controls="file-editor"
                  aria-label={n === suite ? 'Tests' : n}
                  aria-selected={file === n}
                  onClick={() => choose(n)}
                >
                  {n === suite ? (
                    'Tests'
                  ) : (
                    <>
                      {n.slice(0, -6)}
                      <span className="tp-ext">.frame</span>
                    </>
                  )}
                  {files[n] !== originals[n] ? ' •' : ''}
                </button>
              ))}
            </div>
            <div className="grow" />
            <Tool
              name="format"
              label="Format active file"
              title="Format active file (Shift + Alt + F)"
              onClick={() => format.current()}
            />
            <Tool name="suggest" label="Show suggestions" onClick={() => suggest.current()} />
            <Tool
              name="restart"
              label="Restore active file"
              disabled={files[file] === originals[file]}
              onClick={() => {
                if (window.confirm('Replace your draft of ' + file + ' with the bundled source?'))
                  edit(originals[file])
              }}
            />
          </div>
          <Editor
            key={file}
            {...{ file, positions, jump, suggest, format, I, highlight, problems }}
            tabId={'tp-' + file}
            source={files[file]}
            editorLabel={file + ' source'}
            test={isTest}
            ir={editorIR}
            completeSource={isTest ? completeTests : undefined}
            getDefinition={
              !isTest && current ? (offset) => definitionAt(model, file, offset) : undefined
            }
            onEdit={edit}
            onNavigate={navigate}
            run={isTest ? run : build}
            auto
            applied={current}
            statusLabel={isTest ? 'Checked' : saved ? 'Saved locally' : 'Compiled'}
          />
        </section>
        <section className="right-pane">
          <div className="bar tp-preview">
            <strong>Tidepress</strong>
            <span role="status" className={error ? 'bad' : ''}>
              {status}
            </span>
            <span className="grow" />
            <small>Prints saved in memory</small>
          </div>
          {report && (
            <details className="tp-report" open={report.failed > 0}>
              <summary>
                {report.passed} of {report.results.length} passed ·{' '}
                {report.results.reduce((n, r) => n + r.assertions, 0)} assertions
              </summary>
              {report.results.map((r) => (
                <button key={r.name} onClick={() => navigate({ file: suite, at: r.error?.at ?? r.at })}>
                  {r.ok ? '✓' : '✕'} {r.name}
                </button>
              ))}
            </details>
          )}
          <PrintFrame model={model} />
        </section>
      </main>
    </div>
  )
}
