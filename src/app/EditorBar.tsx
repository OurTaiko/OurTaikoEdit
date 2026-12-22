// The bar over the editing scene: where you are and what is done to the document, playing in the
// middle, sound and settings on the right. The narrower it is, the more goes into its menu.

import {
  ArrowsLeftRight,
  ArrowUUpLeft,
  ArrowUUpRight,
  CaretLeft,
  DotsThree,
  FloppyDisk,
  GearSix,
  MagnifyingGlass,
  MusicNotes,
  Pause,
  Play,
  PlayCircle,
  SkipBack,
  SkipForwardCircle,
  SpeakerHigh,
  SpeakerX,
  TextAlignLeft,
  VideoCamera,
} from '@phosphor-icons/react'
import { useT, type T } from '@/i18n'
import { useEditor } from '@/store/editor'
import { useSettings } from '@/store/settings'
import type { AudioState } from '@/store/types'
import { Button, cn, Menu, type MenuEntry, Slider, Tip } from '@/ui'
import { sayError } from './ask'
import { isMac, SHORTCUT } from './keys'
import { openSettings, openTranscoder, type OpenChart } from './state'

export function audioText(t: T, audio: AudioState): string {
  switch (audio.kind) {
    case 'none':
      return t('NoAudioWave')
    case 'loading':
      return t('AudioLoading', audio.file)
    case 'missing':
      return t('FileMissing', audio.file)
    case 'failed':
      return t('AudioFailed', audio.file)
    case 'ready':
      return `${audio.file} ${Math.floor(audio.seconds / 60)}:${String(Math.floor(audio.seconds % 60)).padStart(2, '0')}`
  }
}

/** The song in the transcoder; the file made of it becomes the chart's. */
async function convertSong({ store, writeFile }: OpenChart, t: T): Promise<void> {
  const { audio, songBytes, playing } = store.getState()
  if (playing) store.do.togglePlay()
  const name = 'file' in audio ? audio.file : null
  const bytes = name === null ? null : songBytes ? new Uint8Array(songBytes.slice(0)) : await store.do.readFile(name)
  openTranscoder({
    files: name !== null && bytes ? [{ name: name.split(/[\\/]/).at(-1)!, path: null, bytes: async () => bytes }] : [],
    format: 'ogg',
    async onMade(file, data) {
      try {
        await writeFile(file, data)
        await store.do.useSong(file)
      } catch (error) {
        await sayError(t('CouldNotSave'), error)
      }
    },
  })
}

const Rule = ({ className }: { className?: string }) => <span aria-hidden="true" className={cn('mx-1 h-4 w-px shrink-0 bg-line-strong', className)} />

export function EditorBar({ chart }: { chart: OpenChart }) {
  const t = useT()
  const actions = chart.store.do
  const name = useEditor((s) => s.projectName)
  const dirty = useEditor((s) => s.dirty)
  const hosted = useEditor((s) => s.hosted)
  const readOnly = useEditor((s) => s.readOnly)
  const playing = useEditor((s) => s.playing)
  const audio = useEditor((s) => s.audio)
  const volume = useSettings((s) => s.volume)
  const hitSounds = useSettings((s) => s.hitSounds)
  const set = useSettings((s) => s.set)
  const status = audioText(t, audio)
  const wrong = audio.kind === 'missing' || audio.kind === 'failed'

  // What has no place of its own on a narrow bar.
  const more: MenuEntry[] = [
    { label: t('Redo'), shortcut: isMac ? '⇧⌘Z' : 'Ctrl+Y', onSelect: () => actions.redo() },
    { label: t('Find'), shortcut: `${SHORTCUT}F`, onSelect: () => actions.find() },
    { label: t('Format'), shortcut: 'Shift+Alt+F', disabled: readOnly, onSelect: () => actions.format() },
    { separator: true },
    { label: t('PlayStart'), shortcut: 'Shift+F6', onSelect: () => actions.playScene('start') },
    { label: t('VideoTitle'), onSelect: () => actions.setExporting(true) },
    ...(hosted ? [] : [{ label: t('ConvertSong'), disabled: readOnly, onSelect: () => void convertSong(chart, t) }]),
    { separator: true },
    { label: t('PlayHits'), checked: hitSounds, onSelect: () => set({ hitSounds: !hitSounds }) },
    { label: t('Settings'), shortcut: `${SHORTCUT},`, onSelect: openSettings },
  ]

  return (
    <header className="grid h-11 shrink-0 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center border-b border-line bg-panel px-2 max-[900px]:flex max-[900px]:gap-1">
      <div className="flex min-w-0 items-center gap-0.5 max-[900px]:grow">
        <Tip text={t(hosted ? 'BackToChart' : 'Projects')}>
          <Button variant="ghost" className="!gap-1 !px-2" onClick={() => void chart.leave()}>
            <CaretLeft size={14} weight="bold" />
            <span className="max-xl:hidden">{t(hosted ? 'BackToChart' : 'Projects')}</span>
          </Button>
        </Tip>
        <h1 className="ml-1 max-w-64 min-w-10 truncate text-[14px] font-semibold" title={name}>
          {name}
        </h1>
        <span className="mx-1 flex size-3 shrink-0 items-center justify-center" role="status">
          {dirty ? <span className="size-[7px] rounded-full bg-accent" title={t('UnsavedChanges')} aria-label={t('UnsavedChanges')} /> : null}
        </span>
        <Rule className="max-[900px]:hidden" />
        <Tip text={t(readOnly ? 'ReadOnlyTip' : 'SaveTip')}>
          <Button variant="ghost" className="!px-2" disabled={readOnly} onClick={() => void actions.save()}>
            <FloppyDisk size={16} />
            <span className="max-xl:hidden">{t('Save')}</span>
          </Button>
        </Tip>
        <Tip text={t('UndoTip')}>
          <Button variant="ghost" icon onClick={() => actions.undo()}>
            <ArrowUUpLeft size={16} />
          </Button>
        </Tip>
        <Tip text={t('RedoTip')}>
          <Button variant="ghost" icon onClick={() => actions.redo()} className="max-[900px]:hidden">
            <ArrowUUpRight size={16} />
          </Button>
        </Tip>
        <Rule className="max-[900px]:hidden" />
        <Tip text={t('FindTip')}>
          <Button variant="ghost" icon onClick={() => actions.find()} className="max-[900px]:hidden">
            <MagnifyingGlass size={16} />
          </Button>
        </Tip>
        <Tip text={t('FormatTip')}>
          <Button variant="ghost" icon disabled={readOnly} onClick={() => actions.format()} className="max-[900px]:hidden">
            <TextAlignLeft size={16} />
          </Button>
        </Tip>
      </div>

      <div className="flex items-center gap-1 px-2 max-[900px]:px-0">
        <Tip text={t('RewindTip')}>
          <Button variant="ghost" icon onClick={() => actions.rewind()}>
            <SkipBack size={16} weight="fill" />
          </Button>
        </Tip>
        <Tip text={t('PlayTip')}>
          <Button variant="accent" className="!w-11 !px-0" onClick={() => actions.togglePlay()}>
            {playing ? <Pause size={16} weight="fill" /> : <Play size={16} weight="fill" />}
          </Button>
        </Tip>
        <Tip text={t('PlayHereTip')}>
          <Button variant="ghost" icon onClick={() => actions.playScene('here')}>
            <PlayCircle size={18} />
          </Button>
        </Tip>
        <Tip text={t('PlayStartTip')}>
          <Button variant="ghost" icon onClick={() => actions.playScene('start')} className="max-[900px]:hidden">
            <SkipForwardCircle size={18} className="-scale-x-100" />
          </Button>
        </Tip>
        <Tip text={t('ExportVideoTip')}>
          <Button variant="ghost" icon onClick={() => actions.setExporting(true)} className="max-[900px]:hidden">
            <VideoCamera size={17} />
          </Button>
        </Tip>
      </div>

      <div className="flex min-w-0 items-center justify-end gap-0.5 max-[900px]:hidden">
        <span title={status} className={cn('min-w-0 truncate px-2 text-xs', wrong ? 'text-warning' : 'text-faint')}>
          {status}
        </span>
        {hosted ? null : (
          <Tip text={t('ConvertSongTip')}>
            <Button variant="ghost" icon disabled={readOnly} onClick={() => void convertSong(chart, t)}>
              <ArrowsLeftRight size={16} />
            </Button>
          </Tip>
        )}
        <Rule />
        <Tip text={t(volume > 0 ? 'Mute' : 'Unmute')}>
          <Button variant="ghost" icon onClick={() => set({ volume: volume > 0 ? 0 : 0.8 })}>
            {volume > 0 ? <SpeakerHigh size={16} /> : <SpeakerX size={16} />}
          </Button>
        </Tip>
        <Slider label={t('VolumeTip')} value={volume} min={0} max={1} step={0.01} onChange={(next) => set({ volume: next })} className="mr-2 w-20 max-xl:hidden" />
        <Tip text={t('HitsTip')}>
          <Button variant="ghost" pressed={hitSounds} className="!px-2" onClick={() => set({ hitSounds: !hitSounds })}>
            <MusicNotes size={16} />
            <span className="max-xl:hidden">{t('Hits')}</span>
          </Button>
        </Tip>
        <Rule />
        <Tip text={`${t('Settings')} (${SHORTCUT},)`}>
          <Button variant="ghost" icon onClick={openSettings}>
            <GearSix size={17} />
          </Button>
        </Tip>
      </div>
      <div className="hidden max-[900px]:block">
        <Menu
          trigger={
            <Button variant="ghost" icon aria-label={t('More')}>
              <DotsThree size={20} weight="bold" />
            </Button>
          }
          items={more}
        />
      </div>
    </header>
  )
}
