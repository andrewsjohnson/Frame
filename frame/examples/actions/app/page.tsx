import { configure } from './frame/Frame.server.mjs'
import Editor from './Editor'
import { readTitle } from './actions'

export default async function Home() {
  const initial = await readTitle()
  const Page = configure({ Island: Editor, sources: { 'api.title': () => initial } })
  return (
    <main>
      <header>
        <strong>Frame</strong>
        <span>Server actions</span>
        <small>0.12</small>
      </header>
      <section>
        <div className="eyebrow">Ocean collection &nbsp; / &nbsp; Preset 02</div>
        <Page initial={initial} />
      </section>
      <p>Enter a title with 2 to 40 characters. Try a one-letter name to see the title roll back.</p>
      <p>This example saves only in your browser session.</p>
    </main>
  )
}
