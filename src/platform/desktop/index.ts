import { t } from '@/i18n'
import type { Ffmpeg, Folder, PickedFile, Platform } from '../types'
import type { Answer, DesktopBridge, FileInfo, FolderInfo } from './bridge'

/** The answer's value, or its error as one of the page's. */
async function value<T>(asked: Promise<Answer<T>>): Promise<T> {
  const answer = await asked
  if (answer.ok) return answer.value
  if (answer.stopped) throw new DOMException('Stopped.', 'AbortError')
  throw new Error(answer.key ? t(answer.key, ...(answer.args ?? [])) : answer.message)
}

/**
 * The app's content policy has no eval, which Pixi writes its shaders' glue with unless this part
 * of it is there first. Nothing is drawn before a chart's file was read, so that waits for it; the
 * web version, which has no such policy, does without.
 */
let drawing: Promise<unknown> | null = null
const drawingWithoutEval = () => (drawing ??= import('pixi.js/unsafe-eval'))

function folderOf(bridge: DesktopBridge, { path, name, writable, allowed }: FolderInfo): Folder {
  const ask = () => {
    // Known to be asked for by its name (the list shows such a project locked).
    if (!allowed) throw new DOMException(t('FolderNotAllowed', name), 'NotAllowedError')
  }
  return {
    id: path,
    name,
    path,
    writable,
    async list(deep = false) {
      ask()
      return value(bridge.listFiles(path, deep))
    },
    async read(file) {
      ask()
      const [data] = await Promise.all([value(bridge.readFile(path, file)), drawingWithoutEval()])
      return data
    },
    async write(file, data) {
      ask()
      await value(bridge.writeFile(path, file, data))
    },
  }
}

const fileOf = (bridge: DesktopBridge, { path, name }: FileInfo): PickedFile => ({ name, path, bytes: () => value(bridge.readPicked(path)) })

/** The extensions of an <input accept>; its kinds (`audio/*`) say nothing to a file dialog. */
export const extensionsOf = (accept: string): string[] =>
  accept
    .split(',')
    .map((each) => each.trim())
    .filter((each) => each.startsWith('.'))
    .map((each) => each.slice(1).toLowerCase())

function nativeFfmpeg(bridge: DesktopBridge): Ffmpeg {
  let jobs = 0
  const status = () => value(bridge.ffmpegStatus())
  return {
    kind: 'native',
    async describe() {
      const { origin, path, downloaded } = await status()
      if (origin === null) return null
      if (origin === 'downloaded') return t('FfmpegDownloaded', downloaded ?? '')
      return t(origin === 'chosen' ? 'FfmpegChosen' : 'FfmpegSystem', path ?? '')
    },
    async prepare(onProgress, signal) {
      signal?.throwIfAborted()
      const quiet = bridge.onFfmpegDownload((done, total) => onProgress?.(done, total))
      const stop = () => void bridge.ffmpegStopDownload()
      signal?.addEventListener('abort', stop, { once: true })
      try {
        await value(bridge.ffmpegDownload())
      } finally {
        signal?.removeEventListener('abort', stop)
        quiet()
      }
    },
    async run({ args, inputs, outputs, onLog, signal, anyCode = false }) {
      signal?.throwIfAborted()
      const id = ++jobs
      const quiet = bridge.onFfmpegLog((of, lines) => {
        if (of === id) for (const line of lines) onLog?.(line)
      })
      const stop = () => void bridge.ffmpegStop(id)
      signal?.addEventListener('abort', stop, { once: true })
      try {
        const files = await Promise.all(
          inputs.map(async ({ name, file }) => ({
            name,
            file: file instanceof Uint8Array ? { data: file } : file.path === null ? { data: await file.bytes() } : { path: file.path },
          })),
        )
        signal?.throwIfAborted()
        const result = await value(bridge.ffmpegRun({ id, args: [...args], inputs: files, outputs: [...outputs], anyCode }))
        return { code: result.code, log: result.log, outputs: new Map(result.outputs) }
      } finally {
        signal?.removeEventListener('abort', stop)
        quiet()
      }
    },
    tools: {
      status,
      offer: () => value(bridge.ffmpegOffer()),
      choose: () => value(bridge.ffmpegChoose()),
      forget: () => value(bridge.ffmpegForget()),
      remove: () => value(bridge.ffmpegRemove()),
    },
  }
}

export function desktopPlatform(bridge: DesktopBridge = window.ourtaikoedit!): Platform {
  const folder = (info: FolderInfo) => folderOf(bridge, info)
  return {
    kind: 'desktop',
    readData: (name) => value(bridge.readData(name)),
    writeData: (name, text) => value(bridge.writeData(name, text)),
    folders: {
      defaultParent: () => value(bridge.defaultParent()),
      canChooseParent: true,
      chooseParent: () => value(bridge.chooseParent()),
      create: async (name, parent) => folder(await value(bridge.createFolder(name, parent))),
      canPick: true,
      async pick() {
        const picked = await value(bridge.pickFolder())
        return picked && folder(picked)
      },
      async open(id, ask) {
        const found = await value(bridge.openFolder(id, ask))
        return found && folder(found)
      },
      // The person's own folders: none is the app's to delete.
      discard: async () => {},
      isOwn: () => false,
      reveal: (id) => value(bridge.revealFolder(id)),
    },
    async pickFiles({ accept, multiple = false, folder: whole = false }) {
      const files = await value(bridge.pickFiles({ extensions: extensionsOf(accept), multiple, folder: whole }))
      return files && files.map((file) => fileOf(bridge, file))
    },
    async readDrop(drop) {
      const { folders, files } = await value(bridge.dropped([...drop.files]))
      return { folders: folders.map(folder), files: files.map((file) => fileOf(bridge, file)) }
    },
    saveFile: async (name, data) => value(bridge.saveFile(name, new Uint8Array(await data.arrayBuffer()))),
    onLeave(unsaved) {
      // The main process asks when the page does not want to go (will-prevent-unload).
      const ask = (event: BeforeUnloadEvent) => {
        if (unsaved()) event.preventDefault()
      }
      addEventListener('beforeunload', ask)
      return () => removeEventListener('beforeunload', ask)
    },
    onOpen(open) {
      const take = async () => {
        for (const opened of await value(bridge.takeOpened())) open(folder(opened.folder), opened.chart)
      }
      void take()
      return bridge.onOpen(() => void take())
    },
    ffmpeg: nativeFfmpeg(bridge),
    prefersMirror: () => value(bridge.prefersMirror()),
    openExternal: (url) => void bridge.openExternal(url),
  }
}
