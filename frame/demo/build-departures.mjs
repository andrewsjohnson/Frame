import { buildReplay } from './build-replay.mjs'

// Compile both examples so the comparison exercises the actual schedulers.
buildReplay('Departures', './departures.template.html', (source) => {
  const serial = source.replace(/^( +)parallel \{\n([\s\S]+?)^\1\}\n/m, (_, indent, body) =>
    body.replace(/^    /gm, '')
  )
  if (serial === source || serial.includes('parallel {')) throw Error('Expected one parallel group')
  return serial
})
