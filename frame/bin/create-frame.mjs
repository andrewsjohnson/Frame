#!/usr/bin/env node
import { guide } from '../tools/guidance.mjs'

const args = process.argv.slice(2)
const usage = 'Usage: create-frame new-directory'
if (args.length === 1 && ['--help', '-h'].includes(args[0])) console.log(usage)
else if (args.length !== 1 || !args[0] || args[0].startsWith('-')) {
  console.error(usage)
  process.exitCode = 1
} else {
  try {
    guide('init', [args[0], '--vite'])
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
