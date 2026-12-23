// The editing scene: the code on the left under its difficulties and over its problems, the lane
// over the timeline on the right, the bar above and the status below. Under 900 pixels there is one
// column, and a switch between the code and the rest.

import { useEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent, type ReactNode } from 'react'
import { CaretDown, CaretUp, Info, Plus, Warning, XCircle } from '@phosphor-icons/react'
import { NATIVE_NAMES, plural, useT } from '@/i18n'
import type { Severity } from '@/model/types'
import { platform } from '@/platform'
import { EditorProvider, useEditor, useEditorStore } from '@/store/editor'
import { defaults, type Settings, useSettings } from '@/store/settings'
import { Button, cn, Menu, Select, Tip } from '@/ui'
import { Boundary } from './boundary'
import { courseColour } from './courses'
import { EditorDialogs } from './dialogs/EditorDialogs'
import { EditorBar } from './EditorBar'
import { ENCODINGS, encodingName } from './encoding'
import { listenForKeys } from './keys'
import { part } from './part'
import { Splitter } from './split'
import { useApp, type OpenChart } from './state'

const CodeEditor = part(() => import('@/code').then((module) => module.CodeEditor))
const Timeline = part(() => import('@/timeline').then((module) => module.Timeline))
const LaneView = part(() => import('@/lane').then((module) => module.LaneView))
const PlayScene = part(() => import('@/play').then((module) => module.PlayScene))
const ExportDialog = part(() => import('@/lane').then((module) => module.ExportDialog))

const NARROW = '(max-width: 899px)'
function useNarrow(): boolean {
  return useSyncExternalStore(
    (changed) => {
      const query = matchMedia(NARROW)
      query.addEventListener('change', changed)
      return () => query.removeEventListener('change', changed)
    },
    () => matchMedia(NARROW).matches,
  )
}

export function EditorScene({ chart }: { chart: OpenChart }) {
  const { store } = chart
  useEffect(
    () =>
      listenForKeys(chart, () => {
        const { settings, transcode, dialogs } = useApp.getState()
        const { dialog, play, exporting } = store.getState()
        return settings || transcode !== null || dialogs.length > 0 || dialog !== null || play !== null || exporting
      }),
    [chart, store],
  )
  // Only now: it comes with the player, which the list of projects does without.
  useEffect(() => void import('@/embed/figures').then(({ offerFiguresPlace }) => offerFiguresPlace()), [])
  return (
    <EditorProvider value={store}>
      <div className="relative flex h-full flex-col">
        <EditorBar chart={chart} />
        <Panes />
        <StatusBar />
        <Over />
        <EditorDialogs />
      </div>
    </EditorProvider>
  )
}

/** What covers the editor, which stays underneath as it is. */
function Over() {
  const t = useT()
  const play = useEditor((s) => s.play !== null)
  const exporting = useEditor((s) => s.exporting)
  const { do: actions } = useEditorStore()
  return (
    <>
      {play ? (
        <div className="absolute inset-0 z-30 bg-sunken">
          <Boundary name={t('PartPlay')} onClose={() => actions.closePlay()}>
            <PlayScene />
          </Boundary>
        </div>
      ) : null}
      {exporting ? (
        <Boundary name={t('VideoTitle')} onClose={() => actions.setExporting(false)}>
          <ExportDialog />
        </Boundary>
      ) : null}
    </>
  )
}

function Panes() {
  const t = useT()
  const narrow = useNarrow()
  const [side, setSide] = useState<'code' | 'chart'>('code')
  const [splitCode, setCode] = useSplit('splitCode')
  const [splitLane, setLane] = useSplit('splitLane')
  // Both stay where they are and keep their size when only one is seen: a hidden player or code
  // editor of no size would have to be made anew.
  // (Transparent too: what is inside may set its own visibility.)
  const place = (one: 'code' | 'chart') => (narrow ? cn('col-start-1 row-start-1', side !== one && 'pointer-events-none invisible opacity-0') : undefined)
  const share = (value: number) => `minmax(0, ${value}fr)`
  return (
    <>
      {narrow ? (
        <div role="tablist" aria-label={t('Parts')} className="flex h-9 shrink-0 border-b border-line bg-panel">
          {(['code', 'chart'] as const).map((one) => (
            <button
              key={one}
              type="button"
              role="tab"
              aria-selected={side === one}
              onClick={() => setSide(one)}
              className={cn('grow basis-0 border-b-2 text-center', side === one ? 'border-accent font-medium text-text' : 'border-transparent text-muted')}
            >
              {t(one === 'code' ? 'PartCode' : 'PartChart')}
            </button>
          ))}
        </div>
      ) : null}
      <div className="grid min-h-0 grow" style={{ gridTemplateColumns: narrow ? 'minmax(0, 1fr)' : `${share(splitCode.value)} 1px ${share(1 - splitCode.value)}`, gridTemplateRows: 'minmax(0, 1fr)' }}>
        <section aria-label={t('PartCode')} className={cn('flex min-h-0 min-w-0 flex-col', place('code'))}>
          <DifficultyTabs />
          <div className="min-h-0 grow bg-base">
            <Boundary name={t('PartCode')} rescue={() => <PlainText />}>
              <CodeEditor />
            </Boundary>
          </div>
          <Problems />
        </section>
        {narrow ? null : <Splitter vertical label={t('SplitCode')} value={splitCode.value} usual={defaults.splitCode} min={0.2} max={0.8} onChange={splitCode.move} onCommit={setCode} />}
        <section
          aria-label={t('PartChart')}
          className={cn('grid min-h-0 min-w-0', place('chart'))}
          style={{ gridTemplateColumns: 'minmax(0, 1fr)', gridTemplateRows: `${share(splitLane.value)} 1px ${share(1 - splitLane.value)}` }}
        >
          <div className="min-h-0 min-w-0 overflow-hidden">
            <Boundary name={t('PartLane')}>
              <LaneView />
            </Boundary>
          </div>
          <Splitter vertical={false} label={t('SplitLane')} value={splitLane.value} usual={defaults.splitLane} min={0.15} max={0.85} onChange={splitLane.move} onCommit={setLane} />
          <div className="min-h-0 min-w-0 overflow-hidden">
            <Boundary name={t('PartTimeline')}>
              <Timeline />
            </Boundary>
          </div>
        </section>
      </div>
    </>
  )
}

/** A split of the settings: while it is dragged only here, kept when it is let go. */
function useSplit(key: 'splitCode' | 'splitLane'): [{ value: number; move: (value: number) => void }, (value: number) => void] {
  const kept = useSettings((s) => s[key])
  const set = useSettings((s) => s.set)
  const [moving, move] = useState<number | null>(null)
  return [
    { value: moving ?? kept, move },
    (value) => {
      move(null)
      set({ [key]: value })
    },
  ]
}

/** The text as it is, to read and copy, when the code editor does not work. */
function PlainText() {
  const t = useT()
  const text = useEditor((s) => s.text)
  const name = useEditor((s) => s.filePath).split(/[\\/]/).at(-1) ?? 'chart.tja'
  return (
    <>
      <Button className="self-start" onClick={() => void platform().saveFile(name, new Blob([text], { type: 'text/plain' }))}>
        {t('ExportZip')}
      </Button>
      <textarea readOnly value={text} aria-label={t('PartCode')} className="min-h-40 grow resize-none rounded-md border border-line bg-base p-2 font-mono text-xs select-text" />
    </>
  )
}

/** The chart's difficulties as the code's tabs. The chosen one again: back to the start of its chart. */
function DifficultyTabs() {
  const t = useT()
  const { do: actions } = useEditorStore()
  const blocks = useEditor((s) => s.analysis.blocks)
  const block = useEditor((s) => s.block)
  const readOnly = useEditor((s) => s.readOnly)
  const list = useRef<HTMLDivElement>(null)
  useEffect(() => {
    list.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [block, blocks.length])
  const walk = (event: KeyboardEvent) => {
    const by = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
    const next = block + by
    if (by === 0 || !blocks[next]) return
    event.preventDefault()
    actions.setBlock(next)
    list.current?.querySelectorAll<HTMLElement>('[role=tab]')[next]?.focus()
  }
  return (
    <div className="flex h-[34px] shrink-0 items-center border-b border-line bg-panel pr-1">
      <div ref={list} role="tablist" aria-label={t('NewBlockCourse')} onKeyDown={walk} className="flex h-full min-w-0 overflow-x-auto [scrollbar-width:none]">
        {blocks.map((one, i) => (
          <button
            key={i}
            type="button"
            role="tab"
            aria-selected={i === block}
            tabIndex={i === block ? 0 : -1}
            onClick={() => actions.setBlock(i)}
            className={cn(
              'flex shrink-0 items-center gap-1.5 border-b-2 px-3 -outline-offset-2',
              i === block ? 'border-accent bg-base text-text' : 'border-transparent text-muted hover:bg-hover hover:text-text',
            )}
          >
            <span className={cn('size-2 rounded-full', courseColour(one.course))} />
            {one.name}
          </button>
        ))}
      </div>
      <Tip text={t('NewBlockTip')}>
        <Button variant="ghost" icon small className="ml-1" disabled={readOnly} onClick={() => void actions.newBlock()}>
          <Plus size={13} weight="bold" />
        </Button>
      </Tip>
    </div>
  )
}

const signs: Record<Severity, ReactNode> = {
  error: <XCircle size={14} weight="fill" className="mt-0.5 shrink-0 text-error" />,
  warning: <Warning size={14} weight="fill" className="mt-0.5 shrink-0 text-warning" />,
  information: <Info size={14} weight="fill" className="mt-0.5 shrink-0 text-info" />,
}

/** The count is the handle that opens the list. */
function Problems() {
  const t = useT()
  const { do: actions } = useEditorStore()
  const diagnostics = useEditor((s) => s.diagnostics)
  const shown = useEditor((s) => s.showProblems)
  const messageLanguage = useSettings((s) => s.messageLanguage)
  const set = useSettings((s) => s.set)
  const errors = diagnostics.filter((d) => d.severity === 'error').length
  const warnings = diagnostics.filter((d) => d.severity === 'warning').length
  const open = shown && diagnostics.length > 0
  return (
    <div className="flex shrink-0 flex-col border-t border-line">
      <div className="flex h-7 items-center justify-between gap-2 bg-panel px-1.5">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => actions.toggleProblems()}
          disabled={diagnostics.length === 0}
          className="flex h-6 min-w-0 items-center gap-2 rounded px-1.5 text-xs text-muted enabled:hover:bg-hover"
        >
          <span className="font-semibold text-text">{t('Problems')}</span>
          <span className="truncate">{errors + warnings === 0 ? (diagnostics.length === 0 ? t('NoProblems') : plural('Hints', diagnostics.length)) : t('ProblemsCount', plural('Errors', errors), plural('Warnings', warnings))}</span>
          {diagnostics.length === 0 ? null : open ? <CaretDown size={10} /> : <CaretUp size={10} />}
        </button>
        <Tip text={t('MessagesTip')}>
          <span>
            <Select<Settings['messageLanguage']>
              small
              label={t('MessagesTip')}
              value={messageLanguage}
              options={[{ value: 'ui', label: t('SameAsInterface') }, ...(['en', 'zh', 'ja'] as const).map((value) => ({ value, label: NATIVE_NAMES[value] }))]}
              onChange={(next) => set({ messageLanguage: next })}
              className="!h-5 !border-transparent !bg-transparent !text-muted hover:!bg-hover"
            />
          </span>
        </Tip>
      </div>
      {open ? (
        <ul className="h-[clamp(5rem,18dvh,10rem)] overflow-auto border-t border-line bg-sunken py-1 text-xs">
          {diagnostics.map((one, i) => (
            <li key={i}>
              <button type="button" onClick={() => actions.goTo(one)} className="flex w-full items-start gap-2 px-3 py-0.5 text-left -outline-offset-2 hover:bg-hover">
                {signs[one.severity]}
                <span className="w-16 shrink-0 text-faint tabular-nums">{one.source.line > 0 ? t('LineN', one.source.line) : ''}</span>
                <span className="min-w-0 break-words">{one.message}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}

function StatusBar() {
  const t = useT()
  const { do: actions, language } = useEditorStore()
  const path = useEditor((s) => s.filePath)
  const message = useEditor((s) => s.message)
  const caret = useEditor((s) => s.caret)
  const encoding = useEditor((s) => s.encoding)
  const hosted = useEditor((s) => s.hosted)
  const readOnly = useEditor((s) => s.readOnly)
  return (
    <footer className="flex h-6 shrink-0 items-center gap-3.5 border-t border-line bg-panel px-3 text-[11.5px] whitespace-nowrap text-muted">
      <span className="min-w-0 shrink-[4] truncate text-faint" title={path}>
        {readOnly ? `${t('ReadOnly')} · ` : ''}
        {path}
      </span>
      <span role="status" className="ml-auto min-w-0 shrink truncate text-warning" title={message ?? undefined}>
        {message}
      </span>
      <span className="shrink-0 tabular-nums max-sm:hidden">{t('Caret', caret.line, caret.column)}</span>
      {hosted ? (
        <span className="shrink-0">{encoding}</span>
      ) : (
        <Menu
          trigger={
            <button type="button" title={t('EncodingTip')} className="h-5 shrink-0 rounded px-1.5 hover:bg-hover hover:text-text">
              {encoding}
            </button>
          }
          items={ENCODINGS.map((one) => ({ label: t('ReopenWith', encodingName(one)), onSelect: () => void actions.reopenWith(one) }))}
        />
      )}
      <span className="shrink-0 font-semibold max-sm:hidden">{language.displayName}</span>
    </footer>
  )
}
