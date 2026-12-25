import type { Plugin } from 'vite'

export interface FrameOptions {
  /** Write declarations next to locally imported Frame components. Defaults to true. */
  types?: boolean
  /** Show the in-page state and history inspector in development. Defaults to true. */
  devtools?: boolean
  /**
   * Hide every value in the inspector and its history, and keep names, types
   * and steps. For a shared screen or an app that holds personal records.
   * Defaults to false, and the inspector has its own switch.
   */
  hideValues?: boolean
}

export default function frame(options?: FrameOptions): Plugin
