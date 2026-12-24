// The timed workflow and optional offline search demo share this exact board.
export function sampleBoard(rows) {
  return {
    revision: 7,
    issues: Array.from({ length: rows }, (_, n) => ({
      id: 101 + ((n * 127) % rows),
      title: ['Check offline mode', 'Revise controls', 'Review translations'][n % 3] + ' ' + (n % 43),
      notes: 'Keyboard and pointer acceptance checks for issue ' + n,
      project: 1 + (n % 4),
      owner: n % 5,
      priority: 1 + (n % 3),
      status: 1 + (Math.floor(n / 5) % 4)
    }))
  }
}
