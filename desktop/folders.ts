// The folders and files the page may touch: those the person chose here and those the app made.
// The list is kept in folders.json, which the page cannot write.

import { constants } from 'node:fs'
import { access, mkdir, readdir, readFile, stat } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import type { FileInfo, FolderInfo } from '../src/platform/desktop/bridge'
import { writeWhole, type DataFolder } from './data'
import { Refusal } from './refusal'

/** More than any project has: somebody chose their whole home. */
const MOST_FILES = 20_000

const isMissing = (error: unknown) => ['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '')

async function isFolder(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory()
  } catch (error) {
    if (isMissing(error)) return false
    throw error
  }
}

function lies(path: string, folder: string): boolean {
  const from = relative(folder, path)
  return from === '' || (!isAbsolute(from) && from !== '..' && !from.startsWith(`..${sep}`))
}

/** The file `name` (`sub/file.ogg`) of a folder; it cannot climb out of it. */
export function inside(folder: string, name: string): string {
  const parts = name.split(/[\\/]/).filter((part) => part !== '' && part !== '.')
  if (parts.length === 0 || parts.includes('..') || name.includes('\0') || /^[a-z]:/i.test(name)) throw new Refusal('FileMissing', name)
  return join(folder, ...parts)
}

/** The files of a folder, with those of the folders in it when `deep`. */
export async function listFiles(folder: string, deep: boolean): Promise<string[]> {
  const out: string[] = []
  const walk = async (prefix: string): Promise<void> => {
    for (const entry of await readdir(join(folder, prefix), { withFileTypes: true })) {
      if (entry.name.startsWith('.') || entry.name.endsWith('.saving')) continue
      const name = prefix + entry.name
      if (entry.isDirectory()) {
        if (deep) await walk(`${name}/`)
      } else {
        // A link is what it leads to; one to a folder is not followed: it may lead around in a circle.
        const isFile = entry.isFile() || (entry.isSymbolicLink() && (await stat(join(folder, name)).then((found) => found.isFile(), () => false)))
        if (isFile) out.push(name)
      }
      if (out.length > MOST_FILES) throw new Refusal('FolderTooLarge', basename(folder))
    }
  }
  await walk('')
  return out.sort((a, b) => a.localeCompare(b))
}

export class Folders {
  /** Folders to read and write. */
  private readonly known = new Set<string>()
  /** Where new folders may be made, and nothing else. */
  private readonly parents = new Set<string>()
  /** Files picked or dropped, for this run. */
  private readonly files = new Set<string>()

  constructor(
    private readonly data: DataFolder,
    readonly defaultParent: string,
    /** Asks the person whether a folder may be used. */
    private readonly mayUse: (path: string) => Promise<boolean>,
  ) {}

  /** The first time, the old app's projects and its folder for new ones: the person chose those there. */
  async load(): Promise<void> {
    const strings = (value: unknown) => (Array.isArray(value) ? value.filter((each): each is string => typeof each === 'string' && isAbsolute(each)) : [])
    const kept = (await this.data.readOwn('folders.json')) as { folders?: unknown; parents?: unknown } | null
    if (kept) {
      for (const path of strings(kept.folders)) this.known.add(path)
      for (const path of strings(kept.parents)) this.parents.add(path)
      return
    }
    let projects: unknown = null
    try {
      projects = JSON.parse((await this.data.read('projects.json')) ?? 'null')
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error
    }
    for (const path of strings(Array.isArray(projects) ? projects.map((each: { folder?: unknown } | null) => each?.folder) : [])) this.known.add(resolve(path))
    for (const path of strings([(await this.data.settings()).projectsFolder])) this.parents.add(resolve(path))
    await this.save()
  }

  private save(): Promise<void> {
    return this.data.writeOwn('folders.json', { folders: [...this.known], parents: [...this.parents] })
  }

  async allow(path: string): Promise<void> {
    const folder = resolve(path)
    if (this.known.has(folder)) return
    this.known.add(folder)
    await this.save()
  }

  async allowParent(path: string): Promise<void> {
    const folder = resolve(path)
    if (this.parents.has(folder)) return
    this.parents.add(folder)
    await this.save()
  }

  /** A file the person picked or dropped; a chart's folder is opened where it is. */
  async allowFile(path: string, name = basename(path)): Promise<FileInfo> {
    this.files.add(resolve(path))
    if (/\.tja$/i.test(path)) await this.allow(dirname(path))
    return { path: resolve(path), name }
  }

  isAllowed(path: string): boolean {
    return isAbsolute(path) && [...this.known].some((folder) => lies(resolve(path), folder))
  }

  /** The folder as a path to use, or a refusal. */
  check(path: string): string {
    if (!this.isAllowed(path)) throw new Refusal('FolderNotAllowed', basename(path) || path)
    return resolve(path)
  }

  checkFile(path: string): string {
    if (!isAbsolute(path) || (!this.files.has(resolve(path)) && !this.isAllowed(path))) throw new Refusal('FolderNotAllowed', basename(path) || path)
    return resolve(path)
  }

  async readPicked(path: string): Promise<Uint8Array> {
    return readFile(this.checkFile(path))
  }

  async info(path: string): Promise<FolderInfo> {
    const folder = resolve(path)
    const allowed = this.isAllowed(folder)
    const writable = allowed && (await access(folder, constants.W_OK).then(() => true, () => false))
    return { path: folder, name: basename(folder) || folder, writable, allowed }
  }

  /** Null when there is no such folder. */
  async open(path: string, ask: boolean): Promise<FolderInfo | null> {
    if (!isAbsolute(path) || !(await isFolder(path))) return null
    if (!this.isAllowed(path) && ask) {
      if (!(await this.mayUse(resolve(path)))) throw new Refusal('FolderNotAllowed', basename(path))
      await this.allow(path)
    }
    return this.info(path)
  }

  async create(name: string, parent: string | null): Promise<FolderInfo> {
    if (name.trim() === '' || /[\\/\0]/.test(name) || /^\.+$/.test(name)) throw new Refusal('FolderNameBad', name)
    const place = resolve(parent ?? this.defaultParent)
    if (parent !== null && !isAbsolute(parent)) throw new Refusal('FolderMissing')
    if (place !== resolve(this.defaultParent) && !this.parents.has(place) && !this.isAllowed(place)) {
      if (!(await this.mayUse(place))) throw new Refusal('FolderNotAllowed', basename(place) || place)
      await this.allowParent(place)
    }
    const folder = join(place, name)
    await mkdir(folder, { recursive: true })
    if ((await readdir(folder)).some((each) => each !== '.DS_Store')) throw new Refusal('FolderNotEmpty', folder)
    await this.allow(folder)
    return this.info(folder)
  }

  async read(folder: string, name: string): Promise<Uint8Array | null> {
    const file = inside(this.check(folder), name)
    try {
      return await readFile(file)
    } catch (error) {
      if (isMissing(error) || (error as NodeJS.ErrnoException).code === 'EISDIR') return null
      throw error
    }
  }

  async write(folder: string, name: string, data: Uint8Array | string): Promise<void> {
    await writeWhole(inside(this.check(folder), name), data)
  }
}
