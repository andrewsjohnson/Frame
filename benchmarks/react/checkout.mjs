// Serialized by Playwright. Set native values and fire input events so both
// React components follow the controlled-input path, without a test adapter.
export async function checkoutBatch({ label, edits, start }) {
  const root = document.getElementById(label)
  const heading = root.querySelector('h2')
  const team = root.querySelector('input[type=text]')
  const seats = root.querySelector('input[type=range]')
  const button = root.querySelector('button')
  const confirmation = button.nextElementSibling
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
  const times = { Team: 0, Seats: 0 }
  let name = '', n = 2, requested = confirmation.textContent
  const verify = () => {
    const subtotal = n * 25
    const tax = Math.floor(subtotal * 8 / 100)
    const valid = name.trim() !== '' && n >= 3
    const message = seats.parentElement.nextElementSibling
    const parts = message.nextElementSibling.querySelectorAll('span')
    if (!team.isConnected || !seats.isConnected || !heading.isConnected ||
        team.value !== name || seats.valueAsNumber !== n ||
        heading.textContent !== 'Monthly total: ' + (subtotal + tax) ||
        root.querySelector('output').textContent !== String(n) ||
        parts[0].textContent !== n + ' seats' ||
        parts[1].textContent !== 'Subtotal: ' + subtotal ||
        parts[2].textContent !== 'Tax: ' + tax ||
        message.textContent !== (valid ? 'Quote for ' + name.trim()
          : 'Enter a team name and choose at least three seats.') ||
        (message.getAttribute('role') === 'alert') === valid ||
        button.disabled === valid || confirmation.textContent !== requested)
      throw Error('Incorrect checkout ' + label + ' at ' + name + ', ' + n)
  }
  const change = async (input, value) => {
    input.focus({ preventScroll: true })
    const before = performance.now()
    set.call(input, String(value))
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await Promise.resolve()
    times[input === team ? 'Team' : 'Seats'] += performance.now() - before
    if (document.activeElement !== input) throw Error('Input lost focus ' + label)
    verify()
  }
  verify()
  for (let i = 0; i < edits; i++) {
    await change(team, name = ' Studio ' + (start + i) + ' ')
    await change(seats, n = 7)
    await change(team, name = '')
    await change(team, name = 'Team ' + (start + i))
    await change(seats, n = 2)
    await change(seats, n = 12)
    button.click()
    await Promise.resolve()
    requested = 'Requested 324 for ' + name
    verify()
    await change(team, name = '')
    await change(seats, n = 2)
  }
  return { Team: times.Team * 1000 / (4 * edits), Seats: times.Seats * 1000 / (4 * edits) }
}
