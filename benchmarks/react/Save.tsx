import { useState } from 'react'

type Reply =
  | { ok: true, value: string }
  | { ok: false, failure: { tag: 'Conflict' | 'ReadOnly' } }
type Props = { submit: (args: { value: string }) => Promise<Reply> }

// Match the handbook's optimistic editor. Keep a newer draft on either outcome.
export default function Editor({ submit }: Props) {
  const [title, setTitle] = useState('High tide')
  const [draft, setDraft] = useState('Blue hour')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')

  async function save() {
    const value = draft.trim()
    setPending(true)
    setError('')
    setTitle(value)
    try {
      const reply = await submit({ value })
      setTitle(reply.ok ? reply.value : title)
      if (!reply.ok) {
        setError(reply.failure.tag === 'Conflict'
          ? 'The title changed elsewhere. Your draft is still here.'
          : 'The document is read only.')
      }
    } catch {
      setTitle(title)
      setError('Save failed')
    } finally {
      setPending(false)
    }
  }

  return (
    <div>
      <h2>{title}</h2>
      <input aria-label="Draft" value={draft} onChange={e => setDraft(e.currentTarget.value)} />
      <button onClick={save} disabled={pending || !draft.trim() || draft.trim() === title}>
        Save
      </button>
      {pending && <span>Waiting for a reply…</span>}
      {error && <span role="alert">{error}</span>}
    </div>
  )
}
