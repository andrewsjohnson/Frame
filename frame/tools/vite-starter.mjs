import { copyFileSync, mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { syncProject } from './project-types.mjs'

export function addViteStarter(directory) {
  const dest = resolve(directory)
  const vendor = join(dest, 'vendor')
  mkdirSync(vendor)
  // The starter cannot depend on a checkout path or an unpublished registry name.
  const npm = process.env.npm_execpath
  const useNode = npm && /npm-cli\.js$/.test(npm)
  const result = spawnSync(
    useNode ? process.execPath : process.platform === 'win32' ? 'npm.cmd' : 'npm',
    [...(useNode ? [npm] : []), 'pack', '--ignore-scripts', '--json', '--pack-destination', vendor],
    { cwd: fileURLToPath(new URL('../', import.meta.url)), encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 }
  )
  if (result.status !== 0)
    throw result.error ?? Error('Could not pack the local Frame SDK. ' + result.stderr)
  renameSync(join(vendor, JSON.parse(result.stdout)[0].filename), join(vendor, 'frame-language.tgz'))
  const template = fileURLToPath(new URL('../vite/starter/', import.meta.url))
  for (const name of [
    'README.md',
    'index.html',
    'style.css',
    'main.tsx',
    'tsconfig.json',
    'vite.config.mjs',
    'package.json'
  ])
    copyFileSync(join(template, name), join(dest, name))
  writeFileSync(join(dest, '.gitignore'), 'node_modules/\ndist/\n.frame-cache/\n*.d.frame.ts\n')
  syncProject(dest)
}
