// What the converter's window works on: the files with what ffmpeg says of them, one set of
// choices for all of them, and the run. The view only shows it.

import { createStore, type StoreApi } from 'zustand/vanilla'
import { t } from '@/i18n'
import type { Folder, PickedFile, Platform } from '@/platform'
import { convertArguments, DEFAULTS, defaultPreset, findFormat, outputName, WHOLE, type Options, type Trim } from './formats'
import { mediaInfo, type MediaInfo } from './info'
import { progressOf } from './log'

export type Item = {
  id: number
  file: PickedFile
  info: MediaInfo | null
  status: 'reading' | 'ready' | 'unreadable' | 'waiting' | 'running' | 'done' | 'failed' | 'cancelled'
  /** 0 to 1. */
  progress: number
  error: string | null
  /** The name of what was made. */
  output: string | null
  trim: Trim
}

export type Engine =
  | { state: 'checking' | 'ready' }
  /** No ffmpeg program: one must be downloaded or chosen. */
  | { state: 'missing'; error: string | null }
  | { state: 'loading'; done: number; total: number }

export type SessionState = {
  items: readonly Item[]
  selected: number | null
  options: Options
  engine: Engine
  /** What describes the ffmpeg in use. */
  ffmpeg: string
  /** Where the files go when it was chosen; null: each is handed to the person. */
  folder: Folder | null
  /** Which of how many is converted now. */
  running: { index: number; count: number } | null
  /** How the last run went. */
  ended: { done: number; failed: number; stopped: boolean } | null
}

export type SessionOptions = {
  platform: Platform
  format: string
  onFormat: (id: string) => void
  onMade?: (name: string, data: Uint8Array) => void | Promise<void>
  /** Whether a file that is there may be replaced. */
  mayReplace: (name: string) => Promise<boolean>
}

export interface Session extends StoreApi<SessionState> {
  add(files: readonly PickedFile[]): void
  remove(id: number): void
  clear(): void
  select(id: number): void
  /** Changes the choices; another format or encoder starts from its own defaults. */
  choose(change: Partial<Options>): void
  trim(id: number, trim: Trim): void
  setFolder(folder: Folder | null): void
  /** Looks for ffmpeg again (another was chosen). */
  look(): Promise<void>
  /** Downloads the app's own ffmpeg. */
  download(): Promise<void>
  stopDownload(): void
  start(): Promise<void>
  stop(): void
  dispose(): void
}

export const reason = (error: unknown): string => (error instanceof Error ? error.message : String(error))
const isStop = (error: unknown) => error instanceof DOMException && error.name === 'AbortError'

/** The name ffmpeg knows an input by: plain, with the extension that some formats are told by. */
export const inputName = (file: PickedFile): string => `input${/\.[a-z0-9]{1,8}$/i.exec(file.name)?.[0].toLowerCase() ?? ''}`

export const canConvert = (item: Item): boolean => item.info !== null && item.status !== 'unreadable'

export function createSession({ platform, format, onFormat, onMade, mayReplace }: SessionOptions): Session {
  const { ffmpeg } = platform
  const store = createStore<SessionState>()(() => ({
    items: [],
    selected: null,
    options: { ...DEFAULTS, format: findFormat(ffmpeg.kind, format).id, preset: defaultPreset(ffmpeg.kind) },
    engine: { state: 'checking' },
    ffmpeg: '',
    folder: null,
    running: null,
    ended: null,
  }))
  const { getState, setState } = store
  const ending = new AbortController()
  let ids = 0
  let run: AbortController | null = null
  let loading: AbortController | null = null

  const change = (id: number, by: Partial<Item>) => setState(({ items }) => ({ items: items.map((item) => (item.id === id ? { ...item, ...by } : item)) }))

  async function probe({ id, file }: Item): Promise<void> {
    try {
      const { log } = await ffmpeg.run({
        args: ['-hide_banner', '-nostdin', '-i', inputName(file)],
        inputs: [{ name: inputName(file), file }],
        outputs: [],
        anyCode: true,
        signal: ffmpeg.kind === 'native' ? ending.signal : undefined,
      })
      const info = mediaInfo(log)
      if (info.audio.length === 0 && !info.video) return change(id, { status: 'unreadable', error: t('TranscodeNothingInside') })
      change(id, { info, status: 'ready' })
      const { items, options } = getState()
      // A picture was chosen the last time; a song alone has none.
      if (items.length === 1 && !info.video && findFormat(ffmpeg.kind, options.format).isVideo) session.choose({ format: 'ogg' })
    } catch (error) {
      if (!isStop(error)) change(id, { status: 'unreadable', error: reason(error) })
    }
  }

  const probeAll = () => {
    for (const item of getState().items) if (item.status === 'reading') void probe(item)
  }

  async function ready(): Promise<void> {
    setState({ ffmpeg: (await ffmpeg.describe()) ?? '', engine: { state: 'ready' } })
    probeAll()
  }

  async function prepare(): Promise<void> {
    if (loading) return
    loading = new AbortController()
    setState({ engine: { state: 'loading', done: 0, total: 0 } })
    try {
      await ffmpeg.prepare((done, total) => setState({ engine: { state: 'loading', done, total } }), loading.signal)
      await ready()
    } catch (error) {
      setState({ engine: { state: 'missing', error: isStop(error) ? null : t('FfmpegDownloadFailed', reason(error)) } })
    } finally {
      loading = null
    }
  }

  /** The files' bytes to where they go. False when the person called it off. */
  async function deliver(name: string, data: Uint8Array): Promise<boolean> {
    const { folder } = getState()
    if (onMade) await onMade(name, data)
    else if (folder) await folder.write(name, data)
    else return platform.saveFile(name, new Blob([data as Uint8Array<ArrayBuffer>]))
    return true
  }

  async function convert(id: number, taken: Set<string>, signal: AbortSignal): Promise<Item['status']> {
    const { items, options, folder } = getState()
    const { file, info, trim } = items.find((item) => item.id === id)!
    const target = findFormat(ffmpeg.kind, options.format)
    const name = outputName(file.name, target, taken)
    taken.add(name)
    if (!onMade && folder && (await folder.list()).some((there) => there.toLowerCase() === name.toLowerCase()) && !(await mayReplace(name))) return 'cancelled'
    change(id, { status: 'running' })
    const length = (trim.end ?? info!.duration ?? 0) - trim.start
    const input = inputName(file)
    const output = `output.${target.extension}`
    const { outputs } = await ffmpeg.run({
      args: convertArguments(ffmpeg.kind, info!, options, trim, input, output),
      inputs: [{ name: input, file }],
      outputs: [output],
      signal,
      onLog(line) {
        const time = progressOf(line)
        if (time !== null && length > 0) change(id, { progress: Math.min(1, time / length) })
      },
    })
    if (!(await deliver(name, outputs.get(output)!))) return 'cancelled'
    change(id, { output: name })
    return 'done'
  }

  const session: Session = {
    ...store,
    add(files) {
      const known = new Set(getState().items.map((item) => item.file.path))
      const items = files
        .filter((file) => file.path === null || !known.has(file.path))
        .map((file): Item => ({ id: ++ids, file, info: null, status: 'reading', progress: 0, error: null, output: null, trim: WHOLE }))
      if (items.length === 0) return
      setState((state) => ({ items: [...state.items, ...items], selected: state.selected ?? items[0].id }))
      const { engine } = getState()
      if (engine.state === 'ready') probeAll()
      // A browser's ffmpeg is large: it is only fetched for files that are there.
      else if (ffmpeg.kind === 'wasm') void prepare()
    },
    remove(id) {
      const { items, selected } = getState()
      const index = items.findIndex((item) => item.id === id)
      if (index < 0 || items[index].status === 'running') return
      const left = items.filter((item) => item.id !== id)
      setState({ items: left, selected: selected === id ? (left[Math.min(index, left.length - 1)]?.id ?? null) : selected })
    },
    clear() {
      if (!getState().running) setState({ items: [], selected: null, ended: null })
    },
    select: (selected) => setState({ selected }),
    choose(by) {
      const reset: Partial<Options> = {}
      if (by.format !== undefined) Object.assign(reset, { audioCodec: 'auto', videoCodec: 'auto' })
      if (by.format !== undefined || by.audioCodec !== undefined) Object.assign(reset, { vbr: null, bitrate: null, quality: null })
      if (by.format !== undefined || by.videoCodec !== undefined) reset.crf = null
      setState(({ options }) => ({ options: { ...options, ...reset, ...by } }))
      if (by.format !== undefined) onFormat(by.format)
    },
    trim: (id, trim) => change(id, { trim }),
    setFolder: (folder) => setState({ folder }),
    async look() {
      if (ffmpeg.kind === 'wasm') return
      setState({ engine: { state: 'checking' } })
      if ((await ffmpeg.describe()) === null) setState({ engine: { state: 'missing', error: null }, ffmpeg: '' })
      else await ready()
    },
    download: prepare,
    stopDownload: () => loading?.abort(),
    async start() {
      const todo = getState().items.filter(canConvert)
      if (run || todo.length === 0 || getState().engine.state !== 'ready') return
      run = new AbortController()
      const { signal } = run
      const taken = new Set<string>()
      let done = 0
      let failed = 0
      for (const { id } of todo) change(id, { status: 'waiting', progress: 0, error: null, output: null })
      for (const [index, { id }] of todo.entries()) {
        if (signal.aborted) {
          change(id, { status: 'cancelled' })
          continue
        }
        setState({ running: { index, count: todo.length } })
        try {
          const status = await convert(id, taken, signal)
          change(id, { status })
          if (status === 'done') done++
        } catch (error) {
          if (isStop(error)) change(id, { status: 'cancelled' })
          else {
            change(id, { status: 'failed', error: reason(error) })
            failed++
          }
        }
      }
      run = null
      setState({ running: null, ended: { done, failed, stopped: signal.aborted } })
    },
    stop: () => run?.abort(),
    dispose() {
      run?.abort()
      loading?.abort()
      ending.abort()
    },
  }
  return session
}
