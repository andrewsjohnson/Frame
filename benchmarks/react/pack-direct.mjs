import { writeFileSync, readFileSync } from 'node:fs'
export function pack(script, measure, median) {
  const report = JSON.parse(readFileSync('direct-results.json', 'utf8'))
  if (
    report.frame !== JSON.parse(readFileSync('../../frame/package.json', 'utf8')).version ||
    report.react !== JSON.parse(readFileSync('node_modules/react/package.json', 'utf8')).version
  )
    throw Error('Run the counter benchmark with this SDK and React before packing')
  const notices = ['react', 'react-dom', 'scheduler']
    .map((name) => name + '\n' + readFileSync('node_modules/' + name + '/LICENSE', 'utf8'))
    .join('\n')
    .replaceAll('--', '—')
  const labels = { Direct: 'Frame Direct', Current: 'Regular Frame', Memo: 'Memoized React' }
  const rows = Object.keys(labels)
    .map(
      (id) =>
        `<tr><th>${labels[id]}</th><td id="${id}click"></td><td id="${id}slider"></td><td>${report.sizes[id].gzip.toLocaleString('en-US')}</td></tr>`
    )
    .join('')
  const cells = Object.keys(labels)
    .map((id) => `<article><strong>${labels[id]}</strong><section id="${id}"></section></article>`)
    .join('')
  delete report.samples
  const html = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Frame · Direct updates</title>
<!-- ${notices} -->
<style>
*{box-sizing:border-box}body{margin:0;background:#f6f5ef;color:#182e2a;font:16px/1.5 system-ui}main{max-width:950px;margin:auto;padding:6vw 18px}header{border-bottom:1px solid #b8c3be;display:flex;justify-content:space-between;font:600 12px monospace;letter-spacing:.1em;padding-bottom:17px}h1{font:normal clamp(37px,6vw,64px)/1.06 Georgia;margin:36px 0 12px;letter-spacing:-.035em}
p{max-width:680px;color:#495e58}table{border-collapse:collapse;width:100%;font-variant-numeric:tabular-nums;margin:26px 0 18px}td,th{text-align:right;padding:14px 6px;border-bottom:1px solid #d1d6cf}th:first-child{text-align:left}thead{font-size:13px}tbody tr:first-child{background:#d9efe0}button{font:inherit;background:#105946;border:none;color:white;padding:10px 16px;border-radius:6px;cursor:pointer}button:disabled{opacity:.6}small{display:block;color:#53655f;margin:14px 0 26px}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:14px}article{background:white;border:1px solid #d4dcd4;padding:18px;border-radius:9px}article strong{font-size:13px;color:#44665c}section>div{display:flex;flex-direction:column;gap:12px}section h2{margin:14px 0 5px;font-weight:500}label{display:flex;align-items:center;gap:5px}input{min-width:0;flex:1;accent-color:#105946}section button{background:#e4eee8;color:#105946} @media(max-width:520px){td,th{padding:10px 3px;font-size:13px}thead th{font-size:11px}}
</style><main><header><span>FRAME / COMPILER LAB</span><span>01 · COUNTER</span></header>
<h1>Direct updates</h1>
<p>One counter, three implementations. Compare how long it takes to update the page after a click or a slider change. Lower values are better.</p>
<table><thead><tr><th>Build</th><th>Click (µs)</th><th>Slider (µs)</th><th>Gzip (bytes)</th></tr></thead><tbody>${rows}</tbody></table>
<button id="run">Run on this device</button>
<small id="status" aria-live="polite">Recorded in ${report.engine} ${report.browser} · React ${report.react}</small>
<div class="grid">${cells}</div>
<p>Try the counters above. Running the test resets them. Keep the tab visible while the benchmark runs.</p>
<small>Six rounds, 24 timed batches of 400 updates each, after six warmup batches. Median of round medians. Each update includes an event and a DOM check. Paint time is excluded. Bundle sizes include React and React DOM and stay fixed across devices.</small>
</main><script>${script.replace(/<\/script/gi, '<\\/script')}</script>
<script>
const report=${JSON.stringify(report).replaceAll('<', '\\u003c')},measure=${measure},median=${median}
const ids=['Direct','Current','Memo'], byId=id=>document.getElementById(id)
const show=(mode,id,us)=>byId(id+mode).textContent=us.toFixed(2)
for(const mode in report.summary)for(const id of ids)show(mode,id,report.summary[mode][id].us)
window.mount(0,'play')
byId('run').onclick=async()=>{
 const status=byId('status'),run=byId('run'),grid=document.querySelector('.grid')
 run.disabled=true;grid.inert=true
 try{
 const results=[]
 for(let round=0;round<report.rounds;round++){
 status.textContent='Running round '+(round+1)+' of '+report.rounds+'…'
 await new Promise(r=>setTimeout(r,70))
 window.mount(2147483646,1)
 results.push(await measure({...report,round,ids}))
 }
 for(const mode in report.summary)for(const id of ids)show(mode,id,median(results.map(r=>median(r[mode][id]))))
 status.textContent='Your device · Six rounds completed. All checks passed.'
 }catch(e){status.textContent='Test stopped. '+e.message}
 finally{window.mount(0,'play');grid.inert=false;run.disabled=false}
}
</script></html>`
  writeFileSync('Frame-Direct-Benchmark.html', html)
}
