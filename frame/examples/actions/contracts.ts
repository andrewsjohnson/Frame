import type { ActionInputs, ActionRequest, ActionHost, bindActions } from './app/frame/Frame.server.mjs'
import type { Actions, ActionReply, Sources, MutationEvent } from './app/frame/Frame.client.mjs'

// Compile these fixtures in isolation, including the generated declarations.
export function checkContracts(bind: typeof bindActions) {
  type Session = { canEdit: boolean }
  const host: ActionHost<Session> = {
    authorize: (request: ActionRequest, session) => request.args.id === 2 && session.canEdit,
    actions: {
      'catalog.rename': (args, { reject }) => args.title.trim() || reject('Needs a title')
    }
  }
  const send = bind(host)
  const session = { canEdit: true }
  const input: ActionInputs['catalog.rename'] = { id: 2, title: 'Harbor lights' }
  const result: Promise<ActionReply<string>> = send('catalog.rename', input, session)
  const client: Actions = {
    'catalog.rename': (args, { signal }) =>
      signal.aborted ? { ok: false, error: 'Stopped' } : send('catalog.rename', args, session)
  }
  const onMutation = (event: MutationEvent) => [event.id, event.phase, event.pending]
  // @ts-expect-error The read provider cannot be invoked as a write.
  send('api.title', input, session)
  // @ts-expect-error The title must be text.
  send('catalog.rename', { id: 2, title: 3 }, session)
  // @ts-expect-error Missing permission context.
  send('catalog.rename', input, {})
  // @ts-expect-error The transport returns a discriminated reply.
  const bare: Actions['catalog.rename'] = () => 'ok'
  // @ts-expect-error A server action is absent from the read map.
  const source: keyof Sources = 'catalog.rename'
  return { client, onMutation, result }
}
