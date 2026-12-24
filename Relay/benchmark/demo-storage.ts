// Only injected by the optional --demo build. The real provider still
// validates edits, checks revisions and parses the stored JSON.
import { key } from '../data'
declare const __DEMO_BOARD__: string

const entries = new Map([[key, __DEMO_BOARD__]])
export const localStorage: Pick<Storage, 'getItem' | 'setItem'> = {
  getItem(name) {
    return entries.get(name) ?? null
  },
  setItem(name, value) {
    entries.set(name, value)
  }
}
