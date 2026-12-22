import type { PickedFile } from '@/platform'

export type TranscodeRequest = {
  files: readonly PickedFile[]
  /** An id of formats.ts; the settings' last one when absent. */
  format?: string
  /** Told of each file made; when it is given, the files go here instead of to the person. */
  onMade?: (name: string, data: Uint8Array) => void | Promise<void>
}

export function TranscodeView(_: { request: TranscodeRequest | null; onClose: () => void }) {
  return null
}
