import { directModule } from './direct.mjs'
import { readFileSync } from 'node:fs'
import { localPlan } from './local-plan.mjs'
import { fail } from './parser.mjs'
import { clientProgram, standaloneProgram } from './target.mjs'
import { functionLibrary, splitProgram } from './graph.mjs'
import { emitImportChecks, emitJSDeclarations, emitRSCDeclarations } from './declarations.mjs'
import { checkHosts, checkReactEntry } from './interop.mjs'
import { mappedModule } from './source-map.mjs'
import { frameVersion } from './version.mjs'

function load(path) {
  return readFileSync(new URL(path, import.meta.url), 'utf8')
}
// The runtime is written to be read, and about an eighth of it is comment
// lines. A generated module is not where anyone reads them, so they stay
// behind. Only a line that holds nothing but a comment goes. A test compares
// the code that is left with the original, token by token.
export const runtimeFiles = [
  'actions',
  'catalog',
  'collation',
  'collections',
  'controls',
  'design',
  'interop',
  'island',
  'local-eval',
  'local-labels',
  'local-react',
  'local-rows',
  'local-writes',
  'machine',
  'mutations',
  'number-text',
  'palette',
  'parser',
  'pool',
  'react',
  'resources',
  'scalar',
  'server',
  'text-input',
  'time',
  'trails',
  'update-trace',
  'values'
]
export const withoutCommentLines = (text) =>
  text
    .split('\n')
    .filter((line) => !/^\s*\/\//.test(line))
    .join('\n')
function runtimeSource(name) {
  if (!runtimeFiles.includes(name))
    throw Error('Add ' + name + ' to runtimeFiles, so its comments are checked')
  return withoutCommentLines(load('./' + name + '.mjs'))
}
// Small offline packer for our own known ES modules. Source programs are serialized as data.
// A type or clock name in the checked program means the time module is needed.
// A false match from text in the program only costs its size.
const usesTime = (data) =>
  /\b(Date|Instant|TimeOfDay|DateTime|Duration)\b|clock\.instant/.test(JSON.stringify(data))
// Select, Link and Image are marked by the checker. A live preview receives its
// program later, so it always has their code.
const usesControls = (node) =>
  !!node &&
  typeof node === 'object' &&
  (node.settles === true ||
    node.name === 'Table' ||
    node.name === 'Pager' ||
    Object.values(node).some(usesControls))
function inlineRuntime(side, plan, sorts, controls, time, numbers) {
  const local = side === 'local'
  const files = local
    ? [
        'parser',
        'scalar',
        'design',
        'local-eval',
        'update-trace',
        'pool',
        'resources',
        ...(plan.textInput ? ['text-input'] : []),
        ...(plan.labels ? ['local-labels'] : []),
        ...(plan.rows ? ['values', 'local-rows'] : []),
        ...(plan?.writes ? ['values', 'mutations', 'local-writes'] : []),
        'local-react'
      ]
    : side === 'functions'
      ? [
          'parser',
          'scalar',
          'values',
          'collation',
          'number-text',
          'trails',
          'design',
          'interop',
          'machine'
        ]
      : [
          'parser',
          'trails',
          'pool',
          'resources',
          ...(side === 'standard' ? ['catalog'] : []),
          'design',
          'interop',
          'mutations',
          'scalar',
          'values',
          ...(controls ? ['controls'] : []),
          'collation',
          'number-text',
          'collections',
          'update-trace',
          'machine',
          ...(side === 'server' ? ['server', 'actions'] : ['palette', 'text-input', 'react']),
          ...(side === 'client' ? ['island'] : [])
        ]
  function part(name) {
    const body = runtimeSource(name)
    // The emitted targets read checked data. No target parses source.
    if (name === 'parser') return body.split('const forbidden =')[0]
    if (name === 'machine' && side === 'functions') return body.split('const initialStatus =')[0]
    if (local && name === 'resources') return body.slice(body.indexOf('export function jsonSource'))
    return body
  }
  // The scalar rules import the time module, or a stand-in for it.
  const stub = 'const timeBuiltins = {}, timeValue = () => {}, durationMaths = timeValue\n'
  if (time) files.splice(files.indexOf('scalar'), 0, 'time')
  // Only programs that sort in a language need the code that reads its table.
  // A live preview receives its program later, so it always has the code.
  return (
    (time ? '' : stub) +
    files
      .filter((f) => f !== 'collation' || sorts)
      // The same goes for writing numbers in a language.
      .filter((f) => f !== 'number-text' || numbers)
      .map((f) =>
        part(f)
          .replace(/^export \{[^}]*\}\s*$/gm, '')
          .replace(/^import\s+(?:\{[^}]*\}|\w+)\s+from\s+['"][^'"]+['"];?/gm, '')
          .replace(/^export /gm, '')
      )
      .join('\n')
  )
}

// The Vite plugin resolves these imports from the same SDK as the compiler.
// Share code across entries, keeping bindings and mutable program state local.
export const runtimePrefix = 'virtual:frame-language/runtime/'
// A CLI build can import the runtime from the installed package instead of
// carrying a copy. Any bundler then keeps one copy for all such modules. The
// module and the package must be the same release, so the module checks.
export const packageRuntime = 'frame-language/runtime/'
const sharedRuntime = (options) =>
  options?.vite ?? (options?.sharedRuntime ? { prefix: packageRuntime } : undefined)
function runtime(ir, side = 'standard', shared, plan) {
  const imports = [],
    bindings = []
  let data = ir
  if (plan) {
    // Keep expression offsets for mapped errors and widget offsets for the
    // inspector. Editor metadata and declaration spans have no client use.
    function compact(node) {
      if (Array.isArray(node)) return node.map(compact)
      if (!node || typeof node !== 'object') return node
      const out = {}
      for (const [k, value] of Object.entries(node)) {
        if (
          value == null ||
          [
            'end',
            'insert',
            'annotation',
            'trailing',
            'hasParens',
            'methodAt',
            'valueAt',
            'effects',
            'declared',
            'doc',
            'origin'
          ].includes(k)
        )
          continue
        out[k] = compact(value)
      }
      return out
    }
    data = {
      entry: ir.entry,
      components: compact(ir.components),
      functions: compact(ir.functions),
      design: ir.design,
      wasm: ir.wasm,
      ...(plan.rows && { records: ir.records }),
      ...(plan.writes && { sources: ir.sources, records: ir.records, unions: ir.unions })
    }
  }
  if (shared) {
    function use(file, names) {
      imports.push('import {' + names + '} from "' + (shared.prefix ?? runtimePrefix) + file + '.mjs"')
    }
    if (shared.prefix) {
      use('version', 'frameVersion')
      bindings.push(
        'if (frameVersion !== ' +
          JSON.stringify(frameVersion) +
          ') throw Error("This module was built with Frame ' +
          frameVersion +
          ' and found the runtime of Frame " + frameVersion + ". Build it again with the installed version.")'
      )
    }
    if (side !== 'server') {
      use('design', side === 'local' ? 'emitLocalCSS' : 'emitCSS')
      use('resources', 'jsonSource,querySource')
      use('pool', 'createResourceCache')
    }
    if (side === 'server') {
      use('server', 'createServerPage')
      if (ir.client.sources.some((d) => d.mutation)) use('actions', 'createServerActions')
    } else if (side === 'client') use('island', 'createIsland')
    else if (side === 'local') {
      use('local-react', 'createLocalComponent')
      if (plan.labels) use('local-labels', 'localLabels')
      if (plan.rows) use('local-rows', 'localRows')
      if (plan.writes) use('local-writes', 'localWrites')
      if (plan.textInput) use('text-input', 'createTextInput')
    } else {
      if (side !== 'program') use('catalog', 'searchPresets')
      if (side === 'vite') use('vite-client', 'createViteComponent,updateFrameModule')
      else use('react', 'createReactHost')
    }
    if (ir.design && shared.registerDesign) {
      imports.push('import frameDesign from ' + JSON.stringify(shared.registerDesign(ir.design)))
      data = { ...data, design: undefined }
      bindings.push('program.design = frameDesign')
    }
  }
  function bind(unit, prefix) {
    unit?.functions.forEach((f, i) => {
      if (!f.js) return
      const { exportName, specifier } = f.js
      if (!/^[A-Za-z_]\w*$/.test(exportName)) throw Error('Invalid JavaScript export name')
      if (f.js.plan) return
      if (f.js.effects?.length) {
        // Only dispatch may evaluate this module. No static import in SSR or RSC.
        const loadModule = 'import' + '(' + JSON.stringify(specifier) + ')'
        bindings.push(prefix + '.functions[' + i + '].load = () => ' + loadModule)
        return
      }
      const local = 'frameImport' + imports.length
      imports.push('import { ' + exportName + ' as ' + local + ' } from ' + JSON.stringify(specifier))
      bindings.push(prefix + '.functions[' + i + '].implementation = ' + local)
    })
  }
  if (side === 'server') {
    bind(ir.server, 'program.server')
    bind(ir.client, 'program.client')
  } else bind(ir, 'program')
  return (
    imports.join('\n') +
    (imports.length ? '\n' : '') +
    (shared
      ? ''
      : inlineRuntime(
          side,
          plan,
          !data || [data, data.server, data.client].some((x) => x?.collations),
          !data || usesControls(data),
          !data || usesTime(data),
          !data || [data, data.server, data.client].some((x) => x?.numbers)
        )) +
    '\nconst program = ' +
    JSON.stringify(data).replace(/</g, '\\u003c') +
    '\n' +
    bindings.join('\n') +
    (bindings.length ? '\n' : '')
  )
}
function localFactory(plan, options) {
  const helpers = []
  if (plan.labels) helpers.push('localLabels')
  if (plan.rows) helpers.push('localRows')
  if (plan.writes) helpers.push('localWrites')
  if (plan.textInput) helpers.push('createTextInput')
  return (
    'createLocalComponent(React,program,' +
    JSON.stringify(plan) +
    ',' +
    options +
    ',{' +
    helpers.join(',') +
    '})'
  )
}
function reactModule(original, options, directive) {
  const ir = clientProgram(original)
  checkReactEntry(ir)
  const shared = sharedRuntime(options)
  if (shared?.dev) {
    const module = `import * as React from "react"
${runtime(ir, 'vite', shared)}
export {jsonSource,querySource,createResourceCache}
export const cssText=emitCSS(program)
export function configure(options={}) {
  return createViteComponent(React,live,{sources:{'api.search':searchPresets},...options${shared.hideValues ? ',hideValues:true' : ''}},${!!shared.devtools})
}
const live=updateFrameModule(import.meta.hot,program)
export default configure()
if(import.meta.hot) import.meta.hot.accept()
`
    return mappedModule(directive + module, original, { program: ir }, options)
  }
  const plan = options?.local === false ? null : localPlan(ir)
  if (options?.direct && !options.sourceMap && !shared) {
    const code = directModule(ir, plan, options.onDirectFallback)
    if (code) {
      const resources = runtimeSource('resources')
      return (
        directive +
        code +
        runtimeSource('pool') +
        '\n' +
        resources.slice(resources.indexOf('export function jsonSource'))
      )
    }
  }
  const catalog = ir.sources?.some((s) => s.name === 'api.search')
  const side = plan ? 'local' : catalog ? 'standard' : 'program'
  const app = plan
    ? localFactory(plan, 'options')
    : catalog
      ? "createReactHost(React,program,{sources:{'api.search':searchPresets},...options}).App"
      : 'createReactHost(React,program,options).App'
  const text = `import * as React from "react"
${runtime(ir, side, shared, plan)}
export {jsonSource}
export {querySource}
export {createResourceCache}
export const cssText=${plan ? 'emitLocalCSS' : 'emitCSS'}(program)
export function configure(options={}) {return ${app}}
export default configure()
`
  return mappedModule(directive + text, original, { program: ir }, options)
}
export function emitReact(ir, options) {
  return reactModule(ir, options, '')
}
export function emitReactClient(ir, options) {
  return reactModule(ir, options, "'use client'\n")
}
export function emitHTML(ir) {
  ir = standaloneProgram(ir)
  checkHosts(ir, null, true)
  const needed = ir.components
    .find((c) => c.name === ir.entry)
    .params.find((p) => !p.init && p.type !== 'View?')
  if (needed)
    fail(
      needed,
      'HTML entry requires a default for ' + needed.name,
      'E0601',
      'Supply a default or use --target react to receive props.'
    )
  const plan = localPlan(ir)
  if (plan)
    return `${page(ir, ir.entry, 'local', plan)}
const issue=e=>{document.getElementById('issue').textContent=e.message}
const App=${localFactory(plan, '{onError:issue}')}
createRoot(document.getElementById('app'),{onUncaughtError:issue}).render(React.createElement(App))
</script></body></html>`
  return `${page(ir, ir.entry)}
const store={async write(x){localStorage.setItem('frame:${ir.entry}',JSON.stringify(x))}}
const issue=e=>{document.getElementById('issue').textContent=e.message}
try{
  const config={store,resourceCache:createResourceCache(),onError:issue,sources:{'api.search':searchPresets}}
  const instance=mount(program,config)
  const {Render}=createReactHost(React,program,config)
  createRoot(document.getElementById('app')).render(React.createElement(Render,{instance}))
}catch(e){issue(e)}
</script></body></html>`
}

function page(ir, title, side, plan) {
  const license = load('../vendor/NOTICE.txt')
  const vendor = load('../vendor/react.js').replace(/<\/script/gi, '<\\/script')
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title} · Frame</title><style>
@layer frameBase, playground, frame;
@layer playground {
*{box-sizing:border-box}body{margin:0;min-height:100svh;display:grid;place-items:center;background:#101116;color:#eaeaf3;font:16px/1.4 system-ui}
main{width:min(560px,96vw);padding:22px}h2{margin:0}
button{border:0;border-radius:9px;background:#90eed2;padding:9px 16px;color:#08241c;cursor:pointer;font:inherit}
button:disabled{opacity:.45}canvas{border-radius:12px}
.frame-slider,.frame-toggle,.frame-palette{display:flex;align-items:center;gap:14px;flex-wrap:wrap}
.frame-slider input{flex:1;min-width:84px}input{accent-color:#90eed2}
html:has(.frame-textfield){scrollbar-gutter:stable}
body:has(.frame-textfield){align-items:start;grid-template-columns:minmax(0,1fr)}
body:has(.frame-textfield) main{max-width:100%}
.frame-row>.frame-textfield{flex:1 1 140px}
.frame-textfield{flex:none;min-width:0;max-width:100%;border:1px solid #414550;border-radius:8px;background:#1c1e26;color:inherit;font:inherit;padding:10px 12px}
.frame-row>.frame-textfield[data-commit=blur]{flex:1 1 0;field-sizing:content;max-height:12rem;resize:none}
.frame-row>.frame-toggle{white-space:nowrap;flex:none;flex-direction:row-reverse}
.frame-select{border:1px solid #414550;border-radius:8px;background:#1c1e26;color:inherit;font:inherit;padding:10px 12px}
.frame-link{color:#90eed2;text-underline-offset:3px}
.frame-textfield:focus{outline:2px solid #90eed2;outline-offset:1px}
.frame-toggle:has(input:checked){color:#90eed2}
.frame-toggle{cursor:pointer;gap:8px}.frame-toggle input{margin:0;width:17px;height:17px}
.frame-button[data-quiet]{background:#292d37;color:#c2d6dd;font-size:14px}
@media(max-width:440px){main{padding:12px}.frame-row{gap:8px!important}.frame-button{padding:10px}.frame-row:has(>.frame-textfield:first-child + .frame-toggle)>.frame-textfield{flex-basis:100%}}
.frame-palette button{padding:0;color:#ddd}
.frame-palette input{height:28px;width:34px;background:none;border:0}
.frame-spinner{display:flex;align-items:center;gap:10px}.frame-spinner i{width:18px;height:18px;border:2px solid #335951;border-top-color:#90eed2;border-radius:50%;animation:spin 0.8s linear infinite}
@keyframes spin{to{transform:rotate(360deg)}}@media(prefers-reduced-motion:reduce){.frame-spinner i{animation:none}}
.frame-column h2{font-size:18px}.frame-column .frame-text{font-size:14px;color:#abb3c2}
.frame-errortext,#issue{color:#ff9988}output{min-width:3ch}
}
</style></head><body><main><div id="app"></div><p role="alert" id="issue"></p></main>
<!-- ${license} -->
<script>${vendor}</script>
<script type="module">
${runtime(ir, side, undefined, plan)}
const {React,createRoot}=FrameVendor
`
}
export function emitDevHTML() {
  return `${page(null, 'Live')}
const root=createRoot(document.getElementById('app'))
const status=document.createElement('footer')
const dot=document.createElement('span')
const reset=document.createElement('button')
const issue=document.getElementById('issue')
issue.style.cssText='white-space:pre-wrap;overflow-wrap:anywhere;font:14px/1.5 monospace'
status.style.cssText='display:flex;align-items:center;justify-content:space-between;color:#90eed2;font-size:13px;padding:18px 0;border-top:1px solid #33343f'
reset.textContent='Reset state'
reset.style.cssText='background:#282b34;color:#cfe0ff;padding:6px 10px'
status.append(dot,reset)
document.querySelector('main').append(status)
let live,last,problem=''
function show(message){
  issue.textContent=message
  dot.textContent=message?(live?'Last working preview':'Waiting for a valid build'):'● Live · '+last.entry
  reset.disabled=!live
}
function install(ir,keep){
  function report(error) {
    const loc=error.frame ?? (error instanceof FrameError && ir.frameSites?.[error.at]?.location)
    show(loc ? loc.file+':'+loc.line+':'+loc.column+'  '+error.code+'  '+error.message : error.message)
  }
  try{
    if(keep && live?.restyle(ir)){last=ir;show(problem);return}
    const candidate=createLivePreview(React,ir,{
      sources:{'api.search':searchPresets},
      store:{async write(value){localStorage.setItem('frame:'+ir.entry,JSON.stringify(value))}},
      onError:report
    },keep?live:null)
    live?.dispose()
    live=candidate
    last=ir
    root.render(React.createElement(live.Render,{instance:live.m}))
    show(problem)
  }catch(e){report(e)}
}
reset.onclick=()=>{if(last)install(last,false)}
const events=new EventSource('/events')
events.onmessage=e=>{
  const data=JSON.parse(e.data)
  problem=data.error||''
  if(data.ir){
    // Keep diagnostics out of the semantic equality checks used for hot reload.
    const sites={}
    for(const [at,location] of Object.entries(data.positions??{}))
      sites[at]={location,invoke:(fn,e,env,read)=>fn(e,env,read)}
    Object.defineProperty(data.ir,'frameSites',{value:sites})
    install(data.ir,true)
  }
  else show(problem)
}
events.onerror=()=>{dot.textContent='Reconnecting…'}
dot.textContent='Connecting…'
</script></body></html>`
}

// Paired outputs use fixed relative imports so a build directory can move
// between a standalone demo and a React Server Components framework.
export function emitRSC(ir, options) {
  const graph = splitProgram(ir)
  const { roots, server, client } = graph
  if (!server.entry)
    fail(
      ir.components.find((c) => c.name === ir.entry),
      'Expected a server component at the entry for an RSC build',
      'E1131',
      'Mark the page server component or use --target react-client.'
    )
  const types = emitRSCDeclarations(graph)
  const shared = options?.sharedRuntime ? { prefix: packageRuntime } : undefined
  const serverText = `import * as React from "react"
${roots.length ? 'import DefaultIsland from "./Frame.client.mjs"' : 'const DefaultIsland = null'}
${runtime(graph, 'server', shared)}
${client.sources.some((d) => d.mutation) ? 'export function bindActions(options) { return createServerActions(program.client,options) }' : ''}
export function configure({Island=DefaultIsland,...options}={}) {
  return createServerPage(React,program,Island,options)
}
export default configure()
`
  const clientText = roots.length
    ? `'use client'
import * as React from "react"
${runtime(client, 'client', shared)}
export {jsonSource,querySource,createResourceCache}
export const cssText=emitCSS(program)
export function configure(options={}) {
  return createIsland(React,program,${JSON.stringify(roots)},options)
}
export default configure()
`
    : 'export {}\n'
  function names(items) {
    return items.map((d) => d.name)
  }
  const describe = (program) => ({
    components: names(program.components),
    functions: names(program.functions),
    sources: names(program.sources.filter((d) => !d.mutation)),
    ...(program.sources.some((d) => d.mutation)
      ? { actions: names(program.sources.filter((d) => d.mutation)) }
      : {})
  })
  const manifest = {
    version: 1,
    entry: server.entry,
    roots,
    server: describe(server),
    client: describe(client)
  }
  return {
    'Frame.server.mjs': mappedModule(
      serverText,
      ir,
      { 'program.server': server, 'program.client': client },
      options
    ),
    'Frame.client.mjs': roots.length
      ? mappedModule(clientText, ir, { program: client }, options)
      : clientText,
    'Frame.server.d.mts': types.server,
    'Frame.client.d.mts': types.client,
    'frame-manifest.json': JSON.stringify(manifest, null, 2) + '\n'
  }
}

export function emitJS(ir) {
  const { program, exports } = functionLibrary(ir)
  const bindings = exports.map(({ name, fn }, i) => {
    const index = program.functions.indexOf(fn)
    return (
      'const publicFn' +
      i +
      ' = wrapFunction(program.functions[' +
      index +
      '], ' +
      JSON.stringify(name) +
      ')\nexport { publicFn' +
      i +
      ' as ' +
      name +
      ' }'
    )
  })
  const code =
    runtime(program, 'functions') +
    `
function wrapFunction(fn,name) {
  const evaluator=engine(program,{},false)
  return (...args)=>{
    if(args.length!==fn.params.length) throw TypeError(name+' expects '+fn.params.length+' arguments')
    const values=fn.params.map((p,i)=>{
      try { return [p.name,normalize(program,p.type,args[i])] }
      catch(error){throw TypeError(name+'.'+p.name+': '+error.message)}
    })
    evaluator.reset()
    return normalize(program,fn.result,evaluator.run(fn.value,Object.fromEntries(values)))
  }
}
` +
    bindings.join('\n') +
    '\n'
  const files = { 'index.mjs': code, 'index.d.mts': emitJSDeclarations(ir, exports) }
  const imports = program.functions.filter((f) => f.js)
  if (imports.length) files['imports.mts'] = emitImportChecks(ir, imports)
  return files
}
