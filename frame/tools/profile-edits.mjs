// Drive genuine hot replacements. Keep the latest preview live at each GC.
// Only weak references to the retired objects may leave replace().
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { setImmediate as turn } from 'node:timers/promises'
import { createLivePreview, createProjectCompiler } from '../src/index.mjs'
import { firstEdition } from '../examples/tidepress/collection.mjs'
import { makePrintControls } from '../examples/tidepress/controls.mjs'
import { localLibrary } from '../examples/tidepress/local.mjs'

const batches = 6
const count = Number(process.argv[2] ?? 600)
if (typeof global.gc !== 'function' || !Number.isInteger(count) || count < 6 || count % batches)
  throw Error('Run node --expose-gc tools/profile-edits.mjs [positive multiple of 6]')
const read = (name) => readFileSync(new URL('../examples/' + name, import.meta.url), 'utf8')
const studio = read('tidepress/Studio.frame')
const tasks = read('Tasks.frame')
const catalog = read('tidepress/Catalog.frame')

async function run(entry, files, options, field) {
  const compile = createProjectCompiler()
  const retired = []
  let preview = createLivePreview({}, compile(files(0), entry), options)
  const samples = []
  function replace(n) {
    const draft = 'Draft ' + n
    preview.m.bind(field, draft)
    const next = createLivePreview({}, compile(files(n), entry), options, preview)
    retired.push([new WeakRef(preview), new WeakRef(preview.m)])
    preview.dispose()
    preview = next
    const state = preview.m.getSnapshot().state
    assert.equal(entry === 'Tasks.frame' ? state.draft : state.draft.title, draft)
  }
  try {
    for (let n = 1; n <= count; n++) {
      replace(n)
      if (n % (count / batches)) continue
      // A WeakRef keeps its referent through the current job. Also let any
      // pending resource promise callbacks finish before counting survivors.
      await turn()
      global.gc()
      await turn()
      global.gc()
      const sample = {
        edits: n,
        heapBytes: process.memoryUsage().heapUsed,
        retainedPreviews: retired.filter(([ref]) => ref.deref()).length,
        retainedRoots: retired.filter(([, ref]) => ref.deref()).length,
        active: preview.active.size
      }
      assert.equal(sample.active, entry === 'Tasks.frame' ? 5 : 1)
      samples.push(sample)
      retired.length = 0
    }
  } finally {
    preview.dispose()
  }
  return samples
}

const tasksRun = await run(
  'Tasks.frame',
  (n) => ({
    'Tasks.frame': tasks.replace('nextId += 1', 'nextId += ' + (1 + n))
  }),
  {},
  'draft'
)
const studioRun = await run(
  'Studio.frame',
  (n) => ({
    'Catalog.frame': catalog,
    'Studio.frame': studio.replace('+ 71)', '+ ' + (71 + n) + ')')
  }),
  {
    props: { initial: firstEdition[0] },
    ...localLibrary(() => ({ getItem: () => null })),
    components: makePrintControls({})
  },
  ['draft', 'title']
)
console.log(JSON.stringify({ node: process.version, tasks: tasksRun, studio: studioRun }, null, 2))
// Heap totals include allocator and JIT variation. A chain keeping nearly all
// retired sessions alive is distinct from a few late collections.
for (const group of [tasksRun, studioRun]) {
  for (const key of ['retainedPreviews', 'retainedRoots']) {
    const retained = group.reduce((sum, sample) => sum + sample[key], 0)
    assert.ok(retained < count / 4, key + ': ' + retained + ' of ' + count + ' replacements')
  }
}
