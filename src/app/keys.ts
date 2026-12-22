import type { EditorActions } from '@/store/types'
import { openSettings, type OpenChart } from './state'

/** How the shortcuts are written here. */
export const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)
export const SHORTCUT = isMac ? '⌘' : 'Ctrl+'

const typing = (target: EventTarget | null) => target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))

/** What a key does anywhere in the editing scene, or null. `inText`: it is typed into a box, whose own undo it is. */
export function editorKey(event: KeyboardEvent, inText = typing(event.target)): ((actions: EditorActions) => void) | null {
  const command = event.metaKey || event.ctrlKey
  const { shiftKey: shift, altKey: alt } = event
  if (!command && !alt && event.key === 'F5') return shift ? null : (actions) => actions.togglePlay()
  if (!command && !alt && event.key === 'F6') return (actions) => actions.playScene(shift ? 'start' : 'here')
  // By the key's place: with Alt a Mac types another letter.
  if (!command && alt && shift && event.code === 'KeyF') return (actions) => actions.format()
  if (!command || alt) return null
  switch (event.key.toLowerCase()) {
    case 's':
      return shift ? null : (actions) => void actions.save()
    case ',':
      return () => openSettings()
    case 'f':
      return shift ? null : (actions) => actions.find()
    case 'z':
      return inText ? null : (actions) => (shift ? actions.redo() : actions.undo())
    case 'y':
      return inText || shift ? null : (actions) => actions.redo()
    default:
      return null
  }
}

/** Listens while the chart is open; `busy` when something over the editor has the keys. */
export function listenForKeys({ store }: OpenChart, busy: () => boolean): () => void {
  const hear = (event: KeyboardEvent) => {
    if (event.defaultPrevented || busy()) return
    const act = editorKey(event)
    if (!act) return
    event.preventDefault()
    act(store.do)
  }
  // The code editor undoes and finds by itself and marks those as dealt with; the rest gets here.
  addEventListener('keydown', hear)
  return () => removeEventListener('keydown', hear)
}
