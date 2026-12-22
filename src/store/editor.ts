import { createContext, useContext } from 'react'
import { useStore } from 'zustand'
import type { EditorState, EditorStore } from './types'

/** Where the open chart is kept: a project's folder, or the website that embeds the editor. */
export interface ChartHost {
  name: string
  /** For the status bar. */
  path: string
  hosted: boolean
  readOnly: boolean
  /** The chart file's bytes as they are; null for a new one (the template is used). */
  readChart(): Promise<Uint8Array | null>
  /** UTF-8 without BOM. Rejects with an Error whose message is shown; `line` moves the caret there. */
  saveChart(text: string): Promise<{ line?: number; message?: string } | void>
  readFile(name: string): Promise<Uint8Array | null>
  writeFile(name: string, data: Uint8Array): Promise<void>
  lastBlock: number
  blockChanged(block: number): void
  dirtyChanged(dirty: boolean): void
}

export function createEditor(_host: ChartHost): Promise<EditorStore> {
  throw new Error('not written yet')
}

const Context = createContext<EditorStore | null>(null)
export const EditorProvider = Context.Provider

/** The open chart's store. */
export function useEditorStore(): EditorStore {
  const store = useContext(Context)
  if (!store) throw new Error('outside the editing scene')
  return store
}

/** What a component draws from it. Not for `playhead`, which changes every frame. */
export function useEditor<T>(select: (state: EditorState) => T): T {
  return useStore(useEditorStore(), select)
}
