'use client'

import * as React from 'react'
import { configure, type Props } from './frame/Frame.client.mjs'
import { search } from './catalog'

export default function Library(props: Props) {
  const [reads, setReads] = React.useState(0)
  const [hydrated, setHydrated] = React.useState(false)
  const [Finder] = React.useState(() =>
    configure({
      sources: {
        'api.search': async (args) => {
          setReads((n) => n + 1)
          return search(args)
        }
      },
      onResource(event) {
        if (event.phase === 'hydrated') setHydrated(true)
      }
    })
  )
  const result = props.resources[0]?.value
  const titles = result?.tag === 'Ready' ? result.values[0].map((p) => p.title) : []
  return (
    <div className="library">
      <section aria-label="Preset browser">
        <Finder {...props} />
      </section>
      <aside aria-label="Render details">
        <div className="delivery">
          <h2>Page delivery</h2>
          <dl>
            <div>
              <dt>Server results</dt>
              <dd>{titles.length}</dd>
            </div>
            <div>
              <dt>Hydration</dt>
              <dd className={hydrated ? 'ready' : ''} role="status">
                {hydrated ? 'Complete' : 'Waiting'}
              </dd>
            </div>
            <div>
              <dt>Browser reads</dt>
              <dd aria-live="polite">{reads}</dd>
            </div>
          </dl>
          <p>
            {!hydrated
              ? 'The page already contains the initial results.'
              : reads === 0
                ? 'The browser reused the server data. Try searching for “ember” to start a new read.'
                : 'New searches run in the browser. Return to “ocean” within 30 seconds to reuse the cached results.'}
          </p>
        </div>
        <div className="wire">
          <h2>Initial HTML</h2>
          <ul>
            {titles.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
          <details>
            <summary>View transferred data</summary>
            <pre tabIndex={0}>{JSON.stringify(props, null, 2)}</pre>
          </details>
        </div>
      </aside>
    </div>
  )
}
