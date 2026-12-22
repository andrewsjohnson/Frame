import { people, projects, priorities, statuses } from './data'
const paths = {
  inbox: 'M3 12l3-7h12l3 7v7H3z M3 12h5l2 3h4l2-3h5',
  user: 'M16 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM4 20v-2c0-3 3-5 8-5s8 2 8 5v2',
  unassigned: 'M12 3a9 9 0 1 1 0 18 9 9 0 1 1 0-18M8 12h8',
  new: 'M12 5v14M5 12h14',
  close: 'M6 6l12 12M18 6L6 18',
  down: 'M6 9l6 6 6-6',
  help: 'M2 5h20v14H2z M6 9h.2m3.8 0h.2m3.8 0h.2m3.8 0h.2M6 12h.2m3.8 0h.2m3.8 0h.2m3.8 0h.2M8 15h8',
  stack: 'M3 7l9-4 9 4-9 4-9-4Zm0 5 9 4 9-4M3 17l9 4 9-4',
  search: 'M17 10.5a6.5 6.5 0 1 1-13 0 6.5 6.5 0 0 1 13 0ZM15 15l5 5',
  sort: 'M8 20V4L4 8m12-4v16l4-4',
  mark: 'M5 12l5 5 9-10',
  menu: 'M4 6h16M4 12h16M4 18h16',
  link: 'M10 7l2-2a5 5 0 0 1 7 7l-2 2M7 10l-2 2a5 5 0 0 0 7 7l2-2M8 16l8-8',
  check: 'M21 12a9 9 0 1 1-9-9m-4 8 4 4 9-10',
  menuFilter: 'M3 7h5m4 0h9M3 17h9m4 0h5M8 5h4v4H8zM12 15h4v4h-4z'
}
export function Icon({ name, size = 18 }: { name: keyof typeof paths; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={paths[name]} />
    </svg>
  )
}
export function Brand() {
  return (
    <div className="brand">
      <svg width="29" height="29" viewBox="0 0 32 32" aria-hidden="true">
        <rect width="32" height="32" rx="9" fill="#394BDD" />
        <path d="M5 20 15 6h6L11 20Z" fill="#a6bdff" />
        <path d="m11 25 12-17h5L16 25Z" fill="#fff" />
        <path d="m19 25 6-8v8Z" fill="#fff" />
      </svg>
      Relay
    </div>
  )
}
export function Project({ id }: { id: number }) {
  return (
    <span className="project">
      <i className={'p' + id} aria-hidden="true" />
      {projects[id]}
    </span>
  )
}
export function Avatar({ id }: { id: number }) {
  return (
    <span className={'avatar a' + id} title={people[id]} aria-label={people[id]} role="img">
      {id ? (
        people[id]
          .split(' ')
          .map((p) => p[0])
          .join('')
      ) : (
        <Icon name="user" size={14} />
      )}
    </span>
  )
}
export function Status({ id }: { id: number }) {
  return (
    <span className={'status s' + id}>
      <i aria-hidden="true">{id === 4 && <Icon name="mark" size={13} />}</i>
      {statuses[id]}
    </span>
  )
}
export function Priority({ id }: { id: number }) {
  return (
    <span className={'priority n' + id}>
      <svg viewBox="0 0 15 16" width="15" height="16" aria-hidden="true">
        {[1, 2, 3].map((x) => (
          <rect
            key={x}
            x={5 * x - 4}
            y={14 - x * 4}
            width="3.5"
            height={x * 4}
            fill={x <= 4 - id ? 'currentColor' : '#d4d9e3'}
            rx="1"
          />
        ))}
      </svg>
      {priorities[id]}
    </span>
  )
}
