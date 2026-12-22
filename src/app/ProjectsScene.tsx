// The projects the app tracks, newest first, and the ways to start or bring in another.

import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { DotsThree, DownloadSimple, FolderOpen, GearSix, LockSimple, MagnifyingGlass, Plus, Swap, TrayArrowDown, Warning } from '@phosphor-icons/react'
import { t as now, useLanguage, useT } from '@/i18n'
import { platform, type PickedFile } from '@/platform'
import { Button, cn, Menu, TextInput, Tip, type MenuEntry } from '@/ui'
import { confirm, sayError } from './ask'
import { byCourse, courseColour } from './courses'
import { SHORTCUT } from './keys'
import { Logo } from './logo'
import { NewProjectDialog } from './new-project'
import { choose, opening, openTracked } from './open'
import {
  AUDIO,
  type Card,
  chartType,
  countProjects,
  downloadProject,
  importBundles,
  look,
  openFolder,
  type Project,
  remember,
  type Seen,
  sortFiles,
  track,
  type Tracked,
  trackedProjects,
  untrack,
} from './projects'
import { ask, openSettings, openTranscoder } from './state'

type Row = { entry: Tracked; card: Card }

/** What can come with a chart. */
const BROUGHT = `.zip,.tja,${AUDIO},.png,.jpg,.jpeg,.webp,.lrc,.srt,.vtt,.ass,.ssa,.mp4,.webm`

const nameOf = ({ entry, card }: Row) => card.seen?.name ?? entry.folder.split(/[\\/]/).filter(Boolean).at(-1) ?? entry.folder

function newProject(audio: PickedFile | null = null, picture: PickedFile | null = null): Promise<void> {
  return opening(now('CouldNotCreate'), () => ask<Project | null>((answer) => <NewProjectDialog audio={audio} picture={picture} onDone={answer} />))
}

/** Copies projects in and opens the one, or shows them on the list when there are several. */
async function bringIn(files: readonly PickedFile[], reload: () => Promise<void>): Promise<void> {
  const brought = await sortFiles(files)
  if (brought.inPlace.length > 0) {
    const [{ folder: id, chart }] = brought.inPlace
    await opening(now('CouldNotOpenFolder'), async () => {
      const folder = await platform().folders.open(id, true)
      if (!folder) throw new Error(now('FolderMissing'))
      return openFolder(folder, choose(folder.name), chart)
    })
    return
  }
  if (brought.bundles.length > 0) {
    const made = await importBundles(brought.bundles, (name, charts) => choose(name)(charts))
    if (made.length === 1) await opening(now('CouldNotOpenProject'), async () => made[0])
    else await reload()
    return
  }
  if (brought.audio || brought.picture) return newProject(brought.audio, brought.picture)
  throw new Error(now('NothingToImport'))
}

export function ProjectsScene() {
  const t = useT()
  const [rows, setRows] = useState<Row[] | null>(null)
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState(false)
  const search = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLUListElement>(null)
  const inBrowser = platform().kind === 'browser'

  const reload = useCallback(async () => {
    let entries: Tracked[]
    try {
      entries = await trackedProjects()
    } catch (error) {
      setRows([])
      await sayError(now('ListUnreadable'), error)
      return
    }
    // What was seen the last time at once, then each as it is now.
    setRows(entries.map((entry) => ({ entry, card: { seen: entry.seen ?? null, problem: null, locked: false } })))
    const changed = new Map<string, Seen>()
    await Promise.all(
      entries.map(async (entry) => {
        const card = await look(entry)
        if (card.seen && !card.problem && JSON.stringify(card.seen) !== JSON.stringify(entry.seen)) changed.set(entry.folder, card.seen)
        setRows((before) => before && before.map((row) => (row.entry.folder === entry.folder ? { entry: row.entry, card } : row)))
      }),
    )
    if (changed.size > 0) await remember(changed)
  }, [])
  useEffect(() => {
    void reload()
  }, [reload])

  /** One thing at a time, with a word when it goes wrong. */
  const doing = async (title: string, work: () => Promise<void>) => {
    setBusy(true)
    try {
      await work()
    } catch (error) {
      await sayError(title, error)
    } finally {
      setBusy(false)
    }
  }

  const openAnother = () =>
    doing(t('CouldNotOpenFolder'), async () => {
      if (platform().folders.canPick) {
        const folder = await platform().folders.pick()
        if (folder) await opening(t('CouldNotOpenFolder'), () => openFolder(folder, choose(folder.name)))
        return
      }
      const files = await platform().pickFiles({ accept: '', folder: true })
      if (files) await bringIn(files, reload)
    })
  const importFiles = () =>
    doing(t('ImportFailed'), async () => {
      const files = await platform().pickFiles({ accept: BROUGHT, multiple: true })
      if (files) await bringIn(files, reload)
    })
  const dropped = (drop: DataTransfer) => {
    // Asked for at once: what was dropped is gone after the event.
    const reading = platform().readDrop(drop)
    void doing(t('ImportFailed'), async () => {
      const { folders, files } = await reading
      if (folders.length === 1 && files.length === 0) return opening(t('CouldNotOpenFolder'), () => openFolder(folders[0], choose(folders[0].name)))
      for (const folder of folders) if (await openFolder(folder, choose(folder.name))) await track(folder.id)
      if (files.length > 0) await bringIn(files, reload)
      else await reload()
    })
  }

  const remove = async (row: Row) => {
    const own = platform().folders.isOwn(row.entry.folder)
    const name = nameOf(row)
    const question = own
      ? { title: t('DeleteTitle'), text: t('DeleteMessage', name), yes: t('Delete'), final: true }
      : { title: t('RemoveTitle'), text: t('RemoveMessage', name), yes: t('Remove') }
    if (!(await confirm(question))) return
    await doing(t('CouldNotRemove'), async () => {
      await untrack(row.entry.folder)
      await platform().folders.discard(row.entry.folder)
      setRows((before) => before && before.filter((other) => other.entry.folder !== row.entry.folder))
    })
  }
  const download = (row: Row) =>
    doing(t('ExportZipFailed'), async () => {
      const folder = await platform().folders.open(row.entry.folder, true)
      if (!folder) throw new Error(t('FolderMissing'))
      await downloadProject(folder, nameOf(row))
    })

  const shown = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean)
    return (rows ?? []).filter((row) => {
      const about = [nameOf(row), row.card.seen?.title, row.card.seen?.chart, row.entry.folder].join('\n').toLowerCase()
      return words.every((word) => about.includes(word))
    })
  }, [rows, query])

  useEffect(() => {
    const key = (event: globalThis.KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === 'f' && search.current) {
        event.preventDefault()
        search.current.focus()
        search.current.select()
      } else if ((event.metaKey || event.ctrlKey) && event.key === ',') {
        event.preventDefault()
        openSettings()
      }
    }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  }, [])

  const move = (event: KeyboardEvent, by: number) => {
    const all = [...(list.current?.querySelectorAll<HTMLElement>('[data-open]') ?? [])]
    if (all.length === 0) return
    event.preventDefault()
    const at = all.indexOf(document.activeElement as HTMLElement)
    if (at === 0 && by < 0) search.current?.focus()
    else all[Math.min(Math.max(at + by, 0), all.length - 1)].focus()
  }

  return (
    <DropZone onDrop={dropped} hint={t('DropHere')}>
      <header className="flex h-12 shrink-0 items-center gap-2.5 border-b border-line bg-panel pr-3 pl-5 max-sm:pl-4">
        <Logo size={20} />
        <span className="text-sm font-semibold">OurTaikoEdit</span>
        <div className="ml-auto flex items-center gap-1">
          <Tip text={t('TranscodeTip')}>
            <Button variant="ghost" onClick={() => openTranscoder({ files: [] })}>
              <Swap size={16} />
              <span className="max-sm:hidden">{t('TranscodeTitle')}</span>
            </Button>
          </Tip>
          <Tip text={`${t('Settings')} (${SHORTCUT},)`}>
            <Button variant="ghost" onClick={openSettings}>
              <GearSix size={16} />
              <span className="max-sm:hidden">{t('Settings')}</span>
            </Button>
          </Tip>
        </div>
      </header>

      <main className="min-h-0 grow overflow-auto" aria-busy={busy}>
        <div className="mx-auto flex max-w-[1080px] flex-col px-8 pt-8 pb-10 max-sm:px-4 max-sm:pt-5">
          <div className="flex flex-wrap items-center gap-2 pb-5">
            <h1 className="mr-auto text-[22px] max-sm:w-full leading-8 font-semibold tracking-tight">{t('Projects')}</h1>
            <Tip text={t('ImportTip')}>
              <Button disabled={busy} onClick={() => void importFiles()} className="max-sm:grow">
                <TrayArrowDown size={15} />
                {t('Import')}
              </Button>
            </Tip>
            <Button disabled={busy} onClick={() => void openAnother()} className="max-sm:grow">
              <FolderOpen size={15} />
              {t('OpenFolderMenu')}
            </Button>
            <Button variant="accent" disabled={busy} onClick={() => void newProject()} className="max-sm:w-full">
              <Plus size={14} weight="bold" />
              {t('NewProjectMenu')}
            </Button>
          </div>

          {rows === null ? null : rows.length === 0 ? (
            <Empty onNew={() => void newProject()} onOpen={() => void openAnother()} />
          ) : (
            <>
              <div className="flex items-center gap-3 border-b border-line pb-3">
                <label className="relative w-72 max-sm:w-full">
                  <MagnifyingGlass size={14} className="pointer-events-none absolute top-2 left-2.5 text-faint" />
                  <TextInput
                    ref={search}
                    type="search"
                    value={query}
                    aria-label={t('SearchProjects')}
                    placeholder={t('SearchProjects')}
                    className="!pl-8"
                    onChange={(event) => setQuery(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'ArrowDown') move(event, 1)
                      if (event.key === 'Enter' && shown[0]) void openTracked(shown[0].entry.folder)
                      if (event.key === 'Escape') setQuery('')
                    }}
                  />
                </label>
                <span role="status" className="ml-auto text-xs whitespace-nowrap text-faint max-sm:hidden">
                  {countProjects(shown.length)}
                </span>
              </div>
              {shown.length === 0 ? <p className="py-10 text-center text-muted">{t('NothingFound', query)}</p> : null}
              <ul ref={list}>
                {shown.map((row) => (
                  <ProjectRow
                    key={row.entry.folder}
                    row={row}
                    onOpen={() => void openTracked(row.entry.folder)}
                    onDownload={() => void download(row)}
                    onRemove={() => void remove(row)}
                    onMove={move}
                  />
                ))}
              </ul>
              {inBrowser ? <p className="pt-4 text-xs text-faint">{t('KeptInBrowser')}</p> : null}
            </>
          )}
        </div>
      </main>
    </DropZone>
  )
}

/** One line that says what this is and the two ways to start. */
function Empty({ onNew, onOpen }: { onNew: () => void; onOpen: () => void }) {
  const t = useT()
  // The two ways are the links in the sentence.
  const words = t('EmptyList').split(/(\{new\}|\{open\})/)
  const link = 'rounded font-medium text-text underline decoration-accent decoration-2 underline-offset-4 hover:text-accent'
  return (
    <div className="flex flex-col items-center gap-5 rounded-xl border border-dashed border-line-strong px-6 py-16 text-center">
      <Logo size={44} />
      <p className="max-w-2xl text-[15px] leading-6 text-pretty text-muted">
        {words.map((word, i) =>
          word === '{new}' ? (
            <button key={i} type="button" className={link} onClick={onNew}>
              {t('EmptyListNew')}
            </button>
          ) : word === '{open}' ? (
            <button key={i} type="button" className={link} onClick={onOpen}>
              {t('EmptyListOpen')}
            </button>
          ) : (
            word
          ),
        )}
      </p>
    </div>
  )
}

function ProjectRow({ row, onOpen, onDownload, onRemove, onMove }: { row: Row; onOpen: () => void; onDownload: () => void; onRemove: () => void; onMove: (event: KeyboardEvent, by: number) => void }) {
  const t = useT()
  const { entry, card } = row
  const { folders } = platform()
  const name = nameOf(row)
  const { seen, problem, locked } = card
  const own = folders.isOwn(entry.folder)
  // The chart's title where it says more than the name.
  const title = seen && seen.title !== name ? seen.title : ''
  const place = own ? null : entry.folder.startsWith('picked:') ? t('OnThisComputer') : entry.folder
  const items: MenuEntry[] = [
    { label: t('Open'), onSelect: onOpen },
    { label: t('ExportZipAs'), onSelect: onDownload },
    ...(folders.reveal ? [{ label: t('Reveal'), onSelect: () => void folders.reveal!(entry.folder).catch((error: unknown) => sayError(t('CouldNotOpenFolder'), error)) }] : []),
    { separator: true },
    { label: t(own ? 'DeleteMenu' : 'RemoveMenu'), danger: own, onSelect: onRemove },
  ]
  return (
    <li className="group relative grid grid-cols-[minmax(0,1fr)_auto_7.5rem_4.25rem] items-center gap-x-5 border-b border-line px-3 py-2.5 hover:bg-panel has-[[data-open]:focus-visible]:bg-panel max-md:grid-cols-[minmax(0,1fr)_auto] max-sm:px-1">
      <div className="min-w-0">
        <div className="flex min-w-0 items-baseline gap-2.5">
          <button
            type="button"
            data-open
            onClick={onOpen}
            onKeyDown={(event) => {
              if (event.key === 'ArrowDown') onMove(event, 1)
              if (event.key === 'ArrowUp') onMove(event, -1)
              if (event.key === 'Delete' || event.key === 'Backspace') onRemove()
            }}
            // The whole row opens it; what stands above has its own place.
            className="min-w-0 truncate rounded text-left text-[14px] font-semibold after:absolute after:inset-0 after:rounded focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-ka"
          >
            {name}
          </button>
          {title ? <span className="min-w-0 truncate text-muted max-sm:hidden">{title}</span> : null}
        </div>
        <div className="mt-0.5 flex min-w-0 items-center gap-1.5 text-xs text-faint">
          {problem ? (
            <span className="flex min-w-0 items-center gap-1 text-error" title={problem}>
              <Warning size={13} className="shrink-0" />
              <span className="truncate">{problem}</span>
            </span>
          ) : (
            <>
              {locked ? (
                <span title={t('AsksAgain')} className="shrink-0">
                  <LockSimple size={12} />
                </span>
              ) : null}
              <span className="shrink-0">{chartType(seen?.chartType ?? 'tja')?.name ?? seen?.chartType}</span>
              {seen ? <span className="min-w-0 truncate">· {seen.chart}</span> : null}
              {place ? (
                <span className="min-w-0 truncate" title={entry.folder.startsWith('picked:') ? undefined : entry.folder}>
                  · {place}
                </span>
              ) : null}
            </>
          )}
        </div>
      </div>
      <Difficulties seen={seen} />
      <Opened at={entry.lastOpened} />
      <div className="relative flex justify-end gap-0.5 max-md:col-start-2 max-md:row-start-1">
        <Tip text={t('ExportZipTip')}>
          <Button variant="ghost" icon onClick={onDownload} className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100 max-md:hidden">
            <DownloadSimple size={15} />
          </Button>
        </Tip>
        <Menu
          trigger={
            <Button variant="ghost" icon aria-label={t('MoreFor', name)}>
              <DotsThree size={18} weight="bold" />
            </Button>
          }
          items={items}
        />
      </div>
    </li>
  )
}

/** The chart's difficulties with their stars, as the site's colours. */
function Difficulties({ seen }: { seen: Seen | null }) {
  const t = useT()
  if (!seen) return <span />
  if (seen.blocks.length === 0) return <span className="text-xs text-faint max-md:col-span-2">{t('NoBlocksYet')}</span>
  return (
    <ul className="flex flex-wrap justify-end gap-1 max-md:col-span-2 max-md:mt-1.5 max-md:justify-start">
      {byCourse(seen.blocks).map((block, i) => (
        <li key={i} className={cn('flex h-5 items-center rounded px-1.5 text-[11px] font-semibold text-sunken tabular-nums', courseColour(block.course))}>
          {block.name}
        </li>
      ))}
    </ul>
  )
}

const steps: [Intl.RelativeTimeFormatUnit, number][] = [
  ['minute', 60],
  ['hour', 3600],
  ['day', 86400],
]

function Opened({ at }: { at: string | null }) {
  const t = useT()
  const to = useLanguage()
  const time = at ? new Date(at) : null
  let text = t('NeverOpened')
  if (time && !Number.isNaN(time.getTime())) {
    const seconds = Math.max(0, (Date.now() - time.getTime()) / 1000)
    const step = steps.findLast(([, size]) => seconds >= size)
    if (!step) text = t('JustNow')
    else if (seconds < 7 * 86400) text = new Intl.RelativeTimeFormat(to, { numeric: 'auto' }).format(-Math.floor(seconds / step[1]), step[0])
    else text = time.toLocaleDateString(to, { year: 'numeric', month: 'short', day: 'numeric' })
  }
  return (
    <time dateTime={at ?? undefined} title={time ? t('OpenedAt', time.toLocaleString(to)) : undefined} className="relative text-right text-xs text-faint max-md:hidden">
      {text}
    </time>
  )
}

/** Takes files dropped anywhere on it. */
function DropZone({ onDrop, hint, children }: { onDrop: (drop: DataTransfer) => void; hint: string; children: ReactNode }) {
  const [over, setOver] = useState(false)
  // Going into a child leaves the parent: they are counted.
  const depth = useRef(0)
  const files = (event: React.DragEvent) => event.dataTransfer.types.includes('Files')
  return (
    <div
      className="relative flex h-full flex-col"
      onDragEnter={(event) => {
        if (!files(event)) return
        depth.current++
        setOver(true)
      }}
      onDragOver={(event) => {
        if (files(event)) event.preventDefault()
      }}
      onDragLeave={(event) => {
        if (files(event) && --depth.current <= 0) setOver(false)
      }}
      onDrop={(event) => {
        depth.current = 0
        setOver(false)
        if (!files(event)) return
        event.preventDefault()
        onDrop(event.dataTransfer)
      }}
    >
      {children}
      {over ? (
        <div className="pointer-events-none absolute inset-3 z-30 flex items-center justify-center rounded-xl border-2 border-dashed border-ka bg-base/85 text-[15px] font-medium text-text">{hint}</div>
      ) : null}
    </div>
  )
}
