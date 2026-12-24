export interface FrameUpdate {
  readonly renderer: 'local' | 'general'
  readonly component: string
  readonly revision: number
  readonly recomputed: readonly string[]
  readonly published: readonly number[]
  readonly expressions: ReadonlyArray<{
    readonly at: number
    readonly kind: string
    readonly count: number
  }>
  readonly collections: ReadonlyArray<{
    readonly field: string
    readonly operation: 'filter' | 'sortBy' | 'count'
    readonly at: number
    readonly mode: 'full' | 'fallback' | 'incremental' | 'delta'
    readonly input: number
    readonly output: number
    readonly evaluated: number
    readonly reused: number
    readonly sorted?: number
  }>
}

export interface FrameObservation {
  readonly updates: ReadonlyArray<FrameUpdate>
  readonly nodes: ReadonlyArray<{
    readonly id: number
    readonly tag: string
    readonly at: number
    readonly changes: ReadonlyArray<'attribute' | 'text' | 'insert' | 'remove'>
  }>
  readonly dropped: number
}

export declare function observeFrame(root: Element, receive: (result: FrameObservation) => void): {
  onProfile(update: FrameUpdate): void
  flush(): void
  disconnect(): void
}
