// What the page keeps, in IndexedDB: the app's small files, the projects of its own with their
// files, and the handles of folders picked on the computer. IndexedDB and not the origin's
// private file system: that one can be written from the page's thread in Chromium and Firefox
// only (Safari learnt it in 26), and this works in all of them.

import { readOldProjects } from './old-projects'

const NAME = 'ourtaikoedit'

export type OwnFolder = { id: string; name: string }
export type StoredFile = { folder: string; name: string; data: Uint8Array }
export type StoredHandle = { id: string; handle: FileSystemDirectoryHandle }

export function done<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('IndexedDB failed'))
  })
}

export function finished(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve()
    transaction.onabort = transaction.onerror = () => reject(transaction.error ?? new Error('IndexedDB failed'))
  })
}

let opened: Promise<IDBDatabase> | null = null

/** Open and ready: what the old web version kept has been brought over. */
export function database(): Promise<IDBDatabase> {
  opened ??= open().catch((error: unknown) => {
    // Asked again next time: a browser may refuse while it is short of space.
    opened = null
    throw error
  })
  return opened
}

async function open(): Promise<IDBDatabase> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(NAME, 1)
    request.onupgradeneeded = () => {
      const fresh = request.result
      fresh.createObjectStore('data')
      fresh.createObjectStore('folders', { keyPath: 'id' })
      fresh.createObjectStore('files', { keyPath: ['folder', 'name'] })
      fresh.createObjectStore('handles', { keyPath: 'id' })
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('IndexedDB could not be opened'))
  })
  // Another tab with a newer version of the page may change the database.
  db.onversionchange = () => {
    db.close()
    opened = null
  }
  db.onclose = () => {
    opened = null
  }
  await bringOver(db)
  return db
}

const BROUGHT_OVER = 'brought-over'

/** Once: the projects of the version before this one. All of them or, when it fails, none; it is tried again next time then. */
async function bringOver(db: IDBDatabase): Promise<void> {
  if ((await done(db.transaction('data').objectStore('data').get(BROUGHT_OVER))) !== undefined) return
  try {
    const old = await readOldProjects()
    const transaction = db.transaction(['data', 'folders', 'files'], 'readwrite')
    const data = transaction.objectStore('data')
    for (const { id, name, files } of old?.folders ?? []) {
      transaction.objectStore('folders').put({ id, name } satisfies OwnFolder)
      for (const [file, bytes] of files) transaction.objectStore('files').put({ folder: id, name: file, data: bytes } satisfies StoredFile)
    }
    if (old) data.put(JSON.stringify(old.projects, null, 2), 'projects.json')
    if (old?.settings) data.put(old.settings, 'settings.json')
    data.put(new Date().toISOString(), BROUGHT_OVER)
    await finished(transaction)
  } catch (error) {
    console.error('The projects of the earlier version could not be brought over; they are still there and it is tried again next time.', error)
  }
}
