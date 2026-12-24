// Run npm ci and npm run build in docs. The output has no network dependencies.
import MarkdownIt from 'markdown-it'
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { isAbsolute, relative, sep } from 'node:path'
import { compile, formatFrame } from '../src/index.mjs'
import { emitReact } from '../src/web.mjs'

const path = (name) => fileURLToPath(new URL(name, import.meta.url))
const read = (name) => readFileSync(path(name), 'utf8')
const asset = (name) =>
  readFileSync(path('../examples/tidepress/app/fonts/' + name + '.woff2')).toString('base64')
const { version } = JSON.parse(read('../package.json'))
const md = new MarkdownIt({ html: false })
const escape = md.utils.escapeHtml
const groups = {
  'Start here': {
    why: 'Why Frame?',
    start: 'Your first app',
    'react-start': 'Add to React',
    cli: 'Commands',
    troubleshooting: 'Troubleshooting'
  },
  Language: {
    language: 'Syntax & state',
    arguments: 'Arguments & children',
    modules: 'Modules',
    navigation: 'Typed destinations',
    composition: 'React controls',
    callbacks: 'Callback effects',
    capabilities: 'Time & randomness'
  },
  'Data flow': {
    recovery: 'Typed failures',
    recovery25: 'Reads & rollback',
    cancellation: 'Cancellation',
    parallel: 'Parallel reads',
    actions: 'Server actions',
    dependencies: 'Refresh saved data',
    server: 'Server rendering'
  },
  'JavaScript & TypeScript': {
    imports: 'Import JavaScript',
    effects: 'Effect checking',
    typescript: 'React declarations',
    functions: 'Export a library'
  },
  Workflow: {
    editor: 'Editor setup',
    updates: 'Update impact',
    collections: 'Incremental lists',
    profiling: 'Profile an update',
    direct: 'Direct React builds',
    vite: 'Vite and TypeScript',
    format: 'Formatting',
    testing: 'Tests',
    catalog: 'Component catalog',
    'source-maps': 'Source maps',
    'starter-agents': 'Agent guidance'
  },
  'Projects & release': {
    relay: 'Relay',
    tidepress: 'Tidepress',
    compatibility: 'Upgrading',
    roadmap: 'Release record',
    device: 'Device checks',
    implementation: 'Implementation notes'
  }
}
const names = Object.assign({}, ...Object.values(groups))
const files = { relay: '../../Relay/README.md', tidepress: '../examples/tidepress/README.md' }
const extra = new Map()
const slug = (s) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
const nav = Object.entries(groups)
  .map(
    ([label, rows]) =>
      `<section><h2>${escape(label)}</h2>${Object.entries(rows)
        .map(([key, title]) => `<a href="#${key}">${escape(title)}</a>`)
        .join('')}</section>`
  )
  .join('')

const chapters = []
const root = path('../')
const archive = path('../../')

function link(raw, source) {
  if (raw.startsWith('https://')) return raw
  const u = new URL(raw, new URL(source, import.meta.url))
  const filename = fileURLToPath(u)
  if (!existsSync(filename)) throw Error('Missing reference: ' + source + ' -> ' + raw)
  // Preserve portable links for sources in sibling apps and benchmarks.
  const entry = relative(archive, filename).split(sep).join('/')
  if (isAbsolute(entry) || entry === '..' || entry.startsWith('../'))
    throw Error('Reference outside the source archive: ' + raw)
  const ref = filename.startsWith(root) ? entry.slice('frame/'.length) : entry
  if (ref === 'examples/tidepress' || ref === 'examples/tidepress/README.md') return '#tidepress'
  if (ref === 'Relay/README.md') return '#relay'
  const key = ref.replace(/^docs\//, '').replace(/\.md$/, '')
  if (names[key]) return '#' + key + (u.hash ? '--' + u.hash.slice(1) : '')
  const id = 'source-' + slug(ref)
  const app = ref.endsWith('.html')
  const body = app
    ? `<p>In the extracted SDK, open <code>${escape(entry)}</code> in your browser. Each demo includes its own runtime.</p>`
    : block(readFileSync(filename, 'utf8'), ref.split('.').at(-1))
  extra.set(
    id,
    `<article id="${id}" hidden><p class="eyebrow">Archive file</p><h1>${escape(ref)}</h1>${body}</article>`
  )
  return '#' + id
}
function block(src, lang) {
  const html = escape(src.trimEnd())
  return `<div class="block"><div class="codebar"><span>${escape(lang || 'code')}</span><button type="button" class="copy">Copy</button></div><pre tabindex="0"><code>${html}</code></pre></div>`
}
md.renderer.rules.fence = (tokens, i) => block(tokens[i].content, tokens[i].info)
const stepDemo =
  '<section class="lab comparison"><div class="labbar"><span>Live example</span><span>StepControl</span></div><div id="slider"></div><div class="switcher" role="group" aria-label="Compare source"><button type="button" aria-pressed="true" id="as-frame">Frame</button><button type="button" aria-pressed="false" id="as-react">React + TypeScript</button></div><div id="frame-source">' +
  block(read('Step.frame'), 'Frame') +
  '</div><div id="react-source" hidden>' +
  block(read('Step.tsx'), 'TSX') +
  '</div></section>'
const demo = `<section class="lab"><div class="labbar"><span>Live example</span><span>Frame + React</span></div><div class="demo"><div><span class="caption">Document title</span><div id="editor"></div></div><div class="reply"><span class="caption">Server response</span><p id="pending" role="status">Press Save to send the draft.</p><div class="pair"><button id="reject" disabled>Reject</button><button id="accept" disabled>Accept</button></div></div></div></section>`
const counter = `<section class="lab"><div class="labbar"><span>Live example</span><span>App.frame</span></div><div id="counter"></div></section>`
for (const [section, items] of Object.entries(groups)) {
  for (const [id, title] of Object.entries(items)) {
    const source = files[id] || id + '.md'
    let body = read(source).replace(/^# JavaScript effects in Frame 0\.19/m, '# JavaScript effects')
    const tokens = md.parse(body, {})
    const headings = new Set()
    for (const [i, t] of tokens.entries()) {
      if (t.type === 'heading_open' && t.tag !== 'h1') {
        const key = slug(tokens[i + 1].content)
        let anchor = id + '--' + key
        while (headings.has(anchor)) anchor += '-2'
        headings.add(anchor)
        t.attrSet('id', anchor)
      }
      for (const x of t.children ?? [])
        if (x.type === 'link_open') x.attrSet('href', link(x.attrGet('href'), source))
    }
    let html = md.renderer.render(tokens, md.options, {})
    html = html
      .replace('<p>&lt;!--step--&gt;</p>', stepDemo)
      .replace('<p>&lt;!--counter--&gt;</p>', counter)
      .replace(
        '<p>&lt;!--score--&gt;</p>',
        '<section class="lab"><div class="labbar"><span>Live example</span><span>Content.frame</span></div><div id="score"></div>' +
          block(read('Content.frame'), 'Frame') +
          '</section>'
      )
      .replace('<p>&lt;!--save--&gt;</p>', demo)
      .replaceAll('<table>', '<div class="table"><table>')
      .replaceAll('</table>', '</table></div>')
    const next = Object.keys(names)[Object.keys(names).indexOf(id) + 1]
    chapters.push(
      `<article id="${id}"${id === 'why' ? '' : ' hidden'}><p class="eyebrow">${escape(section)} &nbsp;/&nbsp; ${escape(title)}</p>${html}${next ? `<a class="next" href="#${next}">Next &nbsp; · &nbsp; ${escape(names[next])} <span>→</span></a>` : ''}</article>`
    )
  }
}
function widget(text) {
  const module = emitReact(compile(text))
    .replace(/^import .*$/gm, '')
    .replace(/^export (\{|default).*$/gm, '')
    .replace(/^export /gm, '')
  return '(()=>{' + module + '\nreturn configure})()'
}
const run = `const {React,createRoot}=FrameVendor
const Score = ${widget(read('Content.frame'))}()
const Step = ${widget(read('Step.frame'))}()
const Counter = ${widget(formatFrame(read('../examples/Counter.frame')))}()
const editor = ${widget(read('Save.frame'))}
${read('reader.js')}`
const css = read('handbook.css')
  .replace('@@sans@@', asset('dm-sans'))
  .replace('@@serif@@', asset('newsreader'))
const notices = [
  '../vendor/NOTICE.txt',
  '../examples/tidepress/app/fonts/dm-sans-LICENSE.txt',
  '../examples/tidepress/app/fonts/newsreader-LICENSE.txt'
]
  .map(read)
  .join('\n')
  .replaceAll('--', '—')
const page = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Frame · Developer handbook</title>
<style>${css}</style></head><body>
<a class="skip" href="#content">Skip to content</a>
<header><button id="toggle" aria-label="Chapters" aria-expanded="false">☰</button><a class="logo" href="#why">${read('../brand/Frame.svg')}</a><span class="name">Developer handbook</span><span class="version">${version}</span><button id="find" aria-label="Search"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="10" cy="10" r="6.8"/><path d="m15 15 6 6"/></svg>Search<kbd>/</kbd></button></header>
<div id="layout"><nav id="chapters" aria-label="Chapters">${nav}</nav><main id="content" tabindex="-1">${chapters.join('')}${[...extra.values()].join('')}</main><aside id="outline" aria-label="On this page"></aside></div>
<dialog aria-label="Search the handbook"><div class="query"><input type="search" placeholder="Search the handbook" aria-label="Search the handbook"><button id="close">Close</button></div><div id="results"></div></dialog>
<!--${notices}-->
<script>${read('../vendor/react.js').replace(/<\/script/gi, '<\\/script')}</script>
<script type="module">${run.replace(/<\/script/gi, '<\\/script')}</script>
</body></html>`
if (!page.includes('id="editor"') || !page.includes('id="counter"')) throw Error('Missing live examples')
writeFileSync(path('../demo/Handbook.html'), page)
console.log(chapters.length, 'chapters,', extra.size, 'linked SDK files')
