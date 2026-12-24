import { useState } from 'react'

function Breakdown({ seats, subtotal, tax }: { seats: number, subtotal: number, tax: number }) {
  return (
    <div>
      <span>{seats} seats</span>
      <span>Subtotal: {subtotal}</span>
      <span>Tax: {tax}</span>
    </div>
  )
}

export default function Checkout() {
  const [team, setTeam] = useState('')
  const [seats, setSeats] = useState(2)
  const [requested, setRequested] = useState('')
  const account = team.trim()
  const subtotal = seats * 25
  const tax = Math.floor(subtotal * 8 / 100)
  const total = subtotal + tax
  const valid = account !== '' && seats >= 3

  return (
    <div>
      <h2>Monthly total: {total}</h2>
      <input type="text" aria-label="Team" value={team} onChange={e => setTeam(e.currentTarget.value)} />
      <label>
        <span>Seats</span>
        <input type="range" aria-label="Seats" min={1} max={50} value={seats}
          onChange={e => setSeats(e.currentTarget.valueAsNumber)} />
        <output>{seats}</output>
      </label>
      {valid
        ? <span>Quote for {account}</span>
        : <span role="alert">Enter a team name and choose at least three seats.</span>}
      <Breakdown seats={seats} subtotal={subtotal} tax={tax} />
      <button disabled={!valid} onClick={() => setRequested(`Requested ${total} for ${account}`)}>
        Request quote
      </button>
      <span>{requested}</span>
    </div>
  )
}
