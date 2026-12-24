import type { Plugin } from 'vite'

export interface FrameOptions {
  /** Write declarations next to locally imported Frame components. Defaults to true. */
  types?: boolean
  /** Show the in-page state and history inspector in development. Defaults to true. */
  devtools?: boolean
}

export default function frame(options?: FrameOptions): Plugin
