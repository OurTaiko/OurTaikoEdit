// The settings: what is changed counts at once, so that it can be seen and heard.

import { useEffect, useState, type KeyboardEvent, type ReactNode } from 'react'
import { SpeakerHigh } from '@phosphor-icons/react'
import { NATIVE_NAMES, useT } from '@/i18n'
import { platform } from '@/platform'
import { defaults, DIVISIONS, HIT_SOUND_SETS, type Settings, useSettings } from '@/store/settings'
import { Button, Checkbox, cn, Dialog, Field, NumberInput, Select, Slider, TextInput, Tip } from '@/ui'
import { version } from '../../../package.json'
import { hearHitSounds, hitSoundNames } from '../hit-sounds'
import { Logo } from '../logo'

const pages = ['General', 'Editor', 'Playback', 'Play', 'About'] as const
type Page = (typeof pages)[number]
const titles: Record<Page, string> = { General: 'SectionGeneral', Editor: 'SectionEditing', Playback: 'SectionPlayback', Play: 'SectionPlay', About: 'SectionAbout' }

export function SettingsDialog({ onClose }: { onClose: () => void }) {
  const t = useT()
  const [page, setPage] = useState<Page>('General')
  const walk = (event: KeyboardEvent) => {
    const by = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[event.key]
    if (!by) return
    event.preventDefault()
    const next = pages[(pages.indexOf(page) + by + pages.length) % pages.length]
    setPage(next)
    document.getElementById(`settings-tab-${next}`)?.focus()
  }
  return (
    <Dialog
      title={t('Settings')}
      onClose={onClose}
      width={680}
      footer={
        <>
          {page === 'About' ? null : <Reset page={page} />}
          <Button variant="accent" onClick={onClose}>
            {t('Done')}
          </Button>
        </>
      }
    >
      <div className="grid min-h-[21rem] grid-cols-[8.5rem_minmax(0,1fr)] gap-6 max-sm:grid-cols-1 max-sm:grid-rows-[auto_1fr] max-sm:gap-4">
        <div role="tablist" aria-label={t('Settings')} aria-orientation="vertical" onKeyDown={walk} className="flex flex-col gap-0.5 max-sm:flex-row max-sm:flex-wrap">
          {pages.map((one) => (
            <button
              key={one}
              id={`settings-tab-${one}`}
              type="button"
              role="tab"
              aria-selected={one === page}
              aria-controls="settings-page"
              tabIndex={one === page ? 0 : -1}
              data-autofocus={one === page || undefined}
              onClick={() => setPage(one)}
              className={cn('h-8 rounded-md px-2.5 text-left whitespace-nowrap', one === page ? 'bg-active font-medium text-text' : 'text-muted hover:bg-hover hover:text-text')}
            >
              {t(titles[one])}
            </button>
          ))}
        </div>
        <div id="settings-page" role="tabpanel" aria-labelledby={`settings-tab-${page}`} className="flex min-w-0 flex-col gap-4">
          {page === 'General' ? <General /> : page === 'Editor' ? <Editing /> : page === 'Playback' ? <Playback /> : page === 'Play' ? <Play /> : <About />}
        </div>
      </div>
    </Dialog>
  )
}

const kept: Record<Exclude<Page, 'About'>, (keyof Settings)[]> = {
  General: ['language', 'messageLanguage', 'projectsFolder'],
  Editor: ['fontSize', 'showHints', 'wordWrap', 'division', 'splitCode', 'splitLane'],
  Playback: ['volume', 'hitSounds', 'hitVolume', 'hitSoundSet', 'latencyMs', 'spread'],
  Play: ['playLyrics', 'playMovie', 'playPicture', 'playStage', 'movieLaneOpacity'],
}

function Reset({ page }: { page: Exclude<Page, 'About'> }) {
  const t = useT()
  const settings = useSettings()
  const usual = kept[page].every((key) => settings[key] === defaults[key])
  return (
    <Button variant="ghost" className="mr-auto" disabled={usual} onClick={() => settings.set(Object.fromEntries(kept[page].map((key) => [key, defaults[key]])))}>
      {t('ResetPage')}
    </Button>
  )
}

/** Checkboxes and the like, in line with the fields' second column. */
function Indented({ children }: { children: ReactNode }) {
  return <div className="flex flex-col gap-2.5 pl-[9.75rem] max-sm:pl-0">{children}</div>
}

function General() {
  const t = useT()
  const settings = useSettings()
  const { canChooseParent, chooseParent, defaultParent } = platform().folders
  const [usual, setUsual] = useState<string | null>(null)
  useEffect(() => {
    if (canChooseParent) void defaultParent().then(setUsual)
  }, [canChooseParent, defaultParent])
  const names = (['en', 'zh', 'ja'] as const).map((value) => ({ value, label: NATIVE_NAMES[value] }))
  return (
    <>
      <Field label={t('InterfaceLanguage')}>
        <Select<Settings['language']>
          label={t('InterfaceLanguage')}
          value={settings.language}
          options={[{ value: 'system', label: t('FollowSystem') }, ...names]}
          onChange={(language) => settings.set({ language })}
        />
      </Field>
      <Field label={t('MessageLanguage')} hint={t('MessageLanguageHint')}>
        <Select<Settings['messageLanguage']>
          label={t('MessageLanguage')}
          value={settings.messageLanguage}
          options={[{ value: 'ui', label: t('SameAsInterface') }, ...names]}
          onChange={(messageLanguage) => settings.set({ messageLanguage })}
        />
      </Field>
      {canChooseParent ? (
        <Field label={t('ProjectsFolder')}>
          <div className="flex gap-2">
            <TextInput
              aria-label={t('ProjectsFolder')}
              value={settings.projectsFolder ?? ''}
              placeholder={usual ?? ''}
              onChange={(event) => settings.set({ projectsFolder: event.target.value || null })}
            />
            <Button onClick={() => void chooseParent().then((projectsFolder) => projectsFolder && settings.set({ projectsFolder }))}>{t('Browse')}</Button>
          </div>
        </Field>
      ) : null}
    </>
  )
}

function Editing() {
  const t = useT()
  const settings = useSettings()
  return (
    <>
      <Field label={t('FontSize')}>
        <NumberInput label={t('FontSize')} value={settings.fontSize} min={8} max={40} onChange={(fontSize) => settings.set({ fontSize })} className="!w-24" />
      </Field>
      <Indented>
        <Checkbox checked={settings.showHints} onChange={(showHints) => settings.set({ showHints })}>
          {t('ShowHints')}
        </Checkbox>
        <Checkbox checked={settings.wordWrap} onChange={(wordWrap) => settings.set({ wordWrap })}>
          {t('WordWrap')}
        </Checkbox>
      </Indented>
      <Field label={t('DefaultGrid')}>
        <Select
          label={t('DefaultGrid')}
          value={settings.division}
          options={DIVISIONS.map((division) => ({ value: division as number, label: `1/${division}` }))}
          onChange={(division) => settings.set({ division })}
          className="w-24"
        />
      </Field>
    </>
  )
}

const percent = (value: number) => `${Math.round(value * 100)}%`

function Playback() {
  const t = useT()
  const settings = useSettings()
  const [names, setNames] = useState<string[] | null>(null)
  useEffect(() => {
    hitSoundNames().then(setNames, (error: unknown) => console.warn('No names of the hit sounds', error))
  }, [])
  const hear = (set: number, volume = settings.hitVolume) => void hearHitSounds(set, volume).catch((error: unknown) => console.warn('No hit sound', error))
  return (
    <>
      <Field label={t('VolumeTip')}>
        <div className="flex items-center gap-3 pt-1">
          <Slider label={t('VolumeTip')} value={settings.volume} min={0} max={1} step={0.01} onChange={(volume) => settings.set({ volume })} className="grow" />
          <span className="w-9 text-right text-xs text-muted tabular-nums">{percent(settings.volume)}</span>
        </div>
      </Field>
      <Indented>
        <Checkbox checked={settings.hitSounds} onChange={(hitSounds) => settings.set({ hitSounds })}>
          {t('PlayHits')}
        </Checkbox>
      </Indented>
      <Field label={t('HitVolume')}>
        <div className="flex items-center gap-3 pt-1">
          <Slider
            label={t('HitVolume')}
            value={settings.hitVolume}
            min={0}
            max={1}
            step={0.01}
            onChange={(hitVolume) => settings.set({ hitVolume })}
            onCommit={(volume) => hear(settings.hitSoundSet, volume)}
            className="grow"
          />
          <span className="w-9 text-right text-xs text-muted tabular-nums">{percent(settings.hitVolume)}</span>
        </div>
      </Field>
      <Field label={t('HitSoundSet')}>
        <div className="flex gap-2">
          <Select
            label={t('HitSoundSet')}
            value={settings.hitSoundSet}
            options={Array.from({ length: HIT_SOUND_SETS }, (_, i) => ({ value: i, label: names?.[i] ?? String(i + 1) }))}
            onChange={(hitSoundSet) => {
              settings.set({ hitSoundSet })
              hear(hitSoundSet)
            }}
            className="grow"
          />
          <Tip text={t('Listen')}>
            <Button icon onClick={() => hear(settings.hitSoundSet)}>
              <SpeakerHigh size={15} />
            </Button>
          </Tip>
        </div>
      </Field>
      <Field label={t('Latency')} hint={t('LatencyHint')}>
        <NumberInput label={t('Latency')} value={settings.latencyMs} min={-200} max={500} step={5} onChange={(latencyMs) => settings.set({ latencyMs })} className="!w-24" />
      </Field>
      <Field label={t('Spread')} hint={t('SpreadHint')}>
        <div className="flex items-center gap-3 pt-1">
          <Slider label={t('Spread')} value={settings.spread} min={0.5} max={4} step={0.1} onChange={(spread) => settings.set({ spread })} className="grow" />
          <span className="w-9 text-right text-xs text-muted tabular-nums">×{settings.spread.toFixed(1)}</span>
        </div>
      </Field>
    </>
  )
}

function Play() {
  const t = useT()
  const settings = useSettings()
  return (
    <>
      <Checkbox checked={settings.playLyrics} onChange={(playLyrics) => settings.set({ playLyrics })}>
        {t('PlayLyrics')}
      </Checkbox>
      <Checkbox checked={settings.playStage} onChange={(playStage) => settings.set({ playStage })}>
        {t('PlayStageArt')}
      </Checkbox>
      <Checkbox checked={settings.playMovie} onChange={(playMovie) => settings.set({ playMovie })}>
        {t('PlayMovie')}
      </Checkbox>
      <Field label={t('MovieLaneOpacity')}>
        <NumberInput
          label={t('MovieLaneOpacity')}
          value={settings.movieLaneOpacity}
          min={0}
          max={100}
          step={5}
          disabled={!settings.playMovie}
          onChange={(movieLaneOpacity) => settings.set({ movieLaneOpacity })}
          className="!w-24"
        />
      </Field>
      <Checkbox checked={settings.playPicture} onChange={(playPicture) => settings.set({ playPicture })}>
        {t('PlayPicture')}
      </Checkbox>
    </>
  )
}

const parts: [name: string, licence: string, address: string][] = [
  ['OTView', 'GPL-3.0', 'https://github.com/OurTaiko/OTView'],
  ['TJAParser', 'GPL-3.0', 'https://github.com/OurTaiko/TJAParser'],
  ['Monaco Editor', 'MIT', 'https://github.com/microsoft/monaco-editor'],
  ['PixiJS', 'MIT', 'https://github.com/pixijs/pixijs'],
  ['React', 'MIT', 'https://github.com/facebook/react'],
  ['Base UI', 'MIT', 'https://github.com/mui/base-ui'],
  ['Mediabunny', 'MPL-2.0', 'https://github.com/Vanilagy/mediabunny'],
  ['ffmpeg', 'GPL', 'https://ffmpeg.org'],
  ['Phosphor Icons', 'MIT', 'https://phosphoricons.com'],
  ['Inter', 'OFL-1.1', 'https://rsms.me/inter/'],
  ['TJAAnalyzer', 'MIT', 'https://github.com/jack9966qk/TJAAnalyzer'],
]

function About() {
  const t = useT()
  const link = (address: string, text: string) => (
    <a
      href={address}
      className="rounded text-text underline decoration-line-strong underline-offset-2 hover:decoration-accent"
      onClick={(event) => {
        event.preventDefault()
        platform().openExternal(address)
      }}
    >
      {text}
    </a>
  )
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-3">
        <Logo size={28} />
        <div>
          <p className="font-semibold">OurTaikoEdit {version}</p>
          <p className="text-xs text-muted">{t('AboutLine')}</p>
        </div>
      </div>
      <p className="text-muted">{t('AboutLicence')}</p>
      <dl className="grid grid-cols-[auto_1fr] gap-x-5 gap-y-1 text-xs sm:grid-cols-[auto_1fr_auto_1fr]">
        {parts.map(([name, licence, address]) => (
          <div key={name} className="contents">
            <dt>{link(address, name)}</dt>
            <dd className="text-faint">{licence}</dd>
          </div>
        ))}
      </dl>
      <p className="text-xs text-faint">{t('AboutAssets')}</p>
    </div>
  )
}
