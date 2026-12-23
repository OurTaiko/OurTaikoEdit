// The page's only way to the computer: these questions to the main process, and nothing of
// Electron or Node. Runs sandboxed.

import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron'
import type { DesktopBridge } from '../src/platform/desktop/bridge'

function hearing<A extends unknown[]>(channel: string, hear: (...args: A) => void): () => void {
  const listener = (_event: IpcRendererEvent, ...args: unknown[]) => hear(...(args as A))
  ipcRenderer.on(channel, listener)
  return () => void ipcRenderer.removeListener(channel, listener)
}

const bridge: DesktopBridge = {
  readData: (name) => ipcRenderer.invoke('readData', name),
  writeData: (name, text) => ipcRenderer.invoke('writeData', name, text),
  defaultParent: () => ipcRenderer.invoke('defaultParent'),
  chooseParent: () => ipcRenderer.invoke('chooseParent'),
  createFolder: (name, parent) => ipcRenderer.invoke('createFolder', name, parent),
  pickFolder: () => ipcRenderer.invoke('pickFolder'),
  openFolder: (path, ask) => ipcRenderer.invoke('openFolder', path, ask),
  revealFolder: (path) => ipcRenderer.invoke('revealFolder', path),
  listFiles: (folder, deep) => ipcRenderer.invoke('listFiles', folder, deep),
  readFile: (folder, name) => ipcRenderer.invoke('readFile', folder, name),
  writeFile: (folder, name, data) => ipcRenderer.invoke('writeFile', folder, name, data),
  pickFiles: (options) => ipcRenderer.invoke('pickFiles', options),
  readPicked: (path) => ipcRenderer.invoke('readPicked', path),
  // The paths are read off the files here, so that the page cannot make one up.
  dropped: (files) => ipcRenderer.invoke('dropped', files.map((file) => webUtils.getPathForFile(file)).filter((path) => path !== '')),
  saveFile: (name, data) => ipcRenderer.invoke('saveFile', name, data),
  ffmpegStatus: () => ipcRenderer.invoke('ffmpegStatus'),
  ffmpegOffer: () => ipcRenderer.invoke('ffmpegOffer'),
  ffmpegDownload: () => ipcRenderer.invoke('ffmpegDownload'),
  ffmpegStopDownload: () => ipcRenderer.invoke('ffmpegStopDownload'),
  ffmpegChoose: () => ipcRenderer.invoke('ffmpegChoose'),
  ffmpegForget: () => ipcRenderer.invoke('ffmpegForget'),
  ffmpegRemove: () => ipcRenderer.invoke('ffmpegRemove'),
  ffmpegRun: (job) => ipcRenderer.invoke('ffmpegRun', job),
  ffmpegStop: (id) => ipcRenderer.invoke('ffmpegStop', id),
  onFfmpegLog: (hear) => hearing('ffmpegLog', hear),
  onFfmpegDownload: (hear) => hearing('ffmpegDownloading', hear),
  prefersMirror: () => ipcRenderer.invoke('prefersMirror'),
  openExternal: (url) => ipcRenderer.invoke('openExternal', url),
  takeOpened: () => ipcRenderer.invoke('takeOpened'),
  onOpen: (hear) => hearing('open', hear),
}

contextBridge.exposeInMainWorld('ourtaikoedit', bridge)
