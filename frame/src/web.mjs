import { readFileSync } from 'node:fs'
import { fail } from './parser.mjs'
import { clientProgram, standaloneProgram } from './target.mjs'
import { functionLibrary, splitProgram } from './graph.mjs'
import { emitImportChecks, emitJSDeclarations, emitRSCDeclarations } from './declarations.mjs'
import { checkHosts, checkReactEntry } from './interop.mjs'
import { mappedModule } from './source-map.mjs'

function load(path) {
  return readFileSync(new URL(path, import.meta.url), 'utf8')
}
// Small offline packer for our own known ES modules. Source programs are serialized as data.
function runtime(ir, side = 'standard') {
  const files =
    side === 'functions'
      ? ['parser', 'trails', 'design', 'interop', 'machine']
      : [
          'parser',
          'trails',
          'pool',
          'resources',
          ...(side === 'standard' ? ['catalog'] : []),
          'design',
          'interop',
          'mutations',
          'machine',
          ...(side === 'server' ? ['server', 'actions'] : ['palette', 'react']),
          ...(side === 'client' ? ['island'] : [])
        ]
  const body = files
    .map((f) =>
      load('./' + f + '.mjs')
        .split(side === 'functions' && f === 'machine' ? 'const initialStatus =' : undefined)[0]
        .replace(/^import\s+(?:\{[^}]*\}|\w+)\s+from\s+['"][^'"]+['"];?/gm, '')
        .replace(/^export /gm, '')
    )
    .join('\n')
  const imports = [],
    bindings = []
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
    body +
    '\nconst program = ' +
    JSON.stringify(ir).replace(/</g, '\\u003c') +
    '\n' +
    bindings.join('\n') +
    (bindings.length ? '\n' : '')
  )
}
function reactModule(original, options, directive) {
  const ir = clientProgram(original)
  checkReactEntry(ir)
  const text = `import * as React from "react"
${runtime(ir)}
export {jsonSource}
export {querySource}
export {createResourceCache}
export const cssText=emitCSS(program)
export function configure(options={}) {return createReactHost(React,program,{sources:{'api.search':searchPresets},...options}).App}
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

function page(ir, title) {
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
${runtime(ir)}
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
  const serverText = `import * as React from "react"
${roots.length ? 'import DefaultIsland from "./Frame.client.mjs"' : 'const DefaultIsland = null'}
${runtime(graph, 'server')}
${client.sources.some((d) => d.mutation) ? 'export function bindActions(options) { return createServerActions(program.client,options) }' : ''}
export function configure({Island=DefaultIsland,...options}={}) {
  return createServerPage(React,program,Island,options)
}
export default configure()
`
  const clientText = roots.length
    ? `'use client'
import * as React from "react"
${runtime(client, 'client')}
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
