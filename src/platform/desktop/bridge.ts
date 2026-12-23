// What the preload script (desktop/preload.ts) puts on the page as `window.ourtaikoedit`, and all
// the page can ask of the computer. The main process (desktop/) checks every path it is handed:
// it must lie in a folder the person chose or the app made.

import type { FfmpegStatus } from '../types'

/** What the main process answers: errors cross as data, their words chosen by the page. */
export type Answer<T> = { ok: true; value: T } | { ok: false; stopped: boolean; message: string; /** The word and its values, where there is one. */ key?: string; args?: string[] }

/** `allowed` false: it is there, but the person has not opened it here yet, so nothing in it can be read. */
export type FolderInfo = { path: string; name: string; writable: boolean; allowed: boolean }
export type FileInfo = { path: string; name: string }

export type FfmpegJob = {
  id: number
  args: string[]
  inputs: { name: string; file: { path: string } | { data: Uint8Array } }[]
  outputs: string[]
  anyCode: boolean
}
export type FfmpegResult = { code: number; log: string; outputs: [name: string, data: Uint8Array][] }

export interface DesktopBridge {
  readData(name: string): Promise<Answer<string | null>>
  writeData(name: string, text: string): Promise<Answer<void>>

  defaultParent(): Promise<Answer<string>>
  chooseParent(): Promise<Answer<string | null>>
  createFolder(name: string, parent: string | null): Promise<Answer<FolderInfo>>
  pickFolder(): Promise<Answer<FolderInfo | null>>
  /** `ask`: the person may be asked whether this folder may be used. */
  openFolder(path: string, ask: boolean): Promise<Answer<FolderInfo | null>>
  revealFolder(path: string): Promise<Answer<void>>
  listFiles(folder: string, deep: boolean): Promise<Answer<string[]>>
  readFile(folder: string, name: string): Promise<Answer<Uint8Array | null>>
  writeFile(folder: string, name: string, data: Uint8Array | string): Promise<Answer<void>>

  /** `extensions`: without the dot; none: every file. `folder`: a folder with all in it. */
  pickFiles(options: { extensions: string[]; multiple: boolean; folder: boolean }): Promise<Answer<FileInfo[] | null>>
  /** A file picked or dropped. */
  readPicked(path: string): Promise<Answer<Uint8Array>>
  /** The files of a drop, as the page got them: only real ones have a path. */
  dropped(files: File[]): Promise<Answer<{ folders: FolderInfo[]; files: FileInfo[] }>>
  saveFile(name: string, data: Uint8Array): Promise<Answer<boolean>>

  ffmpegStatus(): Promise<Answer<FfmpegStatus>>
  ffmpegOffer(): Promise<Answer<{ version: string; size: number } | null>>
  ffmpegDownload(): Promise<Answer<void>>
  ffmpegStopDownload(): Promise<Answer<void>>
  ffmpegChoose(): Promise<Answer<boolean>>
  ffmpegForget(): Promise<Answer<void>>
  ffmpegRemove(): Promise<Answer<void>>
  ffmpegRun(job: FfmpegJob): Promise<Answer<FfmpegResult>>
  ffmpegStop(id: number): Promise<Answer<void>>
  onFfmpegLog(hear: (id: number, lines: string[]) => void): () => void
  onFfmpegDownload(hear: (done: number, total: number) => void): () => void

  prefersMirror(): Promise<Answer<boolean>>
  openExternal(url: string): Promise<Answer<void>>
  /** What the app was asked to open and nobody has taken yet; `onOpen` says that there is something. */
  takeOpened(): Promise<Answer<{ folder: FolderInfo; chart: string | null }[]>>
  onOpen(hear: () => void): () => void
}

declare global {
  interface Window {
    /** Only in the desktop app. */
    readonly ourtaikoedit?: DesktopBridge
  }
}
