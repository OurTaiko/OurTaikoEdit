// The app's own small files, in the folder the old app (C#) keeps them in, and readable by it: a
// person may have both for a while.

import { existsSync } from 'node:fs'
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { Refusal } from './refusal'

const isMissing = (error: unknown) => (error as NodeJS.ErrnoException).code === 'ENOENT'

export async function readText(path: string): Promise<string | null> {
  try {
    return (await readFile(path, 'utf8')).replace(/^\ufeff/, '')
  } catch (error) {
    if (isMissing(error)) return null
    throw error
  }
}

let writes = 0
/** Written beside the file and put in its place: a failure leaves the old one whole. */
export async function writeWhole(path: string, data: string | Uint8Array): Promise<void> {
  const beside = `${path}.${process.pid}-${++writes}.saving`
  await mkdir(dirname(path), { recursive: true })
  try {
    await writeFile(beside, data)
    await rename(beside, path)
  } catch (error) {
    await rm(beside, { force: true })
    throw error
  }
}

/**
 * Before the app was renamed (2026-11-11) its folder was called CharTaiko. Its files are moved
 * over where the new folder has none of the name.
 */
export async function takeOver(old: string, data: string): Promise<void> {
  if (!existsSync(old) || existsSync(join(data, 'settings.json')) || existsSync(join(data, 'projects.json'))) return
  await mkdir(data, { recursive: true })
  for (const name of await readdir(old)) if (!existsSync(join(data, name))) await rename(join(old, name), join(data, name))
}

/** The main process's own, which the page is not to write. */
const OWN = ['window.json', 'folders.json']

export class DataFolder {
  /** One change of a file after another. */
  private readonly queues = new Map<string, Promise<unknown>>()

  constructor(readonly path: string) {}

  private file(name: string): string {
    if (!/^[A-Za-z0-9-]+\.json$/.test(name) || OWN.includes(name)) throw new Refusal('FileMissing', name)
    return join(this.path, name)
  }

  private inTurn<T>(name: string, work: () => Promise<T>): Promise<T> {
    const run = (this.queues.get(name) ?? Promise.resolve()).then(work)
    const quiet = run.catch(() => undefined)
    this.queues.set(name, quiet)
    void quiet.then(() => this.queues.get(name) === quiet && this.queues.delete(name))
    return run
  }

  /** Until everything asked for so far is written. */
  async settled(): Promise<void> {
    while (this.queues.size > 0) await Promise.all(this.queues.values())
  }

  read(name: string): Promise<string | null> {
    const file = this.file(name)
    return this.inTurn(name, async () => (await readText(file)) || null)
  }

  /** An empty text is no file. */
  write(name: string, text: string): Promise<void> {
    const file = this.file(name)
    if (name === 'settings.json') return this.changeSettings(JSON.parse(text) as Record<string, unknown>)
    return this.inTurn(name, () => (text === '' ? rm(file, { force: true }) : writeWhole(file, text)))
  }

  async settings(): Promise<Record<string, unknown>> {
    try {
      const read = JSON.parse((await readText(join(this.path, 'settings.json'))) ?? '{}') as unknown
      return read !== null && typeof read === 'object' && !Array.isArray(read) ? (read as Record<string, unknown>) : {}
    } catch (error) {
      // As the old app: one that cannot be read is replaced at the next save.
      if (error instanceof SyntaxError) return {}
      throw error
    }
  }

  /** The page knows some of the settings; the old app's others (its window, its mods) and ffmpeg's stay. */
  changeSettings(change: Record<string, unknown>): Promise<void> {
    return this.inTurn('settings.json', async () => writeWhole(join(this.path, 'settings.json'), JSON.stringify({ ...(await this.settings()), ...change }, null, 2)))
  }

  /** The main process's own. Null when there is none or it cannot be read. */
  async readOwn(name: (typeof OWN)[number]): Promise<unknown> {
    try {
      return JSON.parse((await readText(join(this.path, name))) ?? 'null') as unknown
    } catch (error) {
      if (error instanceof SyntaxError) return null
      throw error
    }
  }

  writeOwn(name: (typeof OWN)[number], value: unknown): Promise<void> {
    return this.inTurn(name, () => writeWhole(join(this.path, name), JSON.stringify(value, null, 2)))
  }
}
