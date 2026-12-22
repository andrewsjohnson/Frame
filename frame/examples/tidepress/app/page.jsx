import { configure } from './frame/Frame.server.mjs'
import Island from './Studio'
import { find } from '../collection.mjs'
import { readPrints } from './storage.mjs'

export const dynamic = 'force-dynamic'
export default async function Home() {
  const edition = await readPrints()
  const Page = configure({
    Island,
    sources: {
      'archive.first': () => edition[0],
      'prints.find': ({ query }) => find(edition, query)
    }
  })
  return <Page />
}
