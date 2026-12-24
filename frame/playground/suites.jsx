import React, { useEffect, useMemo, useRef, useState, useLayoutEffect } from 'react'
import {
  createReactHost,
  checkTests,
  completeTests,
  componentCatalog,
  inspectSuite,
  FrameError
} from '../src/index.mjs'
import Identity from './identity.jsx'
import Editor from './source-editor.jsx'
import Arrivals from '../tests/Arrivals.test.frame'
import Rename from '../tests/Rename.test.frame'
import Counter from '../tests/Counter.test.frame'
import Guide from '../tests/Guide.test.frame'
import Tasks from '../tests/Tasks.test.frame'
import Search from '../tests/Search.test.frame'
import Library from '../tests/Library.test.frame'
import Styles from '../tests/Styles.test.frame'

export const suites = { Rename, Arrivals, Counter, Guide, Search, Tasks, Library, Styles }
const target = (id) => (id === 'Library' ? 'library/Search.frame' : id + '.frame')
const label = (text, at) => text.slice(0, at).split('\n').length
const value = (v) => (typeof v === 'number' ? v + 'px' : v)
function problem(err, text) {
  const error = err instanceof FrameError ? err : new FrameError('R1300', err.message)
  const { at, message, hint, code } = error
  return {
    at,
    message,
    hint,
    code,
    ...error.location(text),
    end: at + (text.slice(at).match(/^\S+/)?.[0].length || 1)
  }
}
function Swatch({ sample }) {
  return (
    <span>
      {typeof sample === 'string' && <i style={{ background: sample }} />}
      {value(sample)}
    </span>
  )
}
function Playback({ report, source, ir, examples }) {
  const [index, select] = useState(0)
  const [step, go] = useState(0)
  const [mode, setMode] = useState('light')
  const example = examples[index]
  const frames = useMemo(() => {
    let previous
    return report.results[index].steps.filter((s) => {
      if (!s.view) return false
      const value = JSON.stringify(s.view)
      if (previous === value) return false
      previous = value
      return true
    })
  }, [report, index])
  const frame = frames[step]
  const Render = useMemo(() => createReactHost(React, ir).Render, [ir])
  const display = useMemo(() => {
    const snapshot = { name: example.component, design: ir.design, view: frame?.view }
    return { subscribe: () => () => {}, getSnapshot: () => snapshot, dispatch: () => {}, bind: () => {} }
  }, [example, frame, ir])
  if (!frame) return null
  const line = source.slice(frame.at).split('\n')[0].trim()
  return (
    <section className="playback" aria-label="Recorded states">
      <div className="index-line">
        <h3>Recorded states</h3>
        <div className="play-tones">
          {['light', 'dark'].map((t) => (
            <button key={t} aria-pressed={mode === t} onClick={() => setMode(t)}>
              {t === 'light' ? 'Light' : 'Dark'}
            </button>
          ))}
        </div>
      </div>
      {examples.length > 1 ? (
        <select
          aria-label="Recorded example"
          value={index}
          onChange={(e) => {
            select(Number(e.target.value))
            go(0)
          }}
        >
          {examples.map((e, i) => (
            <option key={e.name} value={i}>
              {e.name}
            </option>
          ))}
        </select>
      ) : (
        <p>{example.name}</p>
      )}
      <div className="play-still">
        <div className="output" inert>
          <Render instance={display} host={{ frameMode: mode }} />
        </div>
      </div>
      <div className="play-steps">
        <button disabled={!step} aria-label="Previous state" onClick={() => go(step - 1)}>
          ←
        </button>
        <span role="status">
          {step + 1} / {frames.length} · {frame.elapsed} ms
        </span>
        <button
          disabled={step === frames.length - 1}
          aria-label="Next state"
          onClick={() => go(step + 1)}
        >
          →
        </button>
        <code title={line}>{line}</code>
      </div>
      {example.status === 'failed' && (
        <p className="bad">Failed · Showing the steps before the failure.</p>
      )}
    </section>
  )
}
export function Catalog({ data, id, saveFile, report, source, ir }) {
  const [copy, setCopy] = useState('')
  const raw = JSON.stringify(data, null, 2) + '\n'
  useEffect(() => {
    setCopy('')
  }, [raw])
  async function copyText() {
    try {
      await navigator.clipboard.writeText(raw)
      setCopy('Copied')
    } catch {
      setCopy('Select JSON below or save the file.')
    }
  }
  return (
    <div className="catalog-view">
      <div className="catalog-top">
        <h2>Component catalog</h2>
        <div className="catalog-actions">
          <button onClick={copyText}>{copy === 'Copied' ? copy : 'Copy JSON'}</button>
          <button onClick={() => saveFile(raw, id + '.catalog.json', 'application/json')}>
            Save JSON
          </button>
        </div>
      </div>
      <p>
        Client components and usage notes.{' '}
        {data.examples.length
          ? 'Includes test data and results.'
          : 'Run a suite to include verified examples.'}{' '}
        Nothing is sent to a model.
      </p>
      {copy && copy !== 'Copied' && <p role="status">{copy}</p>}
      {report && data.examples.length > 0 && (
        <Playback report={report} source={source} ir={ir} examples={data.examples} />
      )}
      {data.components.map((c, i) => (
        <section key={i}>
          <div className="index-line">
            <h3>{c.name}</h3>
            <small>
              {c.source}
              {c.line ? ' · ' + c.line : ''}
            </small>
          </div>
          {c.usage && <p>{c.usage}</p>}
          {c.props.map((p) => (
            <div className="prop-line" key={p.name}>
              <code>{p.name}</code>
              <code>{p.type}</code>
              <span>{p.required ? 'Required' : 'Optional'}</span>
            </div>
          ))}
          {c.parts.length > 0 && (
            <p>
              <b>Parts</b> {c.parts.map((p) => p.name + ' (' + p.widget + ')').join(', ')}
            </p>
          )}
          {c.children.length > 0 && (
            <p>
              <b>Components</b> {c.children.join(', ')}
            </p>
          )}
          {c.controls.length > 0 && (
            <p>
              <b>Controls</b> {c.controls.join(', ')}
            </p>
          )}
          {c.tokens.length > 0 && (
            <p>
              <b>Tokens</b> {c.tokens.join(', ')}
            </p>
          )}
          {c.conditions.length > 0 && (
            <p>
              <b>Conditions</b> {c.conditions.join(', ')}
            </p>
          )}
        </section>
      ))}
      {data.unions.length > 0 && (
        <section>
          <h3>Variants</h3>
          {data.unions.map((u) => (
            <p key={u.name}>
              <b>
                {u.name}
                {u.parameter ? '<' + u.parameter + '>' : ''}
              </b>{' '}
              <code>
                {u.variants
                  .map((v) => v.name + (v.types.length ? '(' + v.types.join(', ') + ')' : ''))
                  .join(' | ')}
              </code>
            </p>
          ))}
        </section>
      )}
      {data.themes.map((t) => (
        <section key={t.name}>
          <h3>{t.name} theme</h3>
          <div className="color-line">
            <b>Token</b>
            <b>Light</b>
            <b>Dark</b>
          </div>
          {t.tokens.map((s) => (
            <div key={s.name} className="color-line">
              <code>{s.name}</code>
              <Swatch sample={s.light} />
              <Swatch sample={s.dark} />
            </div>
          ))}
        </section>
      ))}
      {data.contracts.length > 0 && (
        <section>
          <h3>Data contracts</h3>
          {data.contracts.map((c) => (
            <div className="contract-line" key={c.name}>
              <span>{c.kind}</span>
              <code>
                {c.name}({c.inputs.map((p) => p.name + ': ' + p.type).join(', ')}) → {c.result}
              </code>
            </div>
          ))}
        </section>
      )}
      {data.examples.length > 0 && (
        <section>
          <h3>Examples</h3>
          {data.examples.map((e) => (
            <details key={e.name}>
              <summary>
                <b className={e.status === 'passed' ? 'good' : 'bad'}>
                  {e.status === 'passed' ? 'Pass' : 'Fail'}
                </b>{' '}
                {e.name}
              </summary>
              <pre>{e.test}</pre>
            </details>
          ))}
        </section>
      )}
      <details className="catalog-json">
        <summary>Inspect JSON</summary>
        <textarea aria-label="Catalog JSON" readOnly value={raw} onFocus={(e) => e.target.select()} />
      </details>
    </div>
  )
}

function Results({ report, source, reveal }) {
  const tests = report.results
  const [selected, select] = useState(
    Math.max(
      0,
      tests.findIndex((t) => !t.ok)
    )
  )
  const result = tests[selected] ?? tests[0]
  const total = tests.reduce((n, t) => n + t.assertions, 0)
  const time = tests.reduce((n, t) => n + t.elapsed, 0)
  return (
    <div className="run-results">
      <h2 className={report.failed ? 'bad' : 'good'} role="status">
        {report.failed
          ? report.failed + ' of ' + tests.length + ' failed'
          : tests.length + ' of ' + tests.length + ' passed'}
      </h2>
      <p>
        {total} assertion{total === 1 ? '' : 's'} · {time} ms virtual time
      </p>
      <div className="case-list" aria-label="Test cases">
        {tests.map((test, i) => (
          <button key={test.name} aria-pressed={i === selected} onClick={() => select(i)}>
            <b className={test.ok ? 'good' : 'bad'}>{test.ok ? 'Pass' : 'Fail'}</b>
            <span>{test.name}</span>
            <small>{test.elapsed} ms</small>
          </button>
        ))}
      </div>
      {result.error && (
        <button className="failed-step" onClick={() => reveal(result.error.at)}>
          <b>
            Line {label(source, result.error.at)} · {result.error.code}
          </b>
          <span>{result.error.message}</span>
          {result.error.hint && <span>{result.error.hint}</span>}
          <u>Go to failure</u>
        </button>
      )}
      <div className="index-line">
        <h3>Trace</h3>
        <small>Select a step to find its source</small>
      </div>
      <ol className="case-trace">
        {result.steps.map((s, i) => {
          const line = label(source, s.at)
          const text = source
            .slice(s.at, s.at + 180)
            .split('\n')[0]
            .trim()
          const heading = s.widgets.find((x) => x.kind === 'Title')
          return (
            <li key={i}>
              <button onClick={() => reveal(s.at)} title={'Line ' + line}>
                <span>{s.elapsed} ms</span>
                <div>
                  <code>{text}</code>
                  {s.mutations.map((e) => (
                    <small key={e.id + e.phase}>
                      <b>
                        {e.action} #{e.id} · {e.phase === 'rolledBack' ? 'rolled back' : e.phase}
                      </b>
                      {heading ? ' · ' + heading.label : ''}
                    </small>
                  ))}
                </div>
              </button>
            </li>
          )
        })}
      </ol>
    </div>
  )
}

export default function TestDesk({
  id,
  model,
  initialTab,
  hasBuild,
  close,
  local,
  remember,
  saveFile,
  highlight,
  Tool,
  I,
  guide
}) {
  const example = suites[id]
  const storage = 'test:' + id
  const [source, edit] = useState(() => local(storage, example))
  const [tab, setTab] = useState(initialTab)
  const [outcome, setOutcome] = useState(null)
  const [pending, setPending] = useState(false)
  const [retry, retryAt] = useState(0)
  const [restore, setRestore] = useState(false)
  const jump = useRef(),
    dest = useRef(),
    format = useRef(),
    suggest = useRef(),
    run = useRef()
  const ir = model.ir
  const options = useMemo(() => ({ file: target(id).split('/').at(-1), source: model.source }), [model])
  const fallback = useMemo(() => componentCatalog(ir, options), [ir, options])
  const checked = useMemo(() => {
    if (!example || !hasBuild) return []
    try {
      const suite = checkTests(source, ir)
      const expected = '../examples/' + target(id)
      if (suite.entry !== expected)
        throw new FrameError(
          'E1390',
          'This playground tab uses ' + expected,
          suite.at,
          'Choose another example from the playground to change the target.'
        )
      return []
    } catch (e) {
      return [problem(e, source)]
    }
  }, [example, source, ir, id, hasBuild])
  const runtime =
    outcome?.report?.results.filter((t) => t.error).map((t) => problem(t.error, source)) ?? []
  const errors = checked.length ? checked : runtime
  async function execute(reveal = true) {
    run.current?.abort()
    if (reveal) setTab('results')
    if (checked.length || !hasBuild || !example) return
    const job = new AbortController()
    run.current = job
    setPending(true)
    setOutcome(null)
    try {
      const result = await inspectSuite(source, ir, { ...options, trace: true, signal: job.signal })
      if (!job.signal.aborted) setOutcome(result)
    } catch (e) {
      if (!job.signal.aborted) setOutcome({ error: problem(e, source) })
    } finally {
      if (!job.signal.aborted) setPending(false)
    }
  }
  useEffect(() => {
    execute(false)
    return () => run.current?.abort()
  }, [ir, retry])
  function change(next) {
    run.current?.abort()
    setPending(false)
    setOutcome(null)
    edit(next)
    remember(storage, next)
    setRestore(false)
  }
  function reveal(at) {
    dest.current = at
    if (tab === 'source') jump.current(at, at + source.slice(at).split('\n')[0].length)
    setTab('source')
  }
  useLayoutEffect(() => {
    if (dest.current == null) return
    const at = dest.current
    dest.current = null
    jump.current(at, at + source.slice(at).split('\n')[0].length)
  }, [tab])
  return (
    <div className={'suite-workspace ' + (example ? '' : 'catalog-only ') + 'show-' + tab}>
      <header>
        <Identity />
        <button className="back-to-app" onClick={close} aria-label="Back to playground">
          ← Playground
        </button>
        <div className="grow" />
        <Tool name="book" label="Language guide" onClick={guide} />
        {example && (
          <Tool
            name="run"
            more="run"
            label="Run tests"
            onClick={() => execute()}
            disabled={pending || !hasBuild}
          >
            <span>{pending ? 'Running…' : 'Run tests'}</span>
            <kbd>{/Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl'} ↵</kbd>
          </Tool>
        )}
      </header>
      {example && (
        <nav aria-label="Test panes" className="test-panes">
          <button aria-pressed={tab === 'source'} onClick={() => setTab('source')}>
            Test source
          </button>
          <button aria-pressed={tab === 'results'} onClick={() => setTab('results')}>
            Results
          </button>
          <button aria-pressed={tab === 'catalog'} onClick={() => setTab('catalog')}>
            Catalog
          </button>
        </nav>
      )}
      <div className="suite-grid">
        {example && (
          <section className="suite-source">
            <div className="bar">
              <b>{id}.test.frame</b>
              <div className="grow" />
              <Tool
                name="format"
                label="Format test source"
                title="Format test source (Shift + Alt + F)"
                more="format-tool"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => format.current?.()}
              >
                <span>Format</span>
              </Tool>
              <Tool
                name="suggest"
                label="Show test suggestions"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => suggest.current()}
              />
              <Tool
                name="restart"
                label="Restore test source"
                disabled={source === example}
                onClick={() => setRestore(true)}
              />
              <Tool
                name="download"
                label="Download test source"
                onClick={() => saveFile(source, id + '.test.frame', 'text/plain;charset=utf-8')}
              />
            </div>
            {restore && (
              <div className="confirm-test">
                <span>Replace this test draft?</span>
                <button onClick={() => setRestore(false)}>Cancel</button>
                <button
                  onClick={() => {
                    change(example)
                    retryAt((n) => n + 1)
                  }}
                >
                  Restore
                </button>
              </div>
            )}
            <Editor
              {...{
                source,
                ir,
                jump,
                suggest,
                format,
                I,
                highlight,
                applied: hasBuild && !checked.length,
                auto: false
              }}
              test
              editorLabel="Frame test source"
              statusLabel="Checked"
              completeSource={completeTests}
              onEdit={change}
              problems={errors}
              run={() => execute()}
            />
          </section>
        )}
        <section className="suite-results">
          {example && (
            <div className="bar suite-switch">
              <button aria-pressed={tab !== 'catalog'} onClick={() => setTab('results')}>
                Results
              </button>
              <button aria-pressed={tab === 'catalog'} onClick={() => setTab('catalog')}>
                Catalog
              </button>
              <div className="grow" />
              <small>Isolated run</small>
            </div>
          )}
          <div className="suite-scroll" key={tab === 'catalog' ? 'catalog' : 'results'}>
            {!hasBuild ? (
              <div className="run-message">
                <h2>Build the current source first</h2>
                <p>Return to the playground and run the latest edit to test this version.</p>
                <button onClick={close}>Back to source</button>
              </div>
            ) : tab === 'catalog' || !example ? (
              <Catalog
                id={id}
                data={outcome?.catalog ?? fallback}
                saveFile={saveFile}
                report={outcome?.report}
                source={source}
                ir={ir}
              />
            ) : pending ? (
              <div className="run-message" role="status">
                Running tests…
              </div>
            ) : checked.length || outcome?.error ? (
              <div className="run-message bad">
                <h2>Check the test source</h2>
                <p>{(checked[0] ?? outcome.error).message}</p>
                <button onClick={() => reveal((checked[0] ?? outcome.error).at)}>Go to issue</button>
              </div>
            ) : outcome ? (
              <Results report={outcome.report} source={source} reveal={reveal} />
            ) : (
              <div className="run-message">
                <h2>Test source changed</h2>
                <p>Run the edited suite to update its results.</p>
                <button onClick={() => execute()}>Run edited suite</button>
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  )
}
