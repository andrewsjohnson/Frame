// Local provider for Arrivals.frame. Keep each choice fixed across the
// attempts of one action, including when the user changes the next choice.
export function arrivalLab(notify) {
  const lab = { choice: 'brief', last: 'Ready' }
  let active
  lab.read = async (_, { signal, attempt, fail }) => {
    if (attempt === 1) active = lab.choice
    const choice = active
    lab.last = 'Attempt ' + attempt
    notify()
    await new Promise((resolve) => {
      const timer = setTimeout(finish, 350)
      function finish() {
        clearTimeout(timer)
        signal.removeEventListener('abort', finish)
        resolve()
      }
      if (signal.aborted) finish()
      else signal.addEventListener('abort', finish, { once: true })
    })
    if (signal.aborted) return
    function failure(tag, ...values) {
      lab.last = tag + ' · ' + attempt
      notify()
      return fail({ tag, values })
    }
    if (choice === 'offline' || (choice === 'brief' && attempt === 1)) return failure('Offline')
    if (choice === 'late') return failure('Delayed', 12)
    if (choice === 'closed') return failure('Closed', 'Track repairs.')
    lab.last = 'Arrived · ' + attempt
    notify()
    return choice === 'brief' ? '10:47' : '10:42'
  }
  return lab
}
