import { useState } from 'react'

function Readout({ value }: { value: number }) {
  return <h1>Count is {value}</h1>
}

export default function Counter({ initial = 0 }: { initial?: number }) {
  const [count, setCount] = useState(initial)
  const [step, setStep] = useState(1)

  return (
    <div>
      <Readout value={count} />
      <label>
        Step
        <input type="range" min={1} max={10} value={step}
          onChange={e => setStep(e.currentTarget.valueAsNumber)} />
        <output>{step}</output>
      </label>
      <button onClick={() => setCount(c => c + step)}>Add {step}</button>
    </div>
  )
}
