// The projects the app tracks (the old ProjectRegistry.cs and ChartProject.cs): a project is a
// folder with an ourtaikoedit.json naming its chart type and chart file; the chart's audio and
// anything else it uses sit beside it. projects.json lists the folders.

import { plural, t } from '@/i18n'
import { platform, type Folder, type PickedFile } from '@/platform'
import { useSettings } from '@/store/settings'
import { readText } from './encoding'

export const PROJECT_FILE = 'ourtaikoedit.json'
/** The file's name before the app was renamed from CharTaiko (2026-11-11); written anew on first open. */
export const LEGACY_PROJECT_FILE = 'chartaiko.json'
const LIST = 'projects.json'

export type ProjectFile = {
  name: string
  /** A chart language's id. */
  chartType: string
  /** In the folder. */
  chart: string
  created: string
  /** The editor's last block, so the project opens where it was left. */
  lastBlock: number
}

export type Project = { folder: Folder; file: ProjectFile }

/** What the list last knew of a project: shown at once, and when its folder cannot be read. */
export type Seen = {
  name: string
  title: string
  chartType: string
  chart: string
  blocks: { course: string; name: string }[]
}

export type Tracked = { folder: string; lastOpened: string | null; seen?: Seen }

/** The chart types there are. */
export const CHART_TYPES = [{ id: 'tja', name: 'TJA', extension: '.tja' }] as const
export const chartType = (id: string) => CHART_TYPES.find((type) => type.id === id)
const isChart = (name: string) => CHART_TYPES.some((type) => name.toLowerCase().endsWith(type.extension))
export const AUDIO = '.ogg,.mp3,.wav,.flac,.opus,.m4a'

const base = (name: string) => name.slice(name.lastIndexOf('/') + 1)
const stem = (name: string) => base(name).replace(/\.[^.]*$/, '')

/** A name for a file or folder on every system. */
export function safeName(name: string): string {
  const safe = name
    .trim()
    .replace(/[\u0000-\u001f<>:"/\\|?*]/g, '_')
    // Windows drops these at the end, and a dot at the start hides it elsewhere.
    .replace(/^\.+|[. ]+$/g, '')
  return safe === '' ? 'Untitled' : safe
}

// ---- The list

export function parseList(text: string | null): Tracked[] {
  if (text === null || text.trim() === '') return []
  const list = JSON.parse(text) as unknown
  if (!Array.isArray(list)) throw new Error(`${LIST} is not a list.`)
  return (list as Partial<Tracked>[]).flatMap((entry) =>
    typeof entry?.folder === 'string'
      ? [{ folder: entry.folder, lastOpened: typeof entry.lastOpened === 'string' ? entry.lastOpened : null, ...(entry.seen ? { seen: entry.seen } : {}) }]
      : [],
  )
}

/** Most recently opened first. */
export async function trackedProjects(): Promise<Tracked[]> {
  const at = (entry: Tracked) => (entry.lastOpened ? Date.parse(entry.lastOpened) || 0 : 0)
  return parseList(await platform().readData(LIST)).sort((a, b) => at(b) - at(a))
}

let changing: Promise<unknown> = Promise.resolve()

/** Changes the list, one change after another. */
function changeList(change: (list: Tracked[]) => Tracked[]): Promise<void> {
  const run = changing.then(async () => {
    const list = change(parseList(await platform().readData(LIST)))
    await platform().writeData(LIST, JSON.stringify(list, null, 2))
  })
  changing = run.catch(() => undefined)
  return run
}

const with_ = (list: Tracked[], folder: string, change: Partial<Tracked>): Tracked[] =>
  list.some((entry) => entry.folder === folder)
    ? list.map((entry) => (entry.folder === folder ? { ...entry, ...change } : entry))
    : [...list, { folder, lastOpened: null, ...change }]

export const track = (folder: string) => changeList((list) => with_(list, folder, {}))
export const markOpened = (folder: string) => changeList((list) => with_(list, folder, { lastOpened: new Date().toISOString() }))
export const untrack = (folder: string) => changeList((list) => list.filter((entry) => entry.folder !== folder))
/** Only for what is still on the list: it may have been taken off meanwhile. */
export const remember = (seen: ReadonlyMap<string, Seen>) =>
  changeList((list) => list.map((entry) => (seen.has(entry.folder) ? { ...entry, seen: seen.get(entry.folder)! } : entry)))

// ---- A project's folder

export function parseProject(json: string, folderName: string): ProjectFile {
  const read = JSON.parse(json) as Partial<Record<keyof ProjectFile, unknown>> | null
  if (read === null || typeof read !== 'object' || typeof read.chart !== 'string' || read.chart === '') throw new Error(t('ProjectUnreadable'))
  return {
    name: typeof read.name === 'string' && read.name !== '' ? read.name : folderName,
    chartType: typeof read.chartType === 'string' ? read.chartType : 'tja',
    chart: read.chart,
    created: typeof read.created === 'string' ? read.created : new Date().toISOString(),
    lastBlock: Number.isInteger(read.lastBlock) ? (read.lastBlock as number) : 0,
  }
}

export const writeProject = ({ folder, file }: Project) => folder.write(PROJECT_FILE, JSON.stringify(file, null, 2))

async function readProject(folder: Folder): Promise<ProjectFile | null> {
  const written = await folder.read(PROJECT_FILE)
  const read = written ?? (await folder.read(LEGACY_PROJECT_FILE))
  if (!read) return null
  let file: ProjectFile
  try {
    file = parseProject(readText(read).text, folder.name)
  } catch (error) {
    throw new Error(`${t('ProjectUnreadable')} (${written ? PROJECT_FILE : LEGACY_PROJECT_FILE})`, { cause: error })
  }
  if (!written && folder.writable) await writeProject({ folder, file })
  return file
}

/**
 * A folder as a project: by its ourtaikoedit.json or, without one, by its chart; with several of
 * them `choose` says which (null: called off). `chart`: the one that was asked for.
 */
export async function openFolder(folder: Folder, choose: (charts: string[]) => Promise<string | null>, chart?: string): Promise<Project | null> {
  let file = await readProject(folder)
  if (file && chart && file.chart !== chart) {
    file = { ...file, chart, lastBlock: 0 }
    if (folder.writable) await writeProject({ folder, file })
  }
  if (!file) {
    const charts = (await folder.list()).filter(isChart)
    if (charts.length === 0) throw new Error(t('NoChartFile'))
    const known = (await trackedProjects()).find((entry) => entry.folder === folder.id)?.seen?.chart
    const chosen = chart ?? (charts.length === 1 ? charts[0] : !folder.writable && known && charts.includes(known) ? known : await choose(charts))
    if (chosen === null) return null
    const type = CHART_TYPES.find((one) => chosen.toLowerCase().endsWith(one.extension))
    if (!type) throw new Error(t('NoChartFile'))
    file = { name: charts.length === 1 ? folder.name : stem(chosen), chartType: type.id, chart: chosen, created: new Date().toISOString(), lastBlock: 0 }
    if (folder.writable) await writeProject({ folder, file })
  }
  await track(folder.id)
  return { folder, file }
}

/** Where new projects go: the settings' folder, else the platform's own choice. */
export async function projectsParent(): Promise<string | null> {
  if (!platform().folders.canChooseParent) return null
  return useSettings.getState().projectsFolder ?? (await platform().folders.defaultParent())
}

/** Undoes a folder that could not be filled, where it is the app's own. */
async function filling(folder: Folder, fill: () => Promise<void>): Promise<void> {
  try {
    await fill()
  } catch (error) {
    await platform().folders.discard(folder.id)
    throw error
  }
}

export type NewProject = { name: string; parent: string | null; chartType: string; audio: PickedFile | null; chartText: (audio: string | null) => string }

/** A new folder with the chart and a copy of the audio. */
export async function createProject(request: NewProject): Promise<Project> {
  const type = chartType(request.chartType)
  if (!type) throw new Error(t('UnknownChartType', request.chartType))
  const folder = await platform().folders.create(safeName(request.name), request.parent)
  const audio = request.audio ? base(request.audio.name) : null
  const file: ProjectFile = { name: request.name, chartType: type.id, chart: safeName(request.name) + type.extension, created: new Date().toISOString(), lastBlock: 0 }
  await filling(folder, async () => {
    if (request.audio && audio) await folder.write(audio, await request.audio.bytes())
    await folder.write(file.chart, request.chartText(audio))
    await writeProject({ folder, file })
  })
  await track(folder.id)
  return { folder, file }
}

// ---- Files brought in

export type Bundle = { name: string; files: { name: string; bytes: () => Promise<Uint8Array> }[] }

const isProjectFile = (name: string) => [PROJECT_FILE, LEGACY_PROJECT_FILE].includes(base(name).toLowerCase())
const folderOf = (name: string) => name.slice(0, Math.max(0, name.lastIndexOf('/')))
const isUnder = (folder: string, root: string) => root === '' || folder === root || folder.startsWith(root + '/')

/** The projects in files named `folder/sub/file.ogg`: every folder with a project file, and of the others the outermost that hold a chart. */
export function projectsAmong(files: Bundle['files'], name: string): Bundle[] {
  const roots = [...new Set(files.filter((file) => isProjectFile(file.name)).map((file) => folderOf(file.name)))]
  const others = [...new Set(files.filter((file) => isChart(file.name)).map((file) => folderOf(file.name)))]
    .filter((folder) => !roots.some((root) => isUnder(folder, root)))
    .sort((a, b) => a.length - b.length)
  for (const folder of others) if (!roots.some((root) => isUnder(folder, root))) roots.push(folder)
  return roots.map((root) => ({
    name: root === '' ? name : base(root),
    files: files.flatMap((file) =>
      // A project in a project's folder is its own.
      isUnder(folderOf(file.name), root) && !roots.some((inner) => inner !== root && isUnder(inner, root) && isUnder(folderOf(file.name), inner))
        ? [{ name: root === '' ? file.name : file.name.slice(root.length + 1), bytes: file.bytes }]
        : [],
    ),
  }))
}

/** Loose charts, each with the files it goes with: all of them for a single one, else those its text names. */
export async function looseProjects(files: Bundle['files']): Promise<Bundle[]> {
  const charts = files.filter((file) => isChart(file.name))
  const others = files.filter((file) => !isChart(file.name))
  if (charts.length === 1) return [{ name: stem(charts[0].name), files }]
  return Promise.all(
    charts.map(async (chart) => {
      const text = readText(await chart.bytes()).text.toLowerCase()
      return { name: stem(chart.name), files: [chart, ...others.filter((file) => text.includes(file.name.toLowerCase()))] }
    }),
  )
}

async function unzip(zip: PickedFile): Promise<Bundle[]> {
  const { default: JSZip } = await import('jszip')
  let read
  try {
    // Zips made in Japan often have Shift-JIS names without saying so.
    read = await JSZip.loadAsync(await zip.bytes(), { decodeFileName: (bytes) => readText(bytes as Uint8Array).text })
  } catch (error) {
    throw new Error(t('ZipUnreadable', zip.name), { cause: error })
  }
  const files = Object.values(read.files)
    .filter((entry) => !entry.dir && !entry.name.split('/').some((part) => part.startsWith('.') || part === '__MACOSX'))
    .map((entry) => ({ name: entry.name, bytes: () => entry.async('uint8array') }))
  const found = projectsAmong(files, stem(zip.name))
  if (found.length === 0) throw new Error(t('ZipNoChart', zip.name))
  return found
}

/** A new folder of the name, or of the name with a number when there is one already. */
async function createFree(name: string, parent: string | null): Promise<Folder> {
  let failed: unknown
  for (let n = 1; n <= 50; n++) {
    try {
      return await platform().folders.create(safeName(n === 1 ? name : `${name} (${n})`), parent)
    } catch (error) {
      failed ??= error
    }
  }
  throw failed
}

/** Copies them in as projects. Gives those opened, in the files' order. */
export async function importBundles(bundles: readonly Bundle[], choose: (name: string, charts: string[]) => Promise<string | null>): Promise<Project[]> {
  const parent = await projectsParent()
  const made: Project[] = []
  for (const bundle of bundles) {
    // Asked before anything is written.
    let chart: string | undefined
    const charts = bundle.files.map((file) => file.name).filter((name) => isChart(name) && !name.includes('/'))
    if (charts.length > 1 && !bundle.files.some((file) => !file.name.includes('/') && isProjectFile(file.name))) {
      const chosen = await choose(bundle.name, charts)
      if (chosen === null) continue
      chart = chosen
    }
    const folder = await createFree(bundle.name, parent)
    await filling(folder, async () => {
      for (const file of bundle.files) await folder.write(file.name, await file.bytes())
    })
    const project = await openFolder(folder, async () => null, chart)
    if (project) made.push(project)
  }
  return made
}

export type Brought = {
  bundles: Bundle[]
  /** A chart on the computer: its folder is opened where it is. */
  inPlace: { folder: string; chart: string }[]
  /** Not projects: what a new one can start with. */
  audio: PickedFile | null
  picture: PickedFile | null
}

/** Sorts out files that were picked or dropped. */
export async function sortFiles(files: readonly PickedFile[]): Promise<Brought> {
  const zips = files.filter((file) => /\.zip$/i.test(file.name))
  const rest = files.filter((file) => !zips.includes(file))
  const inFolders = rest.filter((file) => file.name.includes('/'))
  let loose = rest.filter((file) => !file.name.includes('/'))
  const out: Brought = { bundles: [], inPlace: [], audio: null, picture: null }
  for (const zip of zips) out.bundles.push(...(await unzip(zip)))
  if (inFolders.length > 0) {
    const found = projectsAmong(inFolders, '')
    if (found.length === 0) throw new Error(t('NoChartFile'))
    out.bundles.push(...found)
  }
  for (const chart of loose.filter((file) => file.path !== null && isChart(file.name))) {
    const slash = Math.max(chart.path!.lastIndexOf('/'), chart.path!.lastIndexOf('\\'))
    out.inPlace.push({ folder: chart.path!.slice(0, slash), chart: chart.path!.slice(slash + 1) })
  }
  if (out.inPlace.length > 0) loose = []
  if (loose.some((file) => isChart(file.name))) out.bundles.push(...(await looseProjects(loose)))
  else {
    out.audio = loose.find((file) => AUDIO.split(',').some((extension) => file.name.toLowerCase().endsWith(extension))) ?? null
    out.picture = loose.find((file) => /\.png$/i.test(file.name)) ?? null
  }
  return out
}

/** The project's folder as a zip, for the person to keep. False when it was called off. */
export async function downloadProject(folder: Folder, name: string): Promise<boolean> {
  const { default: JSZip } = await import('jszip')
  const zip = new JSZip()
  for (const file of await folder.list(true)) {
    const bytes = await folder.read(file)
    // Audio and movies are compressed already.
    if (bytes) zip.file(file, bytes, { compression: /\.(tja|json|txt|lrc|srt|vtt|ass|ssa|wav)$/i.test(file) ? 'DEFLATE' : 'STORE' })
  }
  return platform().saveFile(safeName(name) + '.zip', await zip.generateAsync({ type: 'blob', mimeType: 'application/zip' }))
}

// ---- What the list says of each

export type Card = {
  /** Null when nothing is known of it. */
  seen: Seen | null
  problem: string | null
  /** The folder cannot be read until it is opened (the browser asks again). */
  locked: boolean
}

/** Reads a project for its row. Never throws: what is wrong is said in the row. */
export async function look(entry: Tracked): Promise<Card> {
  const seen = entry.seen ?? null
  try {
    const folder = await platform().folders.open(entry.folder, false)
    if (!folder) return { seen, problem: t('FolderMissing'), locked: false }
    const file = await readProject(folder)
    const chart = file?.chart ?? seen?.chart
    if (!chart) return { seen, problem: t('ProjectUnreadable'), locked: false }
    const about = { name: file?.name ?? seen?.name ?? folder.name, chartType: file?.chartType ?? 'tja', chart }
    if (!chartType(about.chartType)) return { seen: { ...about, title: '', blocks: [] }, problem: t('UnknownChartType', about.chartType), locked: false }
    const bytes = await folder.read(chart)
    if (!bytes) return { seen: { ...about, title: '', blocks: [] }, problem: t('FileMissing', chart), locked: false }
    const { createTja } = await import('@/tja')
    const analysis = createTja().analyze(readText(bytes).text, -1)
    return {
      seen: { ...about, title: analysis.title, blocks: analysis.blocks.map(({ course, name }) => ({ course, name })) },
      problem: null,
      locked: false,
    }
  } catch (error) {
    if (error instanceof DOMException && error.name === 'NotAllowedError') return { seen, problem: null, locked: true }
    return { seen, problem: error instanceof Error ? error.message : String(error), locked: false }
  }
}

export const countProjects = (count: number) => plural('ProjectCount', count)
