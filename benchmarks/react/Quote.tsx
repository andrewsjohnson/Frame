import { useState } from 'react'

export default function Quote() {
  const [seats, setSeats] = useState(1)
  const [rate, setRate] = useState(25)
  const [tax, setTax] = useState(8)
  const [annual, setAnnual] = useState(false)
  const subtotal = seats * rate
  const fees = Math.floor(subtotal * tax / 100)
  const total = subtotal + fees
  return (
    <div>
      <h2>Monthly total: {total}</h2>
      <div>
        <button onClick={() => setSeats(n => n + 1)}>Add seat</button>
        <span>{seats} seats</span>
        <button onClick={() => setSeats(n => Math.max(1, n - 1))} disabled={seats <= 1}>
          Remove seat
        </button>
      </div>
      <span>Subtotal: {subtotal}</span>
      <span>Tax: {fees}</span>
      <label>
        Price per seat
        <input type="range" min={1} max={100} value={rate}
          onChange={e => setRate(e.currentTarget.valueAsNumber)} />
        <output>{rate}</output>
      </label>
      <label>
        Tax %
        <input type="range" min={0} max={25} value={tax}
          onChange={e => setTax(e.currentTarget.valueAsNumber)} />
        <output>{tax}</output>
      </label>
      <label>
        Annual invoice
        <input type="checkbox" checked={annual} onChange={e => setAnnual(e.target.checked)} />
      </label>
      <span>Use annual billing: {String(annual)}</span>
    </div>
  )
}
