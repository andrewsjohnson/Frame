import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { readFileSync } from 'node:fs'
import { compile } from '../../frame/src/check.mjs'
import { emitReact } from '../../frame/src/web.mjs'
import { bundle } from './harness.mjs'
import { launch, engine } from './browser.mjs'
process.chdir(fileURLToPath(new URL('.', import.meta.url)))
const source = `component Notices(start: Bool = false) {
  state a = start
  state b = false
  state msg = "B"
  let label = msg.trim()
  view {
    Toggle("Show A",bind a)
    Toggle("Show B",bind b)
    if a { Text("A") }
    if b { ErrorText(label) }
    TextField("Message",bind msg)
    if a { Text("End") }
  }
}`
const fixture = compile(source)
const probe = await bundle(
  {
    local: emitReact(fixture),
    general: emitReact(fixture, { local: false }),
    observe: readFileSync('../../frame/src/profile.mjs', 'utf8')
  },
  `
  import { StrictMode } from 'react'
  import { createRoot } from 'react-dom/client'
  import { configure as local } from 'bench:local'
  import { configure as general } from 'bench:general'
  import { observeFrame } from 'bench:observe'
  window.samples = []
  window.probes = []
  const roots = []
  for(const [i,factory] of [local,general,local].entries()){
    const node=document.getElementById('p'+i)
    const root=createRoot(node)
    const session=observeFrame(node,(event)=>window.samples.push({i,...event}))
    const App=factory({onProfile:session.onProfile})
    const render=()=>root.render(<StrictMode><App start={i===2} className="probe"/></StrictMode>)
    roots.push({render,root})
    window.probes.push(session)
    render()
  }
  window.refresh=()=>roots.forEach(p=>p.render())
  window.finish=()=>{probes.forEach(p=>p.disconnect());roots.forEach(p=>p.root.unmount())}
`
)
const browser = await launch()
try {
  const p = await browser.newPage()
  p.setDefaultTimeout(12000)
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('console', (e) => {
    if (['error', 'warning'].includes(e.type())) errors.push(e.text())
  })
  await p.setContent('<!doctype html><div id="p0"></div><div id="p1"></div><div id="p2"></div>')
  await p.addScriptTag({ content: probe.text })
  await p.waitForFunction(() => document.querySelectorAll('input').length === 9)
  await p.evaluate(() => {
    window.original = Array.from(document.querySelectorAll('input'))
    probes.forEach((p) => p.flush())
    samples.length = 0
  })
  const text = async (id, expected) => {
    const labels = await p.locator('#p' + id + ' .probe > span').allTextContents()
    assert.deepEqual(labels, expected)
  }
  for (const i of [0, 1, 2]) {
    const host = p.locator('#p' + i)
    const flip = async (n) => host.getByLabel('Show ' + n).press('Space')
    if (i === 2) await flip('A')
    await text(i, [])
    await flip('B')
    await text(i, ['B'])
    await flip('A')
    await text(i, ['A', 'B', 'End'])
    await host.getByLabel('Message').fill('  private draft  ')
    await p.evaluate(() => window.refresh())
    await text(i, ['A', 'private draft', 'End'])
    assert.equal(await host.getByRole('alert').textContent(), 'private draft')
    assert.equal(await host.locator('span + input + span').textContent(), 'End')
    await flip('B')
    await text(i, ['A', 'End'])
    await flip('A')
    await text(i, [])
  }
  const samples = await p.evaluate(() => {
    probes.forEach((p) => p.flush())
    if (!Array.from(document.querySelectorAll('input')).every((node, i) => node === original[i]))
      throw Error('Input remounted')
    const n = samples.length
    window.finish()
    probes.forEach((p) => p.flush())
    if (samples.length !== n || document.querySelector('span')) throw Error('Leaked DOM or observation')
    return samples
  })
  for (const i of [0, 1, 2]) {
    const events = samples.filter((r) => r.i === i)
    const updates = events.flatMap((r) => r.updates)
    assert.ok(updates.length >= 5)
    assert.ok(updates.every((u) => u.renderer === (i === 1 ? 'general' : 'local')))
    assert.ok(updates.some((u) => u.recomputed.includes('label') && u.expressions.length))
    const nodes = events.flatMap((r) => r.nodes)
    for (const kind of ['text', 'remove', 'insert'])
      assert.ok(
        nodes.some((n) => n.changes.includes(kind)),
        kind
      )
  }
  assert.doesNotMatch(JSON.stringify(samples), /private draft/)
  assert.deepEqual(errors, [])
  console.log(engine, 'profile, label order, alert, privacy, parent render, cleanup passed')
} finally {
  await browser.close()
}
