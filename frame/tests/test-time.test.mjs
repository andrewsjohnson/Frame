import test from 'node:test'
import assert from 'node:assert/strict'
import { compile } from '../src/check.mjs'
import { checkTests, runTests } from '../src/testing.mjs'
import { formatFrame } from '../src/format.mjs'
import { completeTests } from '../src/test-editor.mjs'

const posted =
  compile(`record Post { title: String, sent: Instant, due: Date, opens: TimeOfDay, starts: DateTime, length: Duration }
source feed.posts() -> List<Post>
component Posted(sent: Instant, due: Date) {
    state marked: Instant? = none
    resource posts = feed.posts()
    action mark() !{Time, State} {
        let at = perform clock.instant()
        edit { marked = at }
    }
    view {
        Button("Mark", onPress: mark)
        if let at = marked { Time(at, relative: true) }
        Time(sent, relative: true)
        Time(due, relative: true)
        Time(sent)
        Time(sent, pattern: "EEE HH:mm")
        Time(sent, zone: "Asia/Tokyo", time: "medium")
        match posts {
            Loading => Spinner("Loading")
            Failed(message) => ErrorText(message)
            Ready(items) => {
                for post in items key post.title {
                    Row {
                        Time(post.sent, relative: true, locale: "fr-FR")
                        Time(post.opens)
                        Time(post.starts, time: "medium")
                        Text("{inMinutes(post.length)} min")
                    }
                }
            }
        }
    }
}`)
const suite = (steps) => 'import "./Posted.frame"\ntest "demo" {\n' + steps + '\n}'
const run = (steps, options) => runTests(suite(steps), posted, options)
async function pass(steps, options) {
  const result = await run(steps, options)
  assert.equal(result.failed, 0, result.results[0]?.error?.message)
  return result.results[0]
}
const refuse = (steps) => {
  try {
    checkTests(suite(steps), posted)
  } catch (error) {
    return error
  }
  assert.fail('Expected the test to be refused')
}
const none = 'let posts = take feed.posts()\nresolve posts with []\n'

test('a case starts at the Unix epoch, read in UTC', async () => {
  await pass(
    'mount Posted(sent: "1969-12-31T23:57:00Z", due: "1970-01-02")\n' +
      none +
      'expect Time("3 minutes ago")\nexpect Time("tomorrow")\n' +
      'expect Time("Dec 31, 1969, 11:57 PM")\nexpect Time("Wed 23:57")\n' +
      'expect Time("Jan 1, 1970, 8:57:00 AM")'
  )
})

test('a mount sets the present moment and the reader’s zone', async () => {
  const at = 'mount Posted(sent: "2026-03-08T01:30:00Z", due: "2026-03-07") at "2026-03-08T02:00:00Z"'
  // Half past one in the morning UTC is the evening before in Los Angeles.
  await pass(
    at +
      ' in "America/Los_Angeles"\n' +
      none +
      'expect Time("30 minutes ago")\nexpect Time("today")\n' +
      'expect Time("Mar 7, 2026, 5:30 PM")\nexpect Time("Sat 17:30")'
  )
  await pass(
    at +
      ' in "Asia/Tokyo"\n' +
      none +
      'expect Time("30 minutes ago")\nexpect Time("yesterday")\n' +
      'expect Time("Mar 8, 2026, 10:30 AM")\nexpect Time("Sun 10:30")'
  )
  // An offset is a zone too, and the two settings may come in either order.
  await pass(
    'mount Posted(sent: "2026-03-08T01:30:00Z", due: "2026-03-08") in "+05:30" at "2026-03-08T02:00:00+00:00"\n' +
      none +
      'expect Time("today")\nexpect Time("Sun 07:00")'
  )
  // With no zone the reader is in UTC, whatever the moment.
  await pass(at + '\n' + none + 'expect Time("yesterday")\nexpect Time("Sun 01:30")')
})

test('only advance moves the moment, and the words follow it', async () => {
  const result = await pass(
    'mount Posted(sent: "2026-03-08T01:57:00Z", due: "2026-03-08") at "2026-03-08T02:00:00Z"\n' +
      none +
      'expect Time("3 minutes ago")\n' +
      'press "Mark"\nexpect Time("now")\n' +
      'advance 2min\n' +
      'expect Time("5 minutes ago")\nexpect Time("2 minutes ago")\nexpect absent Time("3 minutes ago")\n' +
      'advance 22h\n' +
      'expect Time("22 hours ago")\nexpect Time("yesterday")',
    { trace: true }
  )
  // A trace counts from the start of the case, wherever that start is.
  assert.deepEqual(
    result.steps.map((step) => step.elapsed),
    [0, 0, 0, 0, 0, 0, 120000, 120000, 120000, 120000, 79320000, 79320000, 79320000]
  )
  assert.equal(result.elapsed, 79320000)
})

test('the program’s own clock is the test’s moment', async () => {
  const result = await pass(
    'mount Posted(sent: "2026-03-08T01:57:00Z", due: "2026-03-08") at "2026-03-08T02:00:00Z"\n' +
      none +
      'press "Mark"\nexpect state.marked == "2026-03-08T02:00:00.000Z"\nexpect Time("now")',
    { trace: true }
  )
  assert.ok(result.steps.length)
})

test('a run never asks the machine for the time or the zone', async () => {
  const steps =
    'mount Posted(sent: "2026-03-08T01:30:00Z", due: "2026-03-07") at "2026-03-08T02:00:00Z" in "America/Los_Angeles"\n' +
    'let posts = take feed.posts()\n' +
    'resolve posts with [Post(title: "One", sent: "2026-03-08T01:58:00Z", due: "2026-03-07", opens: "09:00:00", starts: "2026-03-08T14:30:00", length: 90min)]\n' +
    'press "Mark"\nadvance 5min\n' +
    'expect Time("5 minutes ago")\nexpect Time("today")\nexpect Time("il y a 7 minutes")\n' +
    'expect Time("9:00 AM")\nexpect Time("Mar 8, 2026, 2:30:00 PM")\nexpect Text("90 min")'
  const now = Date.now,
    zone = process.env.TZ
  const under = async (tz, ms) => {
    process.env.TZ = tz
    Date.now = () => ms
    try {
      return await run(steps, { trace: true })
    } finally {
      Date.now = now
      if (zone === undefined) delete process.env.TZ
      else process.env.TZ = zone
    }
  }
  const east = await under('Pacific/Kiritimati', 4e12)
  const west = await under('America/Anchorage', 1e9)
  assert.equal(east.failed, 0, east.results[0]?.error?.message)
  assert.deepEqual(west, east)
})

test('a recorded view keeps the words the run saw', async () => {
  const result = await pass(
    'mount Posted(sent: "2026-03-08T01:30:00Z", due: "2026-03-07") at "2026-03-08T02:00:00Z" in "America/Los_Angeles"\n' +
      none +
      'expect Time("30 minutes ago")',
    { trace: true }
  )
  // A step that acts records the view. An expect only lists what it could see.
  const step = result.steps.findLast((item) => item.view)
  const times = []
  const visit = (nodes) => {
    for (const node of nodes ?? []) {
      if (node.kind === 'Time') times.push(node.args.text)
      visit(node.children)
    }
  }
  visit(step.view)
  const seen = result.steps.at(-1)
  // The view keeps the real text, narrow space and all. A label reads it plainly.
  assert.deepEqual(times, [
    '30 minutes ago',
    'today',
    'Mar 7, 2026, 5:30\u202fPM',
    'Sat 17:30',
    'Mar 8, 2026, 10:30:00\u202fAM'
  ])
  assert.deepEqual(
    seen.widgets.filter((w) => w.kind === 'Time').map((w) => w.label),
    ['30 minutes ago', 'today', 'Mar 7, 2026, 5:30 PM', 'Sat 17:30', 'Mar 8, 2026, 10:30:00 AM']
  )
})

test('a Time matches with an ordinary space or the language’s own', async () => {
  const mount = 'mount Posted(sent: "2026-03-08T01:30:00Z", due: "2026-03-07")\n' + none
  await pass(mount + 'expect Time("Mar 8, 2026, 1:30 AM")')
  await pass(mount + 'expect Time("Mar 8, 2026, 1:30\u202fAM")')
  await pass(mount + 'expect Time("Mar 8, 2026, 10:30:00 AM")')
  const result = await run(mount + 'expect Time("Mar 8, 2026, 1:31 AM")')
  assert.equal(result.failed, 1)
  assert.match(result.results[0].error.message, /found .*Time\("Mar 8, 2026, 1:30 AM"\)/)
})

test('a bad moment, zone or repeat is refused before the run', () => {
  const mount = 'mount Posted(sent: "2026-03-08T01:30:00Z", due: "2026-03-07") '
  const after = '\n' + none + 'expect Time()'
  let error = refuse(mount + 'at "noon"' + after)
  assert.equal(error.code, 'E1312')
  assert.match(error.message, /Expected a moment such as "2026-03-08T12:00:00Z" after at/)
  assert.equal(
    suite(mount + 'at "noon"')
      .slice(error.at)
      .startsWith('"noon"'),
    true
  )
  error = refuse(mount + 'in "Mars/Base"' + after)
  assert.equal(error.code, 'E1312')
  assert.match(error.message, /Unknown time zone Mars\/Base/)
  assert.match(error.hint, /"\+05:30"/)
  error = refuse(mount + 'in "UTC" in "UTC"' + after)
  assert.equal(error.code, 'E1312')
  assert.match(error.message, /Give a test one zone/)
  error = refuse(mount + 'at "2026-03-08T02:00:00Z" in "UTC" at "2026-03-08T02:00:00Z"' + after)
  assert.match(error.message, /Give a test one moment/)
  // The settings follow the mount and nothing else.
  assert.equal(refuse(mount + after + '\nadvance 1s at "2026-03-08T02:00:00Z"').code, 'E1300')
})

test('dates and times in test data are written as text, and checked', async () => {
  const mount =
    'mount Posted(sent: "2026-03-08T01:30:00Z", due: "2026-03-07")\nlet posts = take feed.posts()\n'
  const post = (change = (text) => text) =>
    'resolve posts with [' +
    change(
      'Post(title: "One", sent: "2026-03-08T03:30:00+02:00", due: "2026-03-07", opens: "09:00:00", starts: "2026-03-08T14:30:00", length: -90min)'
    ) +
    ']\nexpect Text("-90 min")'
  // An offset is the same moment, and is held as the one spelling.
  const result = await pass(mount + post() + '\nexpect Time("9:00 AM")', { trace: true })
  assert.ok(result.steps.length)
  for (const [from, to, message, hint] of [
    ['due: "2026-03-07"', 'due: "2026-02-30"', /Invalid Date data/, /"2026-03-08"/],
    ['sent: "2026-03-08T03:30:00+02:00"', 'sent: "yesterday"', /Invalid Instant data/, /T12:00:00Z/],
    [
      'starts: "2026-03-08T14:30:00"',
      'starts: "2026-03-08T14:30:00Z"',
      /Invalid DateTime data/,
      /T14:30:00"/
    ],
    ['opens: "09:00:00"', 'opens: "25:00:00"', /Invalid TimeOfDay data/, /"14:30:00"/],
    ['opens: "09:00:00"', 'opens: 9', /Expected TimeOfDay, found Int/, /^$/],
    ['length: -90min', 'length: 90', /Expected Duration, found Int/, /^$/],
    ['length: -90min', 'length: "90min"', /Expected Duration, found String/, /^$/]
  ]) {
    const error = refuse(mount + post((text) => text.replace(from, to)))
    assert.equal(error.code, 'E1310', to)
    assert.match(error.message, message)
    assert.match(error.hint, hint)
  }
  assert.match(
    refuse('mount Posted(sent: "2026-03-08", due: "2026-03-07")\n' + none + 'expect Time()').message,
    /Invalid Instant data/
  )
})

test('the formatter keeps a moment, a zone and a negative duration', () => {
  const source =
    'import "./Posted.frame"\ntest "demo" {\n' +
    '  mount Posted(sent: "2026-03-08T01:30:00Z", due: "2026-03-07")   stub react  in "UTC"   at "2026-03-08T02:00:00Z"\n' +
    '  let posts = take feed.posts()\n' +
    '  resolve posts with [Post(title: "One", sent: "2026-03-08T01:30:00Z", due: "2026-03-07", opens: "09:00:00", starts: "2026-03-08T14:30:00", length: -90min)]\n' +
    '      expect Time("now")\n}\n'
  const formatted = formatFrame(source, { test: true })
  assert.match(
    formatted,
    /\n {4}mount Posted\(sent: "2026-03-08T01:30:00Z", due: "2026-03-07"\) stub react in "UTC" at "2026-03-08T02:00:00Z"\n/
  )
  assert.match(formatted, /\n {8}length: -90min\n/)
  assert.equal(formatFrame(formatted, { test: true }), formatted)
  checkTests(formatted, posted)
})

test('the editor offers written dates for a component that takes them', () => {
  const text = 'import "./Posted.frame"\ntest "demo" {\n    mount Pos'
  const offered = completeTests(text, text.length, { ir: posted, explicit: true }).items.find(
    (item) => item.name === 'Posted'
  )
  assert.equal(offered.text, 'Posted(sent: "2026-01-01T00:00:00Z", due: "2026-01-01")')
  checkTests(
    text.replace('mount Pos', 'mount ' + offered.text + '\n' + none + 'expect Time()\n}'),
    posted
  )
  const inside =
    'import "./Posted.frame"\ntest "demo" {\n    mount Posted(sent: "2026-03-08T01:30:00Z", due: "2026-03-07")\n    expect Time('
  assert.equal(
    completeTests(inside, inside.length, { ir: posted, explicit: true }).signature,
    'Time(text: String)'
  )
})
