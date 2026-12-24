// The regular provider validates and commits the exact payload outside
// both timed windows. Only the harness controls when the reply is released.
import type { ComponentType } from 'react'
import type {
  ConfiguredProps,
  ActionInputs,
  ActionReply,
  FrameBoard,
  FrameRefusal
} from '../generated/Relay.mjs'
import { mount, options } from '../main'

type Reply = ActionReply<FrameBoard, FrameRefusal>
declare global {
  interface Window {
    relayWrite?: {
      input: ActionInputs['board.commit']
      action: string
      persist(): Promise<Reply>
      deliver(): void
    }
  }
}

export function start(configure: (config: typeof options) => ComponentType<ConfiguredProps>) {
  mount(
    configure({
      ...options,
      actions: {
        'board.commit'(input, context) {
          if (window.relayWrite) throw Error('Two simultaneous writes')
          return new Promise<Reply>((resolve) => {
            let reply: Reply | undefined
            window.relayWrite = {
              input,
              action: context.action,
              async persist() {
                if (reply) throw Error('Already persisted this write')
                return (reply = await options.actions['board.commit'](input, context))
              },
              deliver() {
                if (!reply) throw Error('No prepared reply')
                delete window.relayWrite
                resolve(reply)
              }
            }
          })
        }
      }
    })
  )
}
