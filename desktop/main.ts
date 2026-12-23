// The desktop app: one window with the web app in it, and the computer's side of what the page may
// ask (src/platform/desktop/bridge.ts).

import { stat } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { app, BrowserWindow, dialog, ipcMain, protocol, screen, session, shell, type OpenDialogOptions, type Rectangle } from 'electron'
import type { DesktopBridge, FfmpegJob, FileInfo, FolderInfo } from '../src/platform/desktop/bridge'
import { DataFolder, takeOver, writeWhole } from './data'
import { prefersMirror } from './distribution'
import { FfmpegRunner, FfmpegTools, tryOut } from './ffmpeg'
import { Folders, listFiles } from './folders'
import { setMenu } from './menu'
import { answer, Refusal } from './refusal'
import { ORIGIN, SCHEME, serve } from './scheme'
import { languageOf, sayIn, type Say } from './words'

const NAME = 'OurTaikoEdit'
const here = dirname(fileURLToPath(import.meta.url))
const pages = resolve(here, '../dist')
/** While developing, Vite's server may stand in for the build. */
const devPage = !app.isPackaged && /^http:\/\/127\.0\.0\.1:\d+\/$/.test(process.env.OURTAIKOEDIT_PAGE ?? '') ? process.env.OURTAIKOEDIT_PAGE! : null
const pageOrigin = devPage ? new URL(devPage).origin : ORIGIN

app.setName(NAME)
protocol.registerSchemesAsPrivileged([{ scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, codeCache: true } }])

// Beside the old app's files (settings.json, projects.json, tools/), unless told otherwise.
const ownFolder = join(app.getPath('appData'), NAME)
if (!app.commandLine.hasSwitch('user-data-dir')) app.setPath('userData', ownFolder)
const dataPath = app.getPath('userData')
// The browser's own (caches, storage) in a folder of its own, not among them.
app.setPath('sessionData', join(dataPath, 'browser'))

const data = new DataFolder(dataPath)
const tools = new FfmpegTools(dataPath)
const runner = new FfmpegRunner(app.getPath('temp'))
let window: BrowserWindow | null = null
let say: Say = sayIn('en')

/** A dialog on the window, where there is one. */
const choose = (options: OpenDialogOptions) => (window ? dialog.showOpenDialog(window, options) : dialog.showOpenDialog(options))

const folders = new Folders(data, join(app.getPath('documents'), NAME), async (path) => {
  const options = { type: 'question' as const, message: say('UseFolderTitle'), detail: path, buttons: [say('UseFolderYes'), say('UseFolderNo')], defaultId: 0, cancelId: 1 }
  const { response } = await (window ? dialog.showMessageBox(window, options) : dialog.showMessageBox(options))
  return response === 0
})

// ---- Opening from outside

const asked: { folder: FolderInfo; chart: string | null }[] = []

/** A project's folder or a chart, from the command line, the Finder or the menu. */
async function openPath(path: string): Promise<void> {
  const about = await stat(path).catch(() => null)
  if (!about) return
  const folder = about.isDirectory() ? path : /\.tja$/i.test(path) ? dirname(path) : null
  if (!folder) return
  await folders.allow(folder)
  asked.push({ folder: await folders.info(folder), chart: about.isDirectory() ? null : basename(path) })
  window?.webContents.send('open')
}

/** What a command line names: not its switches, nor the app itself while developing. */
const pathsOf = (argv: readonly string[], cwd: string) =>
  argv
    .slice(app.isPackaged ? 1 : 2)
    .filter((arg) => !arg.startsWith('-'))
    .map((arg) => resolve(cwd, arg))

const early: string[] = []
let started = false
const openLater = (path: string) => {
  if (started) void openPath(path)
  else early.push(path)
}

function bringUp(): void {
  if (!window) return
  if (window.isMinimized()) window.restore()
  window.show()
  window.focus()
}

app.on('open-file', (event, path) => {
  event.preventDefault()
  openLater(path)
  bringUp()
})
app.on('second-instance', (_event, argv, cwd) => {
  // Chromium puts switches of its own among them.
  for (const path of pathsOf(argv, cwd)) openLater(path)
  bringUp()
})

// ---- The window

type Placement = Partial<Rectangle> & { maximized?: boolean }

async function placement(): Promise<Placement> {
  const kept = ((await data.readOwn('window.json')) ?? (await data.settings()).window) as Placement | null | undefined
  const side = (value: unknown, least: number, usual: number) => (typeof value === 'number' && Number.isFinite(value) ? Math.max(least, Math.round(value)) : usual)
  const out: Placement = { width: side(kept?.width, 640, 1440), height: side(kept?.height, 480, 900), maximized: kept?.maximized === true }
  const { x, y } = kept ?? {}
  if (typeof x !== 'number' || typeof y !== 'number') return out
  // On a screen that is still there, with enough of its top to take hold of.
  const seen = screen.getAllDisplays().some(({ workArea: area }) => x + out.width! > area.x + 100 && x < area.x + area.width - 100 && y >= area.y - 10 && y < area.y + area.height - 50)
  return seen ? { ...out, x: Math.round(x), y: Math.round(y) } : out
}

async function openWindow(): Promise<void> {
  const { maximized, ...bounds } = await placement()
  const opened = new BrowserWindow({
    ...bounds,
    minWidth: 640,
    minHeight: 480,
    show: false,
    title: NAME,
    backgroundColor: '#1b1615',
    webPreferences: { preload: join(here, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false },
  })
  window = opened
  if (maximized) opened.maximize()
  opened.once('ready-to-show', () => opened.show())

  const page = opened.webContents
  // The page stays the page: a link goes to the person's browser, and only to the web.
  page.setWindowOpenHandler(({ url }) => {
    void openExternal(url).catch(() => undefined)
    return { action: 'deny' }
  })
  page.on('will-navigate', (event) => event.preventDefault())
  page.on('will-redirect', (event) => event.preventDefault())
  page.on('will-attach-webview', (event) => event.preventDefault())
  page.on('will-prevent-unload', (event) => {
    const go = dialog.showMessageBoxSync(opened, { type: 'warning', message: say('LeaveTitle'), detail: say('LeaveText'), buttons: [say('LeaveStay'), say('LeaveGo')], defaultId: 0, cancelId: 0 })
    if (go === 1) event.preventDefault()
  })
  page.on('render-process-gone', (_event, { reason }) => {
    // What was not saved is among the drafts: started again, the app offers it.
    if (reason !== 'clean-exit') page.reload()
  })

  let keeping: ReturnType<typeof setTimeout> | undefined
  const keep = () => {
    clearTimeout(keeping)
    if (opened.isDestroyed() || opened.isFullScreen()) return
    void data.writeOwn('window.json', { ...opened.getNormalBounds(), maximized: opened.isMaximized() } satisfies Placement)
  }
  const soon = () => {
    clearTimeout(keeping)
    keeping = setTimeout(keep, 500)
  }
  for (const event of ['resize', 'move', 'maximize', 'unmaximize'] as const) opened.on(event as 'resize', soon)
  opened.on('close', keep)
  opened.on('closed', () => {
    clearTimeout(keeping)
    window = null
  })
  await opened.loadURL(devPage ?? `${ORIGIN}/index.html`)
}

async function openExternal(address: string): Promise<void> {
  const url = URL.canParse(address) ? new URL(address) : null
  if (url?.protocol !== 'https:') throw new Refusal('FileMissing', address)
  await shell.openExternal(url.href)
}

/** The menu and the dialogs follow the settings' language. */
async function speak(): Promise<void> {
  say = sayIn(languageOf((await data.settings()).language, app.getPreferredSystemLanguages()))
  setMenu(
    say,
    () => window,
    () => void pickFolder().then((picked) => picked && openPath(picked.path)),
  )
}

// ---- What the page asks

async function pickFolder(): Promise<FolderInfo | null> {
  const { canceled, filePaths } = await choose({ properties: ['openDirectory', 'createDirectory'] })
  if (canceled || !filePaths[0]) return null
  await folders.allow(filePaths[0])
  return folders.info(filePaths[0])
}

const chosenFfmpeg = async (): Promise<string | null> => {
  const { ffmpeg } = await data.settings()
  return typeof ffmpeg === 'string' && ffmpeg.trim() !== '' ? ffmpeg.trim() : null
}

let downloading: AbortController | null = null

type Handlers = { [K in Exclude<keyof DesktopBridge, `on${string}` | 'dropped'>]: (...args: Parameters<DesktopBridge[K]>) => Promise<unknown> | unknown } & { dropped(paths: string[]): Promise<unknown> }

const handlers: Handlers = {
  readData: (name) => data.read(name),
  async writeData(name, text) {
    if (name !== 'settings.json') return data.write(name, text)
    // Which program is run is chosen in a dialog of the main process, not by the page.
    const { ffmpeg: _ffmpeg, ...settings } = JSON.parse(text) as Record<string, unknown>
    await data.write(name, JSON.stringify(settings))
    await speak()
  },
  defaultParent: () => folders.defaultParent,
  async chooseParent() {
    const { canceled, filePaths } = await choose({ properties: ['openDirectory', 'createDirectory'] })
    if (canceled || !filePaths[0]) return null
    await folders.allowParent(filePaths[0])
    return filePaths[0]
  },
  createFolder: (name, parent) => folders.create(name, parent),
  pickFolder,
  openFolder: (path, ask) => folders.open(path, ask),
  async revealFolder(path) {
    const failed = await shell.openPath(folders.check(path))
    if (failed) throw new Error(failed)
  },
  listFiles: (folder, deep) => listFiles(folders.check(folder), deep),
  readFile: (folder, name) => folders.read(folder, name),
  writeFile: (folder, name, bytes) => folders.write(folder, name, bytes),
  async pickFiles({ extensions, multiple, folder }) {
    const filters = extensions.length > 0 ? [{ name: say('FilesFitting'), extensions }, { name: say('FilesAll'), extensions: ['*'] }] : []
    const { canceled, filePaths } = await choose({ filters: folder ? [] : filters, properties: [folder ? 'openDirectory' : 'openFile', ...(multiple ? ['multiSelections' as const] : [])] })
    if (canceled || filePaths.length === 0) return null
    if (!folder) return Promise.all(filePaths.map((path) => folders.allowFile(path)))
    const files: FileInfo[] = []
    for (const path of filePaths) for (const name of await listFiles(path, true)) files.push(await folders.allowFile(join(path, name), `${basename(path)}/${name}`))
    return files
  },
  readPicked: (path) => folders.readPicked(path),
  async dropped(paths) {
    const out: { folders: FolderInfo[]; files: FileInfo[] } = { folders: [], files: [] }
    for (const path of paths.filter((each) => isAbsolute(each))) {
      if ((await stat(path)).isDirectory()) {
        await folders.allow(path)
        out.folders.push(await folders.info(path))
      } else out.files.push(await folders.allowFile(path))
    }
    return out
  },
  async saveFile(name, bytes) {
    const extension = /\.([A-Za-z0-9]+)$/.exec(name)?.[1]
    const options = { defaultPath: basename(name), filters: extension ? [{ name: extension.toUpperCase(), extensions: [extension] }] : [] }
    const { canceled, filePath } = await (window ? dialog.showSaveDialog(window, options) : dialog.showSaveDialog(options))
    if (canceled || !filePath) return false
    await writeWhole(filePath, bytes)
    return true
  },

  ffmpegStatus: async () => tools.status(await chosenFfmpeg()),
  ffmpegOffer: () => tools.offer(),
  async ffmpegDownload() {
    downloading?.abort()
    const own = (downloading = new AbortController())
    try {
      await tools.install((done, total) => window?.webContents.send('ffmpegDownloading', done, total), own.signal)
      // The one downloaded is the one used from now on.
      if (await chosenFfmpeg()) await data.changeSettings({ ffmpeg: null })
    } finally {
      if (downloading === own) downloading = null
    }
  },
  ffmpegStopDownload: () => downloading?.abort(),
  async ffmpegChoose() {
    const { canceled, filePaths } = await choose({ properties: ['openFile'] })
    if (canceled || !filePaths[0]) return false
    try {
      await tryOut(filePaths[0])
    } catch (error) {
      // One that cannot even be started is not one either.
      throw error instanceof Refusal ? error : new Refusal('FfmpegNotOne', filePaths[0])
    }
    await data.changeSettings({ ffmpeg: filePaths[0] })
    return true
  },
  ffmpegForget: () => data.changeSettings({ ffmpeg: null }),
  ffmpegRemove: () => tools.remove(),
  async ffmpegRun(job: FfmpegJob) {
    const { path } = await tools.status(await chosenFfmpeg())
    if (!path) throw new Refusal('FfmpegMissing')
    const inputs = job.inputs.map(({ name, file }) => ({ name, file: 'path' in file ? { path: folders.checkFile(file.path) } : file }))
    return runner.run(path, { ...job, inputs }, (lines) => window?.webContents.send('ffmpegLog', job.id, lines))
  },
  ffmpegStop: (id) => runner.stop(id),
  prefersMirror,
  openExternal,
  takeOpened: () => asked.splice(0),
}

for (const [channel, handle] of Object.entries(handlers) as [string, (...args: unknown[]) => unknown][]) {
  ipcMain.handle(channel, (event, ...args: unknown[]) => {
    // Only the app's own page, and only itself (no frame in it) is answered.
    const frame = event.senderFrame
    if (!frame || frame.parent || event.sender !== window?.webContents || !frame.url.startsWith(`${pageOrigin}/`)) throw new Error('Not allowed.')
    return answer(() => handle(...args))
  })
}

// ---- From start to end

app.on('window-all-closed', () => app.quit())
let ending = false
app.on('will-quit', (event) => {
  runner.stopAll()
  downloading?.abort()
  if (ending) return
  // What is being written is finished first.
  event.preventDefault()
  ending = true
  // In a turn of its own: Electron passes over a quit asked for while it is still calling this one
  // off, which it is when there was nothing to wait for, and the app would stay without a window.
  void data.settled().finally(() => setImmediate(() => app.quit()))
})

async function start(): Promise<void> {
  if (dataPath === ownFolder) {
    try {
      await takeOver(join(app.getPath('appData'), 'CharTaiko'), dataPath)
    } catch (error) {
      console.error('The files of CharTaiko could not be moved.', error)
    }
  }
  await folders.load()
  await app.whenReady()
  protocol.handle(SCHEME, (request) => serve(request, pages))
  // The clipboard is for the editor's own menu; nothing else is asked for.
  const allowed = ['clipboard-sanitized-write', 'clipboard-read', 'fullscreen']
  session.defaultSession.setPermissionRequestHandler((contents, permission, done) => done(contents === window?.webContents && allowed.includes(permission)))
  session.defaultSession.setPermissionCheckHandler((_contents, permission, origin) => new URL(origin).origin === new URL(pageOrigin).origin && allowed.includes(permission))
  await speak()
  for (const path of [...early.splice(0), ...pathsOf(process.argv, process.cwd())]) await openPath(path)
  started = true
  await openWindow()
}

if (app.requestSingleInstanceLock())
  start().catch((error: unknown) => {
    console.error(error)
    dialog.showErrorBox(NAME, error instanceof Error ? (error.stack ?? error.message) : String(error))
    app.exit(1)
  })
else app.quit()
