import { MIRROR_ROOT } from '../distribution'
import { droppedFiles, pickedFile } from '../drop'
import type { Folder, PickedFile, Platform } from '../types'
import { lazyFfmpeg } from './ffmpeg'
import { database, done, finished } from './database'
import { folders, keepHandle } from './folders'

type SavePicker = (options: { suggestedName: string }) => Promise<FileSystemFileHandle>
type DropItem = DataTransferItem & { getAsFileSystemHandle?: () => Promise<FileSystemHandle | null> }

const calledOff = (error: unknown) => error instanceof DOMException && error.name === 'AbortError'

function pickFiles({ accept, multiple = false, folder = false }: { accept: string; multiple?: boolean; folder?: boolean }): Promise<PickedFile[] | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = accept
    input.multiple = multiple
    input.webkitdirectory = folder
    // In the page, else Safari may forget it before anything is chosen.
    input.hidden = true
    document.body.append(input)
    const answer = (files: PickedFile[] | null) => {
      input.remove()
      resolve(files)
    }
    input.onchange = () => {
      const files = [...(input.files ?? [])].map((file) => pickedFile(file, file.webkitRelativePath || file.name))
      answer(files.length > 0 ? files.filter((file) => !/(^|\/)\./.test(file.name)) : null)
    }
    input.oncancel = () => answer(null)
    input.click()
  })
}

function download(name: string, data: Blob): void {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(data)
  link.download = name
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000)
}

async function saveFile(name: string, data: Blob): Promise<boolean> {
  const picker = (globalThis as { showSaveFilePicker?: SavePicker }).showSaveFilePicker
  // The dialog may only be shown right after a click; what took longer to make is downloaded.
  if (picker && navigator.userActivation?.isActive) {
    let handle: FileSystemFileHandle | null = null
    try {
      handle = await picker.call(globalThis, { suggestedName: name })
    } catch (error) {
      if (calledOff(error)) return false
      console.warn('No save dialog here; the file is downloaded.', error)
    }
    if (handle) {
      const stream = await handle.createWritable()
      await stream.write(data)
      await stream.close()
      return true
    }
  }
  download(name, data)
  return true
}

async function readDrop(drop: DataTransfer): Promise<{ folders: Folder[]; files: PickedFile[] }> {
  const items: DropItem[] = [...drop.items].filter((item) => item.kind === 'file')
  if (!folders.canPick || !items.every((item) => item.getAsFileSystemHandle)) return { folders: [], files: await droppedFiles(drop) }
  // Both are asked for in the event itself; the handles are used when they say "folder".
  const handles = Promise.all(items.map((item) => item.getAsFileSystemHandle!()))
  const files = droppedFiles(drop)
  const opened: Folder[] = []
  for (const handle of await handles) if (handle?.kind === 'directory') opened.push(await keepHandle(handle as FileSystemDirectoryHandle))
  const names = new Set(opened.map((folder) => folder.name))
  return { folders: opened, files: (await files).filter((file) => !names.has(file.name.split('/')[0])) }
}

export function browserPlatform(): Platform {
  return {
    kind: 'browser',
    async readData(name) {
      const text = (await done((await database()).transaction('data').objectStore('data').get(name))) as string | undefined
      return text ?? null
    },
    async writeData(name, text) {
      const transaction = (await database()).transaction('data', 'readwrite')
      transaction.objectStore('data').put(text, name)
      await finished(transaction)
    },
    folders,
    pickFiles,
    saveFile,
    readDrop,
    onLeave(unsaved) {
      const ask = (event: BeforeUnloadEvent) => {
        if (unsaved()) event.preventDefault()
      }
      addEventListener('beforeunload', ask)
      return () => removeEventListener('beforeunload', ask)
    },
    ffmpeg: lazyFfmpeg,
    // The website has the editor's own files read from the visitor's root.
    prefersMirror: async () => document.baseURI.startsWith(MIRROR_ROOT),
    openExternal(url) {
      window.open(url, '_blank', 'noopener')
    },
  }
}
