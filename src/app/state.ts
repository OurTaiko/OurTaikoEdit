// What the app shows: the project list or an open chart, and over it the transcoder and dialogs
// that belong to the app and not to a chart (those are the editor store's `dialog`).

import type { ReactNode } from 'react'
import { create } from 'zustand'
import type { TranscodeRequest } from '@/media'
import type { EditorStore } from '@/store/types'

export type OpenChart = {
  store: EditorStore
  /** A file beside the chart. */
  writeFile: (name: string, data: Uint8Array) => Promise<void>
  /**
   * Asks about unsaved work, then closes the chart; false when the person stays. The website's
   * chart: leaving goes back to its page.
   */
  leave: () => Promise<boolean>
  /** Told when the chart is closed for good. */
  close: () => void
}

export type Scene = { kind: 'projects' } | { kind: 'opening'; name: string } | { kind: 'editor'; chart: OpenChart }

type Dialog = { id: number; draw: () => ReactNode }

type AppState = {
  scene: Scene
  transcode: TranscodeRequest | null
  settings: boolean
  dialogs: readonly Dialog[]
}

export const useApp = create<AppState>()(() => ({ scene: { kind: 'projects' }, transcode: null, settings: false, dialogs: [] }))

export function showScene(scene: Scene): void {
  useApp.setState({ scene })
}

export const openTranscoder = (transcode: TranscodeRequest) => useApp.setState({ transcode })
export const openSettings = () => useApp.setState({ settings: true })

let next = 0

/** Shows a dialog until `draw` gives it an answer. */
export function ask<V>(draw: (answer: (value: V) => void) => ReactNode): Promise<V> {
  return new Promise((resolve) => {
    const id = ++next
    const answer = (value: V) => {
      useApp.setState((state) => ({ dialogs: state.dialogs.filter((dialog) => dialog.id !== id) }))
      resolve(value)
    }
    useApp.setState((state) => ({ dialogs: [...state.dialogs, { id, draw: () => draw(answer) }] }))
  })
}
