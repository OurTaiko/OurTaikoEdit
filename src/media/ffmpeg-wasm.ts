// ffmpeg in a browser (@ffmpeg/ffmpeg): its core, about 31 MB, is loaded when it is first used, one
// job runs at a time, and a job can only be stopped by ending the worker (it loads again).
//
// The core is @ffmpeg/core 0.12.10 as published (GPL, with its source beside it), on ourtaiko-public
// at a path that never changes: beside the builds, so that a page of the CDN or of its mirror takes
// it from where it came itself (edit/<build id>/ -> edit/vendor/). Anywhere else that path is not
// there and the CDN is asked.

import { FFmpeg } from '@ffmpeg/ffmpeg'
import workerUrl from '@ffmpeg/ffmpeg/worker?worker&url'
import { t } from '@/i18n'
import type { Ffmpeg, FfmpegRun } from '@/platform'
import { CANONICAL_ROOT } from '@/platform/distribution'
import { lastLines } from './log'

const CORE = 'vendor/ffmpeg-core-0.12.10/'
/** In a variable: Vite takes `new URL(<text>, import.meta.url)` for files to put in the build. */
const HERE = import.meta.url
/** SHA-256 of the files in the npm package. */
const SCRIPT = { name: 'ffmpeg-core.js', size: 112_059, sha256: 'b266ab5b952555881dd6310663986994a182acb2b7ff25cf10a25f7a37ac2b21' }
const BINARY = { name: 'ffmpeg-core.wasm', size: 32_232_419, sha256: '9f57947a5bd530d8f00c5b3f2cb2a3492faa7e5d823315342d6a8656d0a6b7b7' }
type CoreFile = typeof SCRIPT
type Progress = (done: number, total: number) => void

const hex = (bytes: ArrayBuffer) => [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, '0')).join('')

/** Null when `folder` does not have it: no answer, not found, or a server's own page in its place. */
async function fetchFile(folder: string, file: CoreFile, onBytes: (count: number) => void): Promise<Uint8Array<ArrayBuffer> | null> {
  let response: Response
  try {
    response = await fetch(folder + file.name)
  } catch {
    return null
  }
  if (!response.ok || !response.body || (response.headers.get('Content-Type') ?? '').startsWith('text/html')) return null
  const parts: Uint8Array<ArrayBuffer>[] = []
  const reader = response.body.getReader()
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    parts.push(value)
    onBytes(value.length)
  }
  const bytes = new Uint8Array(await new Blob(parts).arrayBuffer())
  if (hex(await crypto.subtle.digest('SHA-256', bytes)) !== file.sha256) throw new Error(t('FfmpegWasmChanged', folder + file.name))
  return bytes
}

type Core = { script: Uint8Array<ArrayBuffer>; binary: Uint8Array<ArrayBuffer> }

async function fetchCore(onProgress: Progress): Promise<Core> {
  // This module is in edit/<build id>/assets/, the page may be another site's.
  const folders = [new URL(`../../${CORE}`, HERE).href, new URL(`../${CORE}`, document.baseURI).href, `${CANONICAL_ROOT}edit/${CORE}`]
  for (const folder of new Set(folders.filter((folder) => folder.startsWith('http')))) {
    let done = 0
    const count = (bytes: number) => onProgress(Math.min((done += bytes), BINARY.size), BINARY.size)
    const script = await fetchFile(folder, SCRIPT, count)
    const binary = script && (await fetchFile(folder, BINARY, count))
    if (binary) return { script, binary }
  }
  throw new Error(t('FfmpegWasmMissing'))
}

const stopped = () => new DOMException('Stopped.', 'AbortError')

export function wasmFfmpeg(): Ffmpeg {
  /** Kept, so that starting again after a stop does not ask the network again. */
  let core: Promise<Core> | null = null
  let running: Promise<FFmpeg> | null = null
  let queue: Promise<unknown> = Promise.resolve()
  let onLine: (line: string) => void = () => {}
  /** Those who wait for the download now. */
  const told = new Set<Progress>()

  async function start(): Promise<FFmpeg> {
    core ??= fetchCore((done, total) => told.forEach((tell) => tell(done, total))).catch((error: unknown) => {
      core = null
      throw error
    })
    const { script, binary } = await core
    const ffmpeg = new FFmpeg()
    ffmpeg.on('log', ({ message }) => onLine(message))
    // The package's worker is a module here and imports the core's script, which has no exports.
    const coreURL = URL.createObjectURL(new Blob([script, '\nexport default createFFmpegCore\n'], { type: 'text/javascript' }))
    const wasmURL = URL.createObjectURL(new Blob([binary], { type: 'application/wasm' }))
    try {
      // On another origin than the page's it is started all the same: src/platform/browser/workers.ts.
      await ffmpeg.load({ coreURL, wasmURL, classWorkerURL: new URL(workerUrl, HERE).href })
    } catch (error) {
      ffmpeg.terminate()
      // The worker hands errors over as text.
      throw error instanceof Error ? error : new Error(String(error))
    } finally {
      for (const url of [coreURL, wasmURL]) URL.revokeObjectURL(url)
    }
    return ffmpeg
  }

  /** One start for all who ask. Who stops waiting does not end it for the others. */
  async function ready(onProgress?: Progress, signal?: AbortSignal): Promise<FFmpeg> {
    signal?.throwIfAborted()
    running ??= start().catch((error: unknown) => {
      running = null
      throw error
    })
    const left = Promise.withResolvers<never>()
    const leave = () => left.reject(stopped())
    signal?.addEventListener('abort', leave, { once: true })
    if (onProgress) told.add(onProgress)
    try {
      return await Promise.race([running, left.promise])
    } finally {
      signal?.removeEventListener('abort', leave)
      if (onProgress) told.delete(onProgress)
    }
  }

  async function run({ args, inputs, outputs, onLog, signal, anyCode = false }: FfmpegRun) {
    signal?.throwIfAborted()
    const ffmpeg = await ready(undefined, signal)
    const log: string[] = []
    onLine = (line) => {
      log.push(line)
      onLog?.(line)
    }
    let gone = false
    const end = () => {
      gone = true
      running = null
      ffmpeg.terminate()
    }
    signal?.addEventListener('abort', end, { once: true })
    const written: string[] = []
    try {
      for (const { name, file } of inputs) {
        // Handing it to the worker empties the array: a caller's own is copied first.
        const bytes = file instanceof Uint8Array ? file.slice() : await file.bytes()
        signal?.throwIfAborted()
        await ffmpeg.writeFile(name, bytes)
        written.push(name)
      }
      const code = await ffmpeg.exec([...args])
      const made = new Map<string, Uint8Array>()
      if (code !== 0 && !anyCode) throw new Error(lastLines(log))
      if (code === 0)
        for (const name of outputs) {
          written.push(name)
          made.set(name, (await ffmpeg.readFile(name)) as Uint8Array)
        }
      return { code, log: log.join('\n'), outputs: made }
    } catch (error) {
      if (signal?.aborted) throw stopped()
      if (error instanceof Error && !/memory|RuntimeError|abort/i.test(error.message)) throw error
      // The core itself broke (out of memory, mostly): nothing more can be asked of this one.
      if (!gone) end()
      throw error instanceof Error ? error : new Error(`${lastLines(log)}\n${String(error)}`)
    } finally {
      signal?.removeEventListener('abort', end)
      onLine = () => {}
      if (!gone) {
        const there = new Set((await ffmpeg.listDir('/')).map((node) => node.name))
        for (const name of new Set([...written, ...outputs])) if (there.has(name)) await ffmpeg.deleteFile(name)
      }
    }
  }

  return {
    kind: 'wasm',
    describe: async () => t('FfmpegBuiltIn'),
    prepare: async (onProgress, signal) => void (await ready(onProgress, signal)),
    run(job) {
      const done = queue.then(() => run(job))
      queue = done.catch(() => undefined)
      return done
    },
  }
}
