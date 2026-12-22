// Unsaved text, kept beside the settings while it is unsaved, so that a crash or a closed tab does
// not take it: offered again when the chart is opened the next time, gone once it is saved or let go.

import { platform } from '@/platform'
import type { EditorStore } from '@/store/types'

export type Draft = {
  /** The project's folder, or the website's chart. */
  of: string
  text: string
  /** When it was written. */
  time: string
  /** The text it was made from, as a hash: the file may be another by now. */
  from: string
}

/** Not for secrets: two texts that differ have two of them. */
export function hash(text: string): string {
  let a = 0xdeadbeef
  let b = 0x41c6ce57
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    a = Math.imul(a ^ c, 2654435761)
    b = Math.imul(b ^ c, 1597334677)
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909)
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909)
  return (b >>> 0).toString(16).padStart(8, '0') + (a >>> 0).toString(16).padStart(8, '0')
}

const fileOf = (of: string) => `draft-${hash(of)}.json`

export async function readDraft(of: string): Promise<Draft | null> {
  const json = await platform().readData(fileOf(of))
  if (!json) return null
  try {
    const draft = JSON.parse(json) as Draft
    return draft.of === of && typeof draft.text === 'string' ? draft : null
  } catch (error) {
    console.warn('An unsaved text could not be read.', error)
    return null
  }
}

/** An empty file is none: the platform's data has no deleting. */
export const dropDraft = (of: string) => platform().writeData(fileOf(of), '')

const WAIT = 800

export type Keeping = {
  /** What is unsaved now is not wanted; what is typed after this is kept again. */
  letGo(): Promise<void>
  /** No more keeping. */
  stop(): void
}

/** Keeps the open chart's unsaved text. */
export function keepDraft(of: string, store: EditorStore, saved: string): Keeping {
  let timer: ReturnType<typeof setTimeout> | undefined
  let from = hash(saved)
  let kept = store.getState().dirty
  let writing: Promise<void> = Promise.resolve()
  // One after another, so that an older text never lands on a newer one.
  const write = (text: string | null) => {
    writing = writing
      .then(() => (text === null ? dropDraft(of) : platform().writeData(fileOf(of), JSON.stringify({ of, text, time: new Date().toISOString(), from } satisfies Draft))))
      .catch((error: unknown) => console.error('The unsaved text could not be kept.', error))
    return writing
  }
  const flush = () => {
    if (timer === undefined) return
    clearTimeout(timer)
    timer = undefined
    kept = true
    void write(store.getState().text)
  }
  const stop = store.subscribe((state, before) => {
    if (state.text === before.text && state.dirty === before.dirty) return
    clearTimeout(timer)
    timer = undefined
    if (state.dirty) timer = setTimeout(flush, WAIT)
    else {
      from = hash(state.text)
      if (kept) void write(null)
      kept = false
    }
  })
  const hidden = () => {
    if (document.visibilityState === 'hidden') flush()
  }
  document.addEventListener('visibilitychange', hidden)
  addEventListener('pagehide', flush)
  return {
    letGo() {
      clearTimeout(timer)
      timer = undefined
      if (kept) void write(null)
      kept = false
      return writing
    },
    stop() {
      clearTimeout(timer)
      timer = undefined
      stop()
      document.removeEventListener('visibilitychange', hidden)
      removeEventListener('pagehide', flush)
    },
  }
}
