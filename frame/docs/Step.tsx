import { useState } from 'react'

export function StepControl() {
  const [step, setStep] = useState(1)
  return (
    <label>
      Step
      <input
        type="range" min={1} max={10}
        aria-label="Step" value={step}
        onChange={e => setStep(e.currentTarget.valueAsNumber)}
      />
      <output>{step}</output>
    </label>
  )
}
