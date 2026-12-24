import { memo, useState, type Dispatch, type SetStateAction } from 'react'

type Issue = { id: number, title: string, closed: boolean }

export default function Issues({ initial }: { initial: Issue[] }) {
  const [issues, setIssues] = useState(initial)
  const remaining = issues.filter(issue => !issue.closed).length

  return (
    <div>
      <h2>{remaining} open</h2>
      {issues.map(issue => (
        <div key={issue.id}>
          <span>{`#${issue.id} ${issue.title}`}</span>
          <label>
            Closed
            <input
              type="checkbox"
              checked={issue.closed}
              onChange={e => {
                const closed = e.currentTarget.checked
                setIssues(rows => rows.map(r => r.id === issue.id ? { ...r, closed } : r))
              }}
            />
          </label>
        </div>
      ))}
    </div>
  )
}

// A second React baseline keeps the untouched rows' props stable.

const IssueRow = memo(function IssueRow({ issue, setIssues }: {
  issue: Issue
  setIssues: Dispatch<SetStateAction<Issue[]>>
}) {
  return (
    <div>
      <span>{`#${issue.id} ${issue.title}`}</span>
      <label>
        Closed
        <input
          type="checkbox"
          checked={issue.closed}
          onChange={e => {
            const closed = e.currentTarget.checked
            setIssues(rows => rows.map(r => r.id === issue.id ? { ...r, closed } : r))
          }}
        />
      </label>
    </div>
  )
})

export function MemoIssues({ initial }: { initial: Issue[] }) {
  const [issues, setIssues] = useState(initial)
  const remaining = issues.filter(issue => !issue.closed).length

  return (
    <div>
      <h2>{remaining} open</h2>
      {issues.map(issue => <IssueRow key={issue.id} issue={issue} setIssues={setIssues} />)}
    </div>
  )
}
