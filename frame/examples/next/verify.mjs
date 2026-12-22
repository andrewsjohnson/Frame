import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const html = readFileSync('out/index.html', 'utf8')
const markup = html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
for (const label of ['Trail archive', 'Ocean collection', 'Tidal glass', 'Blue hour'])
  assert.ok(markup.includes('>' + label + '<'), 'Missing prerendered ' + label)
assert.doesNotMatch(html, /archive\.featured/)
const base = 'out/_next'
const scripts = readdirSync(base, { recursive: true }).filter((name) => name.endsWith('.js'))
assert.ok(scripts.length)
for (const file of scripts)
  assert.doesNotMatch(readFileSync(join(base, file), 'utf8'), /archive\.featured/, file)
console.log(
  `Found both presets in the initial HTML. Checked ${scripts.length} browser scripts for the private source name.`
)
