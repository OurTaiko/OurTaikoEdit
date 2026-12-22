// Projects' folders in a browser: its own in IndexedDB, and folders of the computer picked with
// the File System Access API (Chromium), whose handles are kept so that they open again.

import { t } from '@/i18n'
import type { Folder, Platform } from '../types'
import { database, done, finished, type OwnFolder, type StoredFile, type StoredHandle } from './database'

type Permission = { mode: 'read' | 'readwrite' }
/** Not in TypeScript's DOM: only Chromium has them. */
type AskableHandle = FileSystemDirectoryHandle & {
  queryPermission(how: Permission): Promise<PermissionState>
  requestPermission(how: Permission): Promise<PermissionState>
}
type PickingWindow = { showDirectoryPicker?: (options: Permission & { id?: string }) => Promise<AskableHandle> }

const picking = () => (globalThis as PickingWindow).showDirectoryPicker
const isOwn = (id: string) => id.startsWith('own:')

/** A file in a folder below comes as `sub/file.ogg`; nothing may climb out of the project. */
function parts(name: string): string[] {
  const all = name.split(/[\\/]/).filter((part) => part !== '' && part !== '.')
  if (all.length === 0 || all.includes('..')) throw new Error(t('FileMissing', name))
  return all
}
const encoded = (data: Uint8Array | string) => (typeof data === 'string' ? new TextEncoder().encode(data) : data)

function ownFolder({ id, name }: OwnFolder): Folder {
  return {
    id,
    name,
    path: null,
    writable: true,
    async list(deep = false) {
      const range = IDBKeyRange.bound([id], [id, []])
      const keys = (await done((await database()).transaction('files').objectStore('files').getAllKeys(range))) as [string, string][]
      return keys.map(([, file]) => file).filter((file) => deep || !file.includes('/'))
    },
    async read(file) {
      const key = [id, parts(file).join('/')]
      const found = (await done((await database()).transaction('files').objectStore('files').get(key))) as StoredFile | undefined
      return found?.data ?? null
    },
    async write(file, data) {
      const transaction = (await database()).transaction('files', 'readwrite')
      // A copy: `data` may be a view of something much bigger.
      transaction.objectStore('files').put({ folder: id, name: parts(file).join('/'), data: encoded(data).slice() } satisfies StoredFile)
      await finished(transaction)
    },
  }
}

const isMissing = (error: unknown) => error instanceof DOMException && (error.name === 'NotFoundError' || error.name === 'TypeMismatchError')

async function* filesIn(handle: FileSystemDirectoryHandle, deep: boolean, prefix = ''): AsyncGenerator<string> {
  for await (const [name, entry] of (handle as unknown as { entries(): AsyncIterable<[string, FileSystemHandle]> }).entries()) {
    if (name.startsWith('.')) continue
    if (entry.kind === 'file') yield prefix + name
    else if (deep) yield* filesIn(entry as FileSystemDirectoryHandle, deep, `${prefix}${name}/`)
  }
}

function pickedFolder({ id, handle }: StoredHandle, writable: boolean): Folder {
  async function file(name: string, create: boolean): Promise<FileSystemFileHandle> {
    const path = parts(name)
    let folder = handle
    for (const part of path.slice(0, -1)) folder = await folder.getDirectoryHandle(part, { create })
    return folder.getFileHandle(path.at(-1)!, { create })
  }
  return {
    id,
    name: handle.name,
    path: handle.name,
    writable,
    async list(deep = false) {
      const names: string[] = []
      for await (const name of filesIn(handle, deep)) names.push(name)
      return names.sort((a, b) => a.localeCompare(b))
    },
    async read(name) {
      try {
        return new Uint8Array(await (await (await file(name, false)).getFile()).arrayBuffer())
      } catch (error) {
        if (isMissing(error)) return null
        throw error
      }
    },
    async write(name, data) {
      // Written beside the file and put in its place when closed: a failure leaves the old one.
      const stream = await (await file(name, true)).createWritable()
      try {
        await stream.write(encoded(data).slice())
      } catch (error) {
        await stream.abort()
        throw error
      }
      await stream.close()
    },
  }
}

async function handles(): Promise<StoredHandle[]> {
  return (await done((await database()).transaction('handles').objectStore('handles').getAll())) as StoredHandle[]
}

/** The folder of a handle, known by the id it had before when it was picked already. */
export async function keepHandle(handle: FileSystemDirectoryHandle): Promise<Folder> {
  let kept: StoredHandle | undefined
  for (const known of await handles()) if (await known.handle.isSameEntry(handle)) kept = known
  if (!kept) {
    kept = { id: `picked:${crypto.randomUUID()}`, handle }
    const transaction = (await database()).transaction('handles', 'readwrite')
    transaction.objectStore('handles').put(kept)
    await finished(transaction)
  }
  return allow({ id: kept.id, handle }, true)
}

/** With the permission there is, asking for it when that is allowed. */
async function allow(stored: StoredHandle, ask: boolean): Promise<Folder> {
  const handle = stored.handle as AskableHandle
  let write = await handle.queryPermission({ mode: 'readwrite' })
  if (write === 'prompt' && ask) write = await handle.requestPermission({ mode: 'readwrite' })
  if (write === 'granted') return pickedFolder(stored, true)
  if (ask && (await handle.queryPermission({ mode: 'read' })) !== 'granted') throw new Error(t('FolderNotAllowed', handle.name))
  return pickedFolder(stored, false)
}

export const folders: Platform['folders'] = {
  defaultParent: async () => null,
  canChooseParent: false,
  chooseParent: async () => null,
  async create(name) {
    const transaction = (await database()).transaction(['folders', 'files'], 'readwrite')
    const store = transaction.objectStore('folders')
    for (const other of (await done(store.getAll())) as OwnFolder[]) {
      if (other.name !== name) continue
      const files = await done(transaction.objectStore('files').count(IDBKeyRange.bound([other.id], [other.id, []])))
      if (files > 0) throw new Error(t('FolderNotEmpty', name))
      store.delete(other.id)
    }
    const folder: OwnFolder = { id: `own:${crypto.randomUUID()}`, name }
    store.put(folder)
    await finished(transaction)
    // From here on there is work of the person's in this browser. (Not waited for: Firefox asks.)
    void navigator.storage?.persist?.().catch(() => false)
    return ownFolder(folder)
  },
  get canPick() {
    return picking() !== undefined
  },
  async pick() {
    try {
      const handle = await picking()!.call(globalThis, { mode: 'readwrite', id: 'projects' })
      return await keepHandle(handle)
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return null
      throw error
    }
  },
  async open(id, ask) {
    const db = await database()
    if (isOwn(id)) {
      const own = (await done(db.transaction('folders').objectStore('folders').get(id))) as OwnFolder | undefined
      return own ? ownFolder(own) : null
    }
    const stored = (await done(db.transaction('handles').objectStore('handles').get(id))) as StoredHandle | undefined
    if (!stored) return null
    const folder = await allow(stored, ask)
    try {
      for await (const _ of filesIn(stored.handle, false)) break
    } catch (error) {
      // Moved or deleted since. (Without permission it is not known; reading says so then.)
      if (isMissing(error)) return null
    }
    return folder
  },
  async discard(id) {
    const transaction = (await database()).transaction(['folders', 'files', 'handles'], 'readwrite')
    if (isOwn(id)) {
      transaction.objectStore('folders').delete(id)
      transaction.objectStore('files').delete(IDBKeyRange.bound([id], [id, []]))
    } else transaction.objectStore('handles').delete(id)
    await finished(transaction)
  },
  isOwn,
}
