// Check the generated TypeScript boundary in both directions.
import type { Actions, Components, FrameStudy, InkSetProps, Sources } from './app/frame/Frame.client.mjs'
import { bindActions } from './app/frame/Frame.server.mjs'

export const lookup: Sources['prints.find'] = ({ query }, { fail }) => {
  if (query === 'missing') return fail({ tag: 'NoResults', values: [] })
  return []
}
export const save: Actions['prints.save'] = ({ item }) => {
  if (!item.title.trim())
    return { ok: false, failure: { tag: 'InvalidTitle', values: ['Enter a title.'] } }
  return { ok: true, value: item }
}
export const applyPalette = (props: InkSetProps) => props.choose('Pacific')
export const confirm = bindActions<{ writable: boolean }>({
  authorize: (_, ctx) => ctx.writable,
  actions: {
    'prints.save': ({ item }, { fail }) => {
      if (item.title.length < 2) return fail({ tag: 'InvalidTitle', values: ['Too short.'] })
      return item
    }
  }
})
export function invalid(item: FrameStudy, picker: InkSetProps, registry: Components) {
  // @ts-expect-error A typed callback takes a palette name
  picker.choose(3)
  // @ts-expect-error Host writes must return a full study
  const wrong: Actions['prints.save'] = () => ({ ok: true, value: item.title })
  // @ts-expect-error Missing title message
  const failure: Actions['prints.save'] = () => ({
    ok: false,
    failure: { tag: 'InvalidTitle', values: [] }
  })
  // @ts-expect-error All host graphics must be registered under the right names
  registry.Nonexistent
  return { wrong, failure }
}
