import React from 'react'
import { compile, createProjectCompiler, diagnostics, projectFileIR, projectLocation } from '../src/index.mjs'
import { allErrors } from '../src/parser.mjs'
import Entry from '../examples/library/Search.frame'
import PresetCard from '../examples/library/PresetCard.frame'
import Catalog from '../examples/library/Catalog.frame'

export const entry = 'Search.frame'
export const Library = { [entry]: Entry, 'PresetCard.frame': PresetCard, 'Catalog.frame': Catalog }
export const fileNames = Object.keys(Library)
const compileLibrary = createProjectCompiler()

export function sameDraft(a, b) {
  return (
    a === b ||
    (typeof a === 'object' && typeof b === 'object' && fileNames.every((file) => a[file] === b[file]))
  )
}

// Runtime offsets refer to one virtual buffer. Keep the original per-file
// source and its exact ordering with the successful build for inspector edits.
export function buildDraft(draft) {
  if (typeof draft === 'string') return { draft, source: draft, ir: compile(draft) }
  const ir = compileLibrary(draft, entry)
  const source = ir.project?.files.map((x) => draft[x.file]).join('\n') ?? draft[entry]
  const fileLabel = (at) => {
    const location = locate(ir, at)
    return location.file + ' · ' + draft[location.file].slice(0, location.at).split('\n').length
  }
  return { draft, source, ir, fileLabel, projectStats: compileLibrary.stats }
}

export function locate(ir, at, end) {
  const location = ir.project ? projectLocation(ir, at) : { file: entry, at }
  return { ...location, end: end == null ? undefined : location.at + end - at }
}

// Resolve only top-level symbols present in the active module's scope.
// Use the linked name, so aliases and identically named private helpers work.
export function definitionAt(model, file, offset) {
  const { ir, draft } = model
  const unit = ir.project?.files.find((item) => item.file === file)
  if (!unit) return
  const match = [...draft[file].matchAll(/\b[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*/g)].find(
    (m) => m.index <= offset && offset <= m.index + m[0].length
  )
  if (!match || !Object.hasOwn(unit.symbols, match[0])) return
  const id = unit.symbols[match[0]]
  for (const group of ['components', 'sources', 'functions', 'records', 'unions', 'models', 'themes']) {
    const symbol = ir[group].find((d) => d.name === id)
    if (!symbol) continue
    const position = locate(ir, symbol.at)
    const declaration = draft[position.file]
      .slice(position.at)
      .match(/^(?:(?:react|server|client)\s+)?\w+\s+([\w.]+)/)
    if (!declaration) return position
    const end = position.at + declaration[0].length
    return { file: position.file, at: end - declaration[1].length, end }
  }
}

// All inspector edits are single contiguous replacements. Resolve both ends
// against the current successful build, never its pending drafts.
export function editedFile(model, next) {
  if (typeof model.draft === 'string') return { draft: next }
  const { source, ir, draft } = model
  let start = 0,
    tail = 0
  const length = Math.min(source.length, next.length)
  while (start < length && source[start] === next[start]) start++
  while (tail < length - start && source.at(-tail - 1) === next.at(-tail - 1)) tail++
  const { file, at, end } = locate(ir, start, source.length - tail)
  const original = draft[file]
  if (
    !original ||
    at < 0 ||
    end > original.length ||
    original.slice(at, end) !== source.slice(start, source.length - tail)
  )
    throw Error('The edit crosses a file boundary. Open the declaration to edit it.')
  const updated = original.slice(0, at) + next.slice(start, next.length - tail) + original.slice(end)
  return { file, draft: { ...draft, [file]: updated } }
}

export function checkDraft(draft, ir, error) {
  if (typeof draft === 'string') return diagnostics(draft, { ir, error })
  if (!error) {
    try {
      compileLibrary(draft, entry, { wasm: false })
      return []
    } catch (e) {
      error = e
    }
  }
  return allErrors(error).map((item) => projectIssue(draft, ir, item))
}
function projectIssue(draft, ir, error) {
  const location = error.file ? error : locate(ir, error.at ?? 0)
  const file = Object.hasOwn(draft, location.file) ? location.file : entry
  const offset = Math.max(0, Math.min(location.at ?? 0, draft[file].length))
  const { message, code, hint, related } = error
  // The regular diagnostic recovery loop assumes a single complete program.
  // Only use its first token and spelling hint for this module.
  const [issue] = diagnostics(draft[file], {
    ir: projectFileIR(ir, file),
    error: { message, code, hint, at: offset }
  })
  issue.file = file
  if (related && Object.hasOwn(draft, related.file)) {
    const text = draft[related.file]
    const width = text.slice(related.at).match(/^\w+/)?.[0].length ?? 0
    issue.related = {
      ...related,
      end: related.at + width,
      line: text.slice(0, related.at).split('\n').length
    }
  }
  return issue
}

export function ProjectTabs({ file, choose, draft, problems, I }) {
  function navigate(event, i) {
    const n = fileNames.length
    const next = { ArrowRight: (i + 1) % n, ArrowLeft: (i + n - 1) % n, Home: 0, End: n - 1 }[event.key]
    if (next === undefined) return
    event.preventDefault()
    choose(fileNames[next])
    event.currentTarget.parentElement.children[next].focus()
  }
  return (
    <div className="project-tabs" role="tablist" aria-label="Library files">
      {fileNames.map((name, i) => {
        const issue = problems.some((e) => e.file === name)
        const changed = draft[name] !== Library[name]
        return (
          <button
            type="button"
            key={name}
            role="tab"
            id={'project-file-' + i}
            aria-label={name}
            aria-controls="file-editor"
            aria-selected={name === file}
            tabIndex={name === file ? 0 : -1}
            title={
              name +
              (i === 0 ? ' · Entry point' : '') +
              (issue ? ' · Issue' : changed ? ' · Local edits' : '')
            }
            onKeyDown={(event) => navigate(event, i)}
            onClick={() => choose(name)}
          >
            <I name="file" size={15} />
            <span>
              {name.slice(0, -6)}
              <span className="file-suffix">.frame</span>
            </span>
            {issue ? (
              <span className="project-error" aria-label="Has errors">
                !
              </span>
            ) : changed ? (
              <span className="project-change" aria-label="Changed" />
            ) : null}
          </button>
        )
      })}
    </div>
  )
}

// Three small, uncompressed UTF-8 files. One browser download works offline
// without multiple-file permissions or a ZIP runtime dependency.
export function zipProject(files) {
  const encoder = new TextEncoder()
  const parts = [],
    index = []
  let offset = 0,
    size = 0
  const u16 = (x) => [x & 255, (x >>> 8) & 255]
  const u32 = (x) => [...u16(x), ...u16(x >>> 16)]
  for (const [name, text] of Object.entries(files)) {
    const path = encoder.encode(name),
      data = encoder.encode(text)
    let crc = -1
    for (const byte of data) {
      crc ^= byte
      for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0)
    }
    // ZIP version 2, UTF-8 name, stored, 1980-01-01, checksums and lengths.
    const info = [
      ...u16(20),
      ...u16(0x800),
      ...u16(0),
      ...u16(0),
      ...u16(33),
      ...u32(~crc),
      ...u32(data.length),
      ...u32(data.length),
      ...u16(path.length),
      ...u16(0)
    ]
    const local = new Uint8Array([...u32(0x04034b50), ...info, ...path])
    const record = new Uint8Array([
      ...u32(0x02014b50),
      ...u16(20),
      ...info,
      ...u16(0),
      ...u16(0),
      ...u16(0),
      ...u32(0),
      ...u32(offset),
      ...path
    ])
    parts.push(local, data)
    index.push(record)
    offset += local.length + data.length
    size += record.length
  }
  const footer = new Uint8Array([
    ...u32(0x06054b50),
    ...u32(0),
    ...u16(index.length),
    ...u16(index.length),
    ...u32(size),
    ...u32(offset),
    ...u16(0)
  ])
  return new Blob([...parts, ...index, footer], { type: 'application/zip' })
}
