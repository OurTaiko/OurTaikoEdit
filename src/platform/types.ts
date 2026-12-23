// What the app asks of where it runs: the browser (src/platform/browser) or the desktop shell
// (src/platform/desktop, which talks to desktop/ over the preload's bridge). `platform()` in
// src/platform/index.ts gives the one in use. Nothing else in src/ touches files directly.

/** A project's folder. Names are plain file names in it (a chart may also name `sub/file.ogg`). */
export interface Folder {
  /** What it is found by again (projects.json): a path on the desktop, an id in the browser. */
  readonly id: string
  readonly name: string
  /** What a person is shown of where it is: the path, or null when it is kept in the browser. */
  readonly path: string | null
  /** False when its files can only be read (a picked folder without write permission). */
  readonly writable: boolean
  /** The files right in it; `deep`: those in folders below too, as `sub/file.ogg`. Not names that start with a dot. */
  list(deep?: boolean): Promise<string[]>
  /** Null when there is no such file. */
  read(name: string): Promise<Uint8Array | null>
  write(name: string, data: Uint8Array | string): Promise<void>
}

export type PickedFile = { name: string; /** On the desktop. */ path: string | null; bytes(): Promise<Uint8Array> }

export type FfmpegRun = {
  args: readonly string[]
  /** Files made readable to ffmpeg under these names (the args name them the same way). */
  inputs: readonly { name: string; file: PickedFile | Uint8Array }[]
  /** Files the args write. */
  outputs: readonly string[]
  /** A line of ffmpeg's log as it is written. */
  onLog?: (line: string) => void
  signal?: AbortSignal
  /** Resolves with whatever code it ends with: `ffmpeg -i` alone says what a file holds and fails. */
  anyCode?: boolean
}

/** Which ffmpeg program is used (the desktop). */
export type FfmpegStatus = {
  /** Null: none was found. */
  origin: 'chosen' | 'downloaded' | 'system' | null
  path: string | null
  /** Of the downloaded one, which is kept even while another is chosen; null when there is none. */
  downloaded: string | null
  /** Whether there is one to download for this computer. */
  downloadable: boolean
}

export interface Ffmpeg {
  /** `wasm` has no libx264 veryslow-class speed and only some encoders; see src/media/formats.ts. */
  readonly kind: 'wasm' | 'native'
  /** What it is and whether it can be used now ("ffmpeg 7.1 — /opt/homebrew/bin/ffmpeg"); null when there is none yet. */
  describe(): Promise<string | null>
  /** Makes it usable (downloads it where that is needed). Rejects when it cannot be. */
  prepare(onProgress?: (done: number, total: number) => void, signal?: AbortSignal): Promise<void>
  /** Runs once; resolves with the outputs' bytes. Rejects with the log's tail on failure, AbortError when stopped. */
  run(run: FfmpegRun): Promise<{ code: number; log: string; outputs: Map<string, Uint8Array> }>
  /** Where it is a program that can be changed for another; `prepare` downloads the app's own. */
  readonly tools?: {
    status(): Promise<FfmpegStatus>
    /** What can be downloaded: the first one, or one newer than the one there. Rejects when it cannot be asked. */
    offer(): Promise<{ version: string; size: number } | null>
    /** False when the person closed the chooser. */
    choose(): Promise<boolean>
    /** Back to the downloaded one, or the system's. */
    forget(): Promise<void>
    /** Deletes the downloaded one. */
    remove(): Promise<void>
  }
}

export interface Platform {
  readonly kind: 'browser' | 'desktop'
  /** The app's own small files (settings.json, projects.json, drafts). Null when there is none. */
  readData(name: string): Promise<string | null>
  writeData(name: string, text: string): Promise<void>
  folders: {
    /** The place new projects go to unless told otherwise, as shown to a person; null in the browser. */
    defaultParent(): Promise<string | null>
    /** Whether `create` can be told a parent (the desktop). */
    readonly canChooseParent: boolean
    chooseParent(): Promise<string | null>
    /** A new empty folder; rejects with an Error when one of that name is there and not empty. */
    create(name: string, parent: string | null): Promise<Folder>
    /** Whether folders of the computer can be opened (always on the desktop; Chromium in a browser). */
    readonly canPick: boolean
    /** Null when the person closed the chooser. */
    pick(): Promise<Folder | null>
    /**
     * One known by its id. Null when it is gone. `ask`: called from a click, so permission may be
     * asked for (rejects when it is refused); without it a folder may come whose files cannot be
     * read yet: reading rejects then.
     */
    open(id: string, ask: boolean): Promise<Folder | null>
    /** Deletes a folder this app keeps itself (the browser's own storage); nothing for others. */
    discard(id: string): Promise<void>
    /** Whether `discard` really deletes this one. */
    isOwn(id: string): boolean
    /** Shows it in Finder/Explorer; absent where that means nothing. */
    reveal?(id: string): Promise<void>
  }
  /** Null when closed. `accept` as an <input accept>. */
  pickFiles(options: {
    accept: string
    multiple?: boolean
    /** A folder with all in it, its files named `folder/sub/file.ogg`: where `folders.canPick` is false. */
    folder?: boolean
  }): Promise<PickedFile[] | null>
  /** What was dropped on the page: folders to open where they are, and files (of folders that cannot be, named as with `folder` above). Call it in the drop event. */
  readDrop(drop: DataTransfer): Promise<{ folders: Folder[]; files: PickedFile[] }>
  /** Hands the person a file: a save dialog, or a download. False when they called it off. */
  saveFile(name: string, data: Blob): Promise<boolean>
  /** Called when the window or page is about to go; `true` means there is unsaved work. */
  onLeave(unsaved: () => boolean): () => void
  /**
   * Told of folders and charts opened from outside (the command line, the Finder; the desktop),
   * at once of one the app was started with. `chart`: the file in it that was meant. Returns what
   * ends it.
   */
  onOpen?(open: (folder: Folder, chart: string | null) => void): () => void
  readonly ffmpeg: Ffmpeg
  /** Whether OurTaiko's published files are to be read from the mirror first (distribution.ts). Rejects when that cannot be told now. */
  prefersMirror(): Promise<boolean>
  openExternal(url: string): void
}
