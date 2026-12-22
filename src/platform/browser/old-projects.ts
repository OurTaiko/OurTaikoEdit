// The projects of the web version before this one (.NET in WebAssembly): its home folder was kept
// by Emscripten's IDBFS in a database of this origin named after the folder, one record a file,
// {timestamp, mode, contents} under its path. It is only read here, never changed.

const DATABASE = '/home/web_user'
const STORE = 'FILE_DATA'
const PROJECT_FILES = ['ourtaikoedit.json', 'chartaiko.json']

export type OldEntry = { timestamp: Date; mode: number; /** Folders have none. */ contents?: Uint8Array }
export type OldFolder = { id: string; name: string; files: [name: string, data: Uint8Array][] }
export type OldProjects = {
  folders: OldFolder[]
  /** projects.json as it is now: folders by their id. */
  projects: { folder: string; lastOpened: string | null }[]
  settings: string | null
}

/** Null when there never was an earlier version here. */
export async function readOldProjects(): Promise<OldProjects | null> {
  const db = await openOld()
  if (!db) return null
  try {
    if (!db.objectStoreNames.contains(STORE)) return null
    const entries = new Map<string, OldEntry>()
    await new Promise<void>((resolve, reject) => {
      const request = db.transaction(STORE).objectStore(STORE).openCursor()
      request.onerror = () => reject(request.error ?? new Error('IndexedDB failed'))
      request.onsuccess = () => {
        const cursor = request.result
        if (!cursor) return resolve()
        if (typeof cursor.primaryKey === 'string') entries.set(cursor.primaryKey, cursor.value as OldEntry)
        cursor.continue()
      }
    })
    return sortOut(entries)
  } finally {
    db.close()
  }
}

/** Opening a database makes it, so one that is only now being made is called off again. */
function openOld(): Promise<IDBDatabase | null> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE)
    let missing = false
    request.onupgradeneeded = () => {
      missing = true
      request.transaction?.abort()
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => (missing ? resolve(null) : reject(request.error ?? new Error('IndexedDB could not be opened')))
  })
}

/** The projects among the old files: those on its list, or every project folder when the list cannot be read. */
export function sortOut(entries: ReadonlyMap<string, OldEntry>): OldProjects {
  const files = new Map([...entries].flatMap(([path, entry]) => (entry.contents ? [[path, new Uint8Array(entry.contents)] as const] : [])))
  const text = (path: string | undefined) => (path === undefined ? null : new TextDecoder().decode(files.get(path)))
  const appFile = (name: string) => [...files.keys()].find((path) => path.endsWith(`/OurTaikoEdit/${name}`) && path.includes('/.config/'))

  const tracked = readList(text(appFile('projects.json'))) ?? projectFolders(files.keys()).map((folder) => ({ folder, lastOpened: null }))
  const out: OldProjects = { folders: [], projects: [], settings: text(appFile('settings.json')) }
  for (const { folder, lastOpened } of tracked) {
    const root = folder.replace(/\/+$/, '') + '/'
    const inside = [...files].filter(([path]) => path.startsWith(root)).map(([path, data]): [string, Uint8Array] => [path.slice(root.length), data])
    if (inside.length === 0) continue
    // The same id every time, so that trying again does not double them.
    const id = `own:old${root.slice(0, -1)}`
    out.folders.push({ id, name: root.slice(0, -1).split('/').at(-1) ?? folder, files: inside })
    out.projects.push({ folder: id, lastOpened })
  }
  return out
}

function readList(json: string | null): { folder: string; lastOpened: string | null }[] | null {
  if (json === null) return null
  try {
    const list = JSON.parse(json) as unknown
    if (!Array.isArray(list)) return null
    return (list as { folder?: unknown; lastOpened?: unknown }[]).flatMap((p) =>
      typeof p.folder === 'string' ? [{ folder: p.folder, lastOpened: typeof p.lastOpened === 'string' ? p.lastOpened : null }] : [],
    )
  } catch {
    return null
  }
}

/** Not those under Online/: they are the website's charts, handed over again each time. */
function projectFolders(paths: Iterable<string>): string[] {
  const found = new Set<string>()
  for (const path of paths) {
    const slash = path.lastIndexOf('/')
    if (PROJECT_FILES.includes(path.slice(slash + 1)) && !path.startsWith(`${DATABASE}/Online/`)) found.add(path.slice(0, slash))
  }
  return [...found]
}
