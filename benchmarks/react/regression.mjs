// Run correctness checks first. Compare both SDKs on the same host, in the
// same browser session per suite. Never overwrite checked-in measurements.
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
const root = fileURLToPath(new URL('.', import.meta.url))
const relay = resolve(root, '../../Relay')
const engine = process.env.ENGINE ?? 'chromium'
const baseline = process.env.FRAME_BASELINE && resolve(process.env.FRAME_BASELINE)
if (!baseline || !existsSync(resolve(baseline, 'src/web.mjs')))
  throw Error('Set FRAME_BASELINE to the trusted reference SDK containing src/web.mjs')
if (!['chromium', 'firefox', 'webkit'].includes(engine)) throw Error('Unsupported browser')
const env = { ...process.env, FRAME_BASELINE: baseline, RELAY_ENGINE: engine }
if (env.CHROME) env.RELAY_CHROME = env.CHROME
const command = (cwd, args, gate = false) => {
  const result = spawnSync(process.execPath, args, { cwd, env, stdio: 'inherit' })
  if (result.error) throw result.error
  if (result.status !== 0) {
    if (!gate) throw Error('Check failed: ' + args.join(' '))
    process.exitCode = 1
  }
}
command(root, ['--test', 'budgets.test.mjs'])
command(root, ['verify-profile.mjs'])
command(root, ['direct-ssr.mjs'])
command(root, ['verify-direct-hydration.mjs'])
command(root, ['verify-bindings.mjs'])
command(root, ['verify-rows.mjs'])
command(relay, ['benchmark/profile.mjs'])
command(relay, ['benchmark.mjs', '--smoke'])
for (const [cwd, script, name] of [
  [root, ['run.mjs'], ''],
  [root, ['apps.mjs', '--rows', '--series'], 'rows-series-'],
  [root, ['apps.mjs', '--saves'], 'saves-'],
  [root, ['apps.mjs', '--form'], 'form-'],
  [relay, ['benchmark.mjs'], 'relay-']
]) {
  command(cwd, script)
  const suite = name ? name.split('-')[0] : 'controls'
  command(
    root,
    ['budgets.mjs', '--suite', suite, resolve(cwd, 'results-' + name + engine + '.json')],
    true
  )
}
if (process.env.FRAME_ADVANCED_REFERENCE || process.argv.includes('--advanced')) {
  command(root, ['advanced.mjs'])
  command(
    root,
    [
      'budgets.mjs',
      '--suite',
      'advanced',
      'results-advanced-' + engine + '.json',
      ...(process.env.FRAME_ADVANCED_REFERENCE ? [resolve(process.env.FRAME_ADVANCED_REFERENCE)] : [])
    ],
    true
  )
}
