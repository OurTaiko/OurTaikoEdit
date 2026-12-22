// ffmpeg on this computer: finding it (the one chosen, else the one downloaded, else the
// system's), downloading the app's own, and running it.

import { spawn, type ChildProcess } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { chmod, mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { delimiter, dirname, join } from 'node:path'
import JSZip from 'jszip'
import { lastLines } from '../src/media/log'
import type { FfmpegStatus } from '../src/platform'
import type { FfmpegJob, FfmpegResult } from '../src/platform/desktop/bridge'
import { readText } from './data'
import { MANIFEST, readManifest, TRUSTED, type Manifest } from './manifest'
import { Refusal } from './refusal'

const windows = process.platform === 'win32'
const program = (name: string) => (windows ? `${name}.exe` : name)

/** The manifest's name of this computer; null where there is no package (Linux, Intel Macs). */
export function platformName(): string | null {
  if (process.platform === 'darwin') return process.arch === 'arm64' ? 'osx-arm64' : null
  // Windows on Arm runs the x64 build.
  return windows && ['x64', 'arm64'].includes(process.arch) ? 'win-x64' : null
}

/** An app started from the Finder does not get the shell's PATH: where package managers put it is looked at too. */
export function findOnSystem(path = process.env.PATH ?? ''): string | null {
  const usual = windows ? [] : ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/opt/local/bin', '/snap/bin']
  for (const folder of [...path.split(delimiter).filter(Boolean), ...usual]) {
    const file = join(folder, program('ffmpeg'))
    if (existsSync(file)) return file
  }
  return null
}

type Installed = { version: string; published: number; folder: string }

export class FfmpegTools {
  /** tools/ffmpeg/<version>/, with the program, its licence and an installed.json. */
  readonly folder: string

  constructor(
    data: string,
    private readonly address = MANIFEST,
    private readonly keys = TRUSTED,
    private readonly platform = platformName(),
  ) {
    this.folder = join(data, 'tools', 'ffmpeg')
  }

  /** The newest that is all there. */
  async installed(): Promise<Installed | null> {
    let best: Installed | null = null
    for (const name of await this.names()) {
      if (name.endsWith('.partial')) continue
      const folder = join(this.folder, name)
      const text = existsSync(join(folder, program('ffmpeg'))) ? await readText(join(folder, 'installed.json')) : null
      if (text === null) continue
      let about: { version?: unknown; published?: unknown } | null
      try {
        about = JSON.parse(text) as typeof about
      } catch {
        // Half written: as if it were not there; the next download replaces it.
        continue
      }
      const published = typeof about?.published === 'string' ? Date.parse(about.published) : NaN
      if (typeof about?.version === 'string' && !Number.isNaN(published) && (!best || published > best.published)) best = { version: about.version, published, folder }
    }
    return best
  }

  private async names(): Promise<string[]> {
    return existsSync(this.folder) ? readdir(this.folder) : []
  }

  /** One that was chosen and is gone is none: another in its place would be a surprise. */
  async status(chosen: string | null): Promise<FfmpegStatus> {
    const installed = await this.installed()
    const about = { downloaded: installed?.version ?? null, downloadable: this.platform !== null }
    if (chosen) return existsSync(chosen) ? { origin: 'chosen', path: chosen, ...about } : { origin: null, path: null, ...about }
    if (installed) return { origin: 'downloaded', path: join(installed.folder, program('ffmpeg')), ...about }
    const system = findOnSystem()
    return { origin: system ? 'system' : null, path: system, ...about }
  }

  private async manifest(signal?: AbortSignal): Promise<Manifest> {
    const response = await fetch(this.address, { signal, cache: 'no-store' })
    if (!response.ok) throw new Error(`${this.address}: ${response.status} ${response.statusText}`)
    return readManifest(await response.text(), this.address, this.keys)
  }

  /** An older one is never taken: an old manifest served again cannot bring back an old ffmpeg. */
  async offer(): Promise<{ version: string; size: number } | null> {
    if (this.platform === null) return null
    const { version, published, packages } = await this.manifest()
    const size = packages.get(this.platform)?.size
    const installed = await this.installed()
    return size !== undefined && (!installed || published > installed.published) ? { version, size } : null
  }

  /** Downloads, checks, unpacks and tries it, and only then puts it in place of the older ones. */
  async install(onProgress: (done: number, total: number) => void, signal: AbortSignal): Promise<void> {
    const { version, published, packages } = await this.manifest(signal)
    const wanted = this.platform && packages.get(this.platform)
    if (!wanted) throw new Refusal('FfmpegNoPackage')
    const installed = await this.installed()
    if (installed && installed.published >= published) return
    const zip = await this.download(wanted, onProgress, signal)
    const partial = join(this.folder, `${version}.partial`)
    const target = join(this.folder, version)
    try {
      await rm(partial, { recursive: true, force: true })
      await mkdir(partial, { recursive: true })
      for (const entry of Object.values((await JSZip.loadAsync(zip)).files)) {
        // Signed for, and flat; but a name is still not let out of the folder.
        if (entry.dir) continue
        if (/^\/|\\|:|(^|\/)\.\.(\/|$)/.test(entry.name)) throw new Error(`The package holds a file named ${entry.name}.`)
        await mkdir(dirname(join(partial, entry.name)), { recursive: true })
        await writeFile(join(partial, entry.name), await entry.async('nodebuffer'))
      }
      const ffmpeg = join(partial, program('ffmpeg'))
      if (!existsSync(ffmpeg)) throw new Error('The package has no ffmpeg in it.')
      if (!windows) for (const name of ['ffmpeg', 'ffprobe']) if (existsSync(join(partial, name))) await chmod(join(partial, name), 0o755)
      await tryOut(ffmpeg, signal)
      await writeFile(join(partial, 'installed.json'), JSON.stringify({ version, published: new Date(published).toISOString() }, null, 2))
      await rm(target, { recursive: true, force: true })
      await rename(partial, target)
    } finally {
      await rm(partial, { recursive: true, force: true })
    }
    for (const name of await this.names()) if (name !== version) await rm(join(this.folder, name), { recursive: true, force: true })
  }

  private async download({ url, size, sha256 }: { url: string; size: number; sha256: string }, onProgress: (done: number, total: number) => void, signal: AbortSignal): Promise<Uint8Array> {
    const response = await fetch(url, { signal })
    if (!response.ok || !response.body) throw new Error(`${url}: ${response.status} ${response.statusText}`)
    const bytes = new Uint8Array(size)
    const hash = createHash('sha256')
    let done = 0
    onProgress(0, size)
    for await (const part of response.body) {
      if (done + part.length > size) throw new Error('The download is larger than its manifest says.')
      bytes.set(part, done)
      hash.update(part)
      done += part.length
      onProgress(done, size)
    }
    if (done !== size) throw new Error(`The download ended at ${done} of ${size} bytes.`)
    if (hash.digest('hex') !== sha256) throw new Error('The download does not match its SHA-256.')
    return bytes
  }

  /** Every downloaded one. */
  async remove(): Promise<void> {
    await rm(this.folder, { recursive: true, force: true })
  }
}

/** The program must start and say what it is. */
export async function tryOut(ffmpeg: string, signal?: AbortSignal): Promise<void> {
  const { code, out } = await new Promise<{ code: number | null; out: string }>((resolve, reject) => {
    let out = ''
    const child = spawn(ffmpeg, ['-version'], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true, signal, timeout: 30_000 })
    child.stdout.setEncoding('utf8').on('data', (text: string) => (out += text))
    child.on('error', reject)
    child.on('close', (code) => resolve({ code, out }))
  })
  if (code !== 0 || !out.startsWith('ffmpeg version')) throw new Refusal('FfmpegNotOne', ffmpeg)
}

// An address (`https://`), or a path that starts at a root or climbs, at the start of an argument
// or of a value inside it (`movie=/etc/hosts`, `a|../b`).
const OUTSIDE = /[a-z][a-z0-9+.-]*:\/\/|(^|[\s=:,;|[\]])([/~]|[a-z]:[\\/])|(^|[\s=:,;|[\]/])\.\.(\/|$)/i

/**
 * The page writes the arguments (a person's own among them), but the files are the main process's
 * to give: only those handed in and those made in the job's own folder.
 */
export function checkArguments(args: readonly string[]): void {
  args.forEach((arg, i) => {
    // A title may be anything.
    if (/^-metadata(:|$)/.test(args[i - 1] ?? '')) return
    // ffmpeg takes quotes and backslashes out of a filter's values.
    if (OUTSIDE.test(arg) || OUTSIDE.test(arg.replace(/['"\\]/g, '')) || arg.startsWith('\\\\') || arg === '-safe') throw new Refusal('FfmpegArgumentOutside', arg)
  })
}

const plain = (name: string) => {
  if (!/^[A-Za-z0-9_][A-Za-z0-9._-]*$/.test(name)) throw new Refusal('FileMissing', name)
  return name
}

export class FfmpegRunner {
  private readonly jobs = new Map<number, { stop: () => void }>()

  /** `temporary`: where each job gets a folder of its own. */
  constructor(private readonly temporary: string) {}

  /** `paths`: the inputs that are files of the computer, already checked, by their names in the arguments. */
  async run(ffmpeg: string, job: Omit<FfmpegJob, 'inputs'> & { inputs: { name: string; file: { path: string } | { data: Uint8Array } }[] }, onLog: (lines: string[]) => void): Promise<FfmpegResult> {
    checkArguments(job.args)
    let stopped = false
    let child: ChildProcess | null = null
    this.jobs.set(job.id, {
      stop() {
        stopped = true
        child?.kill('SIGKILL')
      },
    })
    const folder = await mkdtemp(join(this.temporary, 'ourtaikoedit-'))
    try {
      const paths = new Map<string, string>()
      for (const { name, file } of job.inputs) {
        if ('path' in file) paths.set(plain(name), file.path)
        else await writeFile(join(folder, plain(name)), file.data)
      }
      if (stopped) throw new DOMException('Stopped.', 'AbortError')
      const args = job.args.map((arg) => paths.get(arg) ?? arg)
      const log: string[] = []
      const code = await new Promise<number>((resolve, reject) => {
        child = spawn(ffmpeg, args, { cwd: folder, stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true })
        let rest = ''
        const hear = (text: string, last = false) => {
          // The progress line is written over itself, with a carriage return.
          const lines = (rest + text).split(/\r\n|\r|\n/)
          rest = last ? '' : lines.pop()!
          const said = lines.filter((line) => line !== '')
          if (said.length === 0) return
          for (const line of said) if (!/^(frame|size)=.*time=/.test(line)) log.push(line)
          onLog(said)
        }
        child.stderr!.setEncoding('utf8').on('data', (text: string) => hear(text))
        child.on('error', reject)
        child.on('close', (code) => {
          hear('', true)
          resolve(code ?? -1)
        })
      })
      if (stopped) throw new DOMException('Stopped.', 'AbortError')
      if (code !== 0 && !job.anyCode) throw new Error(lastLines(log))
      const outputs: FfmpegResult['outputs'] = []
      if (code === 0) for (const name of job.outputs) outputs.push([name, await readFile(join(folder, plain(name)))])
      return { code, log: log.join('\n'), outputs }
    } finally {
      this.jobs.delete(job.id)
      await rm(folder, { recursive: true, force: true })
    }
  }

  stop(id: number): void {
    this.jobs.get(id)?.stop()
  }

  stopAll(): void {
    for (const job of this.jobs.values()) job.stop()
  }
}
