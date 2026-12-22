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
  /** Text kept from before a crash: the editor starts with it, unsaved, instead of the file's. */
  unsaved?: string | null
  /**
   * UTF-8 without BOM. Nothing: saved. An object: not saved; its message (none: the person called
   * it off) is shown and the caret goes to its line. Rejects with an Error when the file could not
   * be written.
   */
  saveChart(text: string): Promise<{ line?: number; message?: string } | void>
  readFile(name: string): Promise<Uint8Array | null>
  writeFile(name: string, data: Uint8Array): Promise<void>
  lastBlock: number
  blockChanged(block: number): void
  dirtyChanged(dirty: boolean): void
}

export { clock, createEditor } from './create'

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
