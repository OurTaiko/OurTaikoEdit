// What was dropped on the page, as files with their folders' names (`My song/chart.tja`), for
// where a dropped folder cannot be opened in place.

import type { PickedFile } from './types'

export function pickedFile(file: File, name: string = file.name, path: string | null = null): PickedFile {
  return { name, path, bytes: async () => new Uint8Array(await file.arrayBuffer()) }
}

/** Call it in the drop event itself: what was dropped is gone after it. */
export async function droppedFiles(drop: DataTransfer): Promise<PickedFile[]> {
  const entries = [...drop.items].filter((item) => item.kind === 'file').map((item) => item.webkitGetAsEntry() ?? item.getAsFile())
  const out: PickedFile[] = []
  for (const entry of entries) {
    if (entry instanceof File) out.push(pickedFile(entry))
    else if (entry) await walk(entry, '', out)
  }
  return out
}

async function walk(entry: FileSystemEntry, folder: string, out: PickedFile[]): Promise<void> {
  // .DS_Store, .git: nothing of a chart's.
  if (entry.name.startsWith('.')) return
  const name = folder + entry.name
  if (entry.isFile) {
    out.push(pickedFile(await new Promise<File>((resolve, reject) => (entry as FileSystemFileEntry).file(resolve, reject)), name))
    return
  }
  const reader = (entry as FileSystemDirectoryEntry).createReader()
  // It gives a hundred at a time.
  for (;;) {
    const some = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject))
    if (some.length === 0) return
    for (const inner of some) await walk(inner, name + '/', out)
  }
}
