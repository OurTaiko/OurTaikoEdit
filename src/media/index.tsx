// Converting audio and video with ffmpeg: a list of files, one set of choices for all of them, and
// the selected file heard and cut on its waveform.

import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from 'react'
import { CaretDown, CaretRight, GearSix, Pause, Play, Plus, X } from '@phosphor-icons/react'
import { useStore } from 'zustand'
import { t as say, useT, plural, type T } from '@/i18n'
import { platform, type FfmpegStatus, type Folder, type PickedFile } from '@/platform'
import { useSettings } from '@/store/settings'
import { Button, Checkbox, cn, Dialog, Menu, NumberInput, Select, TextInput, Tip, type Option } from '@/ui'
import {
  audioEncoder,
  bitrates,
  codecName,
  commandLine,
  convertArguments,
  decide,
  defaultBitrate,
  defaultCrf,
  defaultQuality,
  findFormat,
  formats,
  FRAME_RATES,
  HEIGHTS,
  isVbr,
  isWhole,
  maxCrf,
  outputName,
  PCM_DEPTHS,
  PRESETS,
  qualities,
  SAMPLE_RATES,
  videoEncoder,
  WHOLE,
  type Kind,
  type Options,
} from './formats'
import { firstUsableAudio, type AudioTrack, type MediaInfo } from './info'
import { decodeTrack, listen, type Listening, type Track } from './preview'
import { canConvert, createSession, reason, type Item, type Session } from './session'
import { moveEnd, TrimWaveform } from './TrimWaveform'

export type TranscodeRequest = {
  files: readonly PickedFile[]
  /** An id of formats.ts; the settings' last one when absent. */
  format?: string
  /** Told of each file made; when it is given, the files go here instead of to the person. */
  onMade?: (name: string, data: Uint8Array) => void | Promise<void>
}

const MEDIA = 'mp3,m4a,aac,opus,ogg,oga,flac,wav,aif,aiff,wma,alac,ac3,mka,mp4,m4v,mov,mkv,webm,avi,wmv,flv,mpg,mpeg,ts,ogv,3gp'.split(',')
const ACCEPT = ['audio/*', 'video/*', ...MEDIA.map((extension) => `.${extension}`)].join(',')
const isMedia = (name: string) => MEDIA.includes(name.slice(name.lastIndexOf('.') + 1).toLowerCase())

const megabytes = (bytes: number) => `${(bytes / 1048576).toFixed(1).replace(/\.0$/, '')} MB`

function clock(seconds: number): string {
  const tenths = Math.floor(Math.max(0, seconds) * 10 + 1e-6)
  const pad = (n: number) => String(n).padStart(2, '0')
  const minutes = Math.floor(tenths / 600)
  const rest = `${pad(Math.floor(tenths / 10) % 60)}.${tenths % 10}`
  return minutes >= 60 ? `${Math.floor(minutes / 60)}:${pad(minutes % 60)}:${rest}` : `${minutes}:${rest}`
}

const channelName = (t: T, track: AudioTrack) =>
  track.channels === 1 ? t('Mono') : track.channels === 2 ? t('Stereo') : track.channels === 0 ? '' : track.layout || t('ChannelsN', track.channels)

function describe(t: T, info: MediaInfo, name: string): string {
  const usable = info.audio[firstUsableAudio(info)]
  const bad = info.audio.filter((track) => track.unsupported).map((track) => track.codec.toUpperCase())
  return [
    /\.([^.]+)$/.exec(name)?.[1].toUpperCase(),
    info.duration ? clock(info.duration) : '',
    info.video ? `${info.video.codec.toUpperCase()} ${info.video.width}×${info.video.height}${info.video.fps ? ` ${info.video.fps}fps` : ''}` : '',
    usable ? [usable.codec.toUpperCase(), usable.sampleRate ? `${usable.sampleRate / 1000}kHz` : '', channelName(t, usable)].filter(Boolean).join(' ') : '',
    info.audio.length > 1 ? t('TranscodeTracks', info.audio.length) : '',
    bad.length > 0 ? t('TranscodeUndecodable', bad.join(', ')) : '',
  ]
    .filter(Boolean)
    .join(' · ')
}

function statusText(t: T, item: Item): string {
  switch (item.status) {
    case 'reading':
      return t('TranscodeReading')
    case 'unreadable':
    case 'failed':
      return item.error ?? ''
    case 'waiting':
      return t('TranscodeWaiting')
    case 'running':
      return t('TranscodeRunning', Math.floor(item.progress * 100))
    case 'done':
      return t('TranscodeDoneAs', item.output ?? '')
    case 'cancelled':
      return t('TranscodeCancelledOne')
    case 'ready':
      return isWhole(item.trim) ? '' : t('TranscodeTrimmed', clock(item.trim.start), clock(item.trim.end ?? item.info?.duration ?? 0))
  }
}

/** What will be done to the selected file, in words. */
function plan(t: T, kind: Kind, info: MediaInfo, options: Options): string {
  const { source, audioCopy, videoCopy } = decide(kind, info, options)
  const { isVideo } = findFormat(kind, options.format)
  const said: string[] = []
  if (!isVideo && info.video) said.push(t('PlanExtract'))
  if (isVideo && !info.video) said.push(t('PlanNoPicture'))
  if (!source) said.push(t(info.audio.length === 0 ? 'PlanNoAudio' : 'PlanNoUsableAudio'))
  else said.push(audioCopy ? t('PlanAudioCopy') : t('PlanAudioEncode', codecName(audioEncoder(kind, options))))
  if (isVideo && info.video) said.push(videoCopy ? t('PlanVideoCopy') : t('PlanVideoEncode', codecName(videoEncoder(kind, options)!)))
  return said.join(t('PlanSeparator'))
}

/** The media files right in a folder, as if they had been picked. */
async function filesOf(folder: Folder): Promise<PickedFile[]> {
  return (await folder.list()).filter(isMedia).map((name) => ({
    name,
    path: folder.path && platform().kind === 'desktop' ? `${folder.path}${folder.path.includes('\\') ? '\\' : '/'}${name}` : null,
    async bytes() {
      const data = await folder.read(name)
      if (!data) throw new Error(say('FileMissing', name))
      return data
    },
  }))
}

export function TranscodeView({ request, onClose }: { request: TranscodeRequest | null; onClose: () => void }) {
  return request ? <Converter request={request} onClose={onClose} /> : null
}

function Converter({ request, onClose }: { request: TranscodeRequest; onClose: () => void }) {
  const t = useT()
  const [session, setSession] = useState<Session | null>(null)
  const [question, setQuestion] = useState<{ name: string; answer: (yes: boolean) => void } | null>(null)

  useEffect(() => {
    const made = createSession({
      platform: platform(),
      format: request.format ?? useSettings.getState().transcodeFormat,
      onFormat: (transcodeFormat) => useSettings.getState().set({ transcodeFormat }),
      onMade: request.onMade,
      mayReplace: (name) =>
        new Promise((resolve) =>
          setQuestion({
            name,
            answer(yes) {
              setQuestion(null)
              resolve(yes)
            },
          }),
        ),
    })
    setSession(made)
    made.add(request.files)
    void made.look()
    return () => made.dispose()
  }, [request])

  if (!session) return null
  return (
    <>
      <Window session={session} handsOver={request.onMade !== undefined} onClose={onClose} />
      {question ? (
        <Dialog
          title={t('TranscodeOverwriteTitle')}
          width={420}
          onClose={() => question.answer(false)}
          onSubmit={() => question.answer(true)}
          footer={
            <>
              <Button onClick={() => question.answer(false)}>{t('Cancel')}</Button>
              <Button variant="accent" type="submit">
                {t('TranscodeOverwriteYes')}
              </Button>
            </>
          }
        >
          <p className="text-muted">{t('TranscodeOverwrite', question.name)}</p>
        </Dialog>
      ) : null}
    </>
  )
}

function Window({ session, handsOver, onClose }: { session: Session; handsOver: boolean; onClose: () => void }) {
  const t = useT()
  const { items, selected, engine, running, ended } = useStore(session)
  const [over, setOver] = useState(false)
  const [dropError, setDropError] = useState<string | null>(null)
  const item = items.find((each) => each.id === selected) ?? null

  const add = async () => {
    const files = await platform().pickFiles({ accept: ACCEPT, multiple: true })
    if (files) session.add(files)
  }
  const drop = async (event: DragEvent) => {
    event.preventDefault()
    setOver(false)
    if (running) return
    const reading = platform().readDrop(event.dataTransfer)
    try {
      setDropError(null)
      const { folders, files } = await reading
      const inside = (await Promise.all(folders.map(filesOf))).flat()
      // Files of a folder come named after it (`folder/sub/file.ogg`): only its media, as above.
      session.add([...files.filter((file) => !file.name.includes('/') || isMedia(file.name)), ...inside])
    } catch (error) {
      setDropError(reason(error))
    }
  }

  const result = running
    ? t('TranscodeRunningN', running.index + 1, running.count)
    : !ended
      ? ''
      : ended.stopped
        ? t('TranscodeStopped', ended.done)
        : ended.failed > 0
          ? t('TranscodeFinishedFailed', ended.done, ended.failed)
          : plural('TranscodeFinished', ended.done)
  const missing = engine.state === 'missing' && platform().ffmpeg.kind === 'native'

  return (
    <Dialog
      title={t('TranscodeTitle')}
      width={1080}
      onClose={running ? undefined : onClose}
      footer={
        missing ? undefined : (
          <>
            <EngineLine session={session} />
            <span role="status" className="mr-auto min-w-0 self-center truncate text-muted">
              {result}
            </span>
            {running ? (
              <Button onClick={session.stop}>{t('Cancel')}</Button>
            ) : (
              <Button variant="accent" data-autofocus disabled={engine.state !== 'ready' || !items.some(canConvert)} onClick={() => void session.start()}>
                {t('TranscodeStart')}
              </Button>
            )}
          </>
        )
      }
    >
      {missing ? (
        <NeedsFfmpeg session={session} error={engine.error} />
      ) : (
        <div
          onDragOver={(event) => {
            event.preventDefault()
            event.dataTransfer.dropEffect = running ? 'none' : 'copy'
            setOver(!running)
          }}
          onDragLeave={(event) => !event.currentTarget.contains(event.relatedTarget as Node | null) && setOver(false)}
          onDrop={(event) => void drop(event)}
          className={cn('-m-4 grid h-[min(44rem,calc(100dvh-9rem))] grid-cols-[19rem_minmax(0,1fr)] max-md:h-auto max-md:grid-cols-1', over && 'outline-2 -outline-offset-2 outline-ka')}
        >
          <div className="flex min-h-0 flex-col border-r border-line max-md:border-r-0 max-md:border-b">
            <div className="flex items-center gap-1 py-2 pr-2 pl-4">
              <h2 className="mr-auto font-semibold">{t('TranscodeFiles')}</h2>
              {items.length > 0 ? (
                <Button variant="ghost" small disabled={running !== null} onClick={session.clear}>
                  {t('TranscodeClear')}
                </Button>
              ) : null}
              <Button variant="ghost" small disabled={running !== null} onClick={() => void add()}>
                <Plus size={12} />
                {t('TranscodeAdd')}
              </Button>
            </div>
            {dropError ? <p className="px-4 pb-2 text-xs text-error">{dropError}</p> : null}
            {items.length === 0 ? (
              <div className="mx-4 mb-4 rounded-md border border-line-strong px-4 py-8 text-center">
                <p>{t('TranscodeEmpty')}</p>
                <p className="text-xs text-muted">{t('TranscodeEmptyHint')}</p>
              </div>
            ) : (
              <ul className="flex min-h-0 flex-col gap-0.5 overflow-auto px-2 pb-2">
                {items.map((each) => (
                  <FileRow key={each.id} item={each} selected={each === item} onSelect={() => session.select(each.id)} onRemove={() => session.remove(each.id)} />
                ))}
              </ul>
            )}
          </div>
          <fieldset disabled={running !== null} className="flex min-h-0 min-w-0 flex-col gap-5 overflow-auto p-4">
            <Choices session={session} item={item} handsOver={handsOver} />
          </fieldset>
        </div>
      )}
    </Dialog>
  )
}

function FileRow({ item, selected, onSelect, onRemove }: { item: Item; selected: boolean; onSelect: () => void; onRemove: () => void }) {
  const t = useT()
  const bad = item.status === 'failed' || item.status === 'unreadable'
  const said = statusText(t, item)
  return (
    <li className={cn('flex items-start rounded-md', selected ? 'bg-active' : 'hover:bg-hover')}>
      <button type="button" aria-pressed={selected} onClick={onSelect} className="flex min-w-0 flex-1 flex-col px-2 py-1.5 text-left">
        <span className="w-full truncate font-medium" title={item.file.path ?? item.file.name}>
          {item.file.name}
        </span>
        {item.info ? <span className="w-full text-xs text-muted">{describe(t, item.info, item.file.name)}</span> : null}
        {item.status === 'running' ? <Bar done={item.progress} /> : null}
        {said ? <span className={cn('w-full text-xs [overflow-wrap:anywhere] whitespace-pre-line', bad ? 'text-error' : 'text-ka')}>{said}</span> : null}
      </button>
      <Tip text={t('TranscodeRemove')}>
        <Button variant="ghost" icon small className="m-1" disabled={item.status === 'running'} onClick={onRemove}>
          <X size={12} />
        </Button>
      </Tip>
    </li>
  )
}

const Bar = ({ done }: { done: number }) => (
  <span role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(done * 100)} className="my-1 block h-1 w-full overflow-hidden rounded-full bg-line-strong">
    <span className="block h-full bg-ka" style={{ width: `${done * 100}%` }} />
  </span>
)

/** Which ffmpeg does the work, or how far it is loaded; on the desktop, another one can be used. */
function EngineLine({ session }: { session: Session }) {
  const t = useT()
  const { engine, ffmpeg } = useStore(session)
  const { tools } = platform().ffmpeg
  const [status, setStatus] = useState<FfmpegStatus | null>(null)
  const [offer, setOffer] = useState<{ version: string; size: number } | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!tools || engine.state !== 'ready') return
    let gone = false
    void tools.status().then(async (now) => {
      if (gone) return
      setStatus(now)
      if (now.origin !== 'downloaded') return setOffer(null)
      // Only a hint: without the network the one that is there does.
      const newer = await tools.offer().catch(() => null)
      if (!gone) setOffer(newer)
    })
    return () => {
      gone = true
    }
  }, [tools, engine.state, ffmpeg])

  const manage = async (work: () => Promise<unknown>) => {
    setError(null)
    try {
      await work()
      await session.look()
    } catch (failed) {
      setError(reason(failed))
    }
  }

  if (engine.state === 'missing')
    return (
      <div className="flex min-w-0 items-center gap-2 text-error">
        <span className="truncate" title={engine.error ?? undefined}>
          {engine.error ?? t('FfmpegMissing')}
        </span>
        <Button onClick={() => void session.download()}>{t('TryAgain')}</Button>
      </div>
    )
  if (engine.state === 'loading')
    return (
      <div className="flex w-64 flex-col justify-center text-xs text-muted">
        {engine.total > 0 ? t('FfmpegDownloading', megabytes(engine.done), megabytes(engine.total)) : t('FfmpegChecking')}
        <Bar done={engine.total > 0 ? engine.done / engine.total : 0} />
      </div>
    )
  return (
    <div className="flex min-w-0 items-center gap-1 text-xs text-faint">
      <span className={cn('max-w-md truncate', error && 'text-error')} title={error ?? ffmpeg}>
        {error ?? ffmpeg}
      </span>
      {offer ? (
        <Button variant="ghost" small onClick={() => void session.download()}>
          {t('FfmpegUpdate', offer.version, megabytes(offer.size))}
        </Button>
      ) : null}
      {tools ? (
        <Menu
          trigger={
            <Button variant="ghost" icon small aria-label={t('FfmpegProgram')}>
              <GearSix size={14} />
            </Button>
          }
          items={[
            { label: t('FfmpegChoose'), onSelect: () => void manage(() => tools.choose()) },
            { label: t('FfmpegUseDownloaded'), disabled: status?.origin !== 'chosen', onSelect: () => void manage(() => tools.forget()) },
            { label: t('FfmpegRemoveTitle'), disabled: !status?.downloaded, onSelect: () => void manage(() => tools.remove()) },
          ]}
        />
      ) : null}
    </div>
  )
}

function NeedsFfmpeg({ session, error }: { session: Session; error: string | null }) {
  const t = useT()
  const tools = platform().ffmpeg.tools!
  const [status, setStatus] = useState<FfmpegStatus | null>(null)
  const [size, setSize] = useState<number | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  useEffect(() => {
    let gone = false
    void tools.status().then((now) => {
      if (gone) return
      setStatus(now)
      if (now.downloadable)
        tools.offer().then(
          (offer) => !gone && setSize(offer?.size ?? null),
          (cause: unknown) => !gone && setFailed(say('FfmpegManifestFailed', reason(cause))),
        )
    })
    return () => {
      gone = true
    }
  }, [tools])
  const said = error ?? failed
  const choose = async () => {
    try {
      if (await tools.choose()) await session.look()
    } catch (cause) {
      setFailed(reason(cause))
    }
  }
  return (
    <div className="mx-auto flex max-w-xl flex-col gap-3 py-8">
      <h2 className="text-base font-semibold">{t('FfmpegNeededTitle')}</h2>
      <p className="text-muted">{t('FfmpegNeeded')}</p>
      {status && !status.downloadable ? <p className="text-muted">{t('FfmpegNoPackage')}</p> : null}
      {said ? <p className="whitespace-pre-line text-error">{said}</p> : null}
      <div className="flex flex-wrap gap-2">
        {status?.downloadable ? (
          <Button variant="accent" onClick={() => void session.download()}>
            {size ? t('FfmpegDownload', megabytes(size)) : t('FfmpegDownloadShort')}
          </Button>
        ) : null}
        <Button onClick={() => void choose()}>{t('FfmpegChoose')}</Button>
      </div>
      {status?.downloadable ? <p className="text-xs text-faint">{t('FfmpegLicense')}</p> : null}
    </div>
  )
}

// ---- The choices

const Group = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="flex flex-col gap-2">
    <h3 className="font-semibold">{title}</h3>
    {children}
  </section>
)
const Row = ({ children }: { children: ReactNode }) => <div className="grid grid-cols-3 gap-3 max-lg:grid-cols-2 max-sm:grid-cols-1">{children}</div>
const Labelled = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="flex min-w-0 flex-col gap-1">
    <span className="truncate text-xs text-muted" title={label}>
      {label}
    </span>
    {children}
  </div>
)

function Pick<V extends string | number>({ label, value, options, onChange }: { label: string; value: V; options: readonly Option<V>[]; onChange: (value: V) => void }) {
  return (
    <Labelled label={label}>
      <Select label={label} value={value} options={options} onChange={onChange} className="w-full" />
    </Labelled>
  )
}

/** Null is "keep as is"; a list's value cannot be null. */
const KEEP = -1
function PickOrKeep({ label, value, values, name, onChange }: { label: string; value: number | null; values: readonly number[]; name: (value: number) => string; onChange: (value: number | null) => void }) {
  const t = useT()
  const options = [{ value: KEEP, label: t('KeepAsIs') }, ...values.map((each) => ({ value: each, label: name(each) }))]
  return <Pick label={label} value={value ?? KEEP} options={options} onChange={(next) => onChange(next === KEEP ? null : next)} />
}

/** A number with halves, put in range when it is left. */
function Halves({ label, value, min, max, onChange }: { label: string; value: number; min: number; max: number; onChange: (value: number) => void }) {
  const [typed, setTyped] = useState<string | null>(null)
  return (
    <Labelled label={label}>
      <TextInput
        type="number"
        aria-label={label}
        min={min}
        max={max}
        step={0.5}
        value={typed ?? value}
        className="tabular-nums"
        onChange={(event) => {
          setTyped(event.target.value)
          const next = event.target.valueAsNumber
          if (Number.isFinite(next) && next >= min && next <= max) onChange(next)
        }}
        onBlur={(event) => {
          const next = event.target.valueAsNumber
          if (Number.isFinite(next)) onChange(Math.min(Math.max(next, min), max))
          setTyped(null)
        }}
      />
    </Labelled>
  )
}

function Choices({ session, item, handsOver }: { session: Session; item: Item | null; handsOver: boolean }) {
  const t = useT()
  const { options, folder } = useStore(session)
  const [more, setMore] = useState(false)
  const { kind } = platform().ffmpeg
  const set = session.choose
  const format = findFormat(kind, options.format)
  const audio = audioEncoder(kind, options)
  const video = videoEncoder(kind, options)
  const encodesAudio = options.audioCodec !== 'copy'
  const encodesVideo = format.isVideo && options.videoCodec !== 'copy'
  const rates = bitrates(audio)
  const levels = qualities(audio)
  const vbr = isVbr(audio, options)
  const encoders = (codecs: readonly string[]) => [
    { value: 'auto', label: t('CodecAuto') },
    ...codecs.map((codec) => ({ value: codec, label: codecName(codec) })),
    { value: 'copy', label: t('CodecCopy') },
  ]
  const info = item?.info ?? null
  const tracks = info?.audio.map((track, i) => ({
    value: i,
    label: [`#${i + 1} ${track.codec.toUpperCase()}`, track.language, channelName(t, track), track.unsupported ? t('TranscodeCannotDecode') : ''].filter(Boolean).join(' · '),
  }))
  const command = useMemo(
    () => (item && info ? commandLine(convertArguments(kind, info, options, item.trim, item.file.path ?? item.file.name, outputName(item.file.name, format, new Set()))) : ''),
    [kind, item, info, options, format],
  )

  return (
    <>
      <Group title={t('TranscodeFormat')}>
        <Select
          label={t('TranscodeFormat')}
          value={options.format}
          options={formats(kind).map((each) => ({ value: each.id, label: each.isVideo ? t('TranscodeVideoFormat', each.label) : each.label }))}
          onChange={(id) => set({ format: id })}
          className="w-full"
        />
        {info ? <p className="text-muted">{plan(t, kind, info, options)}</p> : null}
      </Group>

      {item && info && info.duration ? <Range key={item.id} session={session} item={item} info={info} duration={info.duration} audioIndex={decide(kind, info, options).audioIndex} /> : null}

      <Group title={t('TranscodeAudio')}>
        <Row>
          {tracks && tracks.length > 1 ? (
            <Pick label={t('TranscodeTrack')} value={decide(kind, info!, options).audioIndex} options={tracks} onChange={(audioTrack) => set({ audioTrack })} />
          ) : null}
          <Pick label={t('TranscodeEncoder')} value={options.audioCodec} options={encoders(format.audioCodecs)} onChange={(audioCodec) => set({ audioCodec })} />
          {encodesAudio ? (
            <>
              {rates && levels ? (
                <Pick
                  label={t('TranscodeRateMode')}
                  value={vbr ? 'vbr' : 'cbr'}
                  options={[
                    { value: 'vbr', label: t('TranscodeVbr') },
                    { value: 'cbr', label: t('TranscodeCbr') },
                  ]}
                  onChange={(mode) => set({ vbr: mode === 'vbr' })}
                />
              ) : null}
              {levels && vbr ? <Pick label={t('TranscodeQuality')} value={options.quality ?? defaultQuality(audio)} options={levels} onChange={(quality) => set({ quality })} /> : null}
              {rates && !vbr ? (
                <Pick
                  label={t('TranscodeBitrate')}
                  value={options.bitrate ?? defaultBitrate(audio)}
                  options={rates.map((rate) => ({ value: rate, label: `${rate} kbps` }))}
                  onChange={(bitrate) => set({ bitrate })}
                />
              ) : null}
              {audio === 'flac' ? (
                <Pick
                  label={t('TranscodeFlacLevel')}
                  value={options.flacLevel}
                  options={Array.from({ length: 9 }, (_, n) => ({ value: n, label: n === 0 ? t('FlacFastest', n) : n === 5 ? t('ChoiceDefault', n) : n === 8 ? t('FlacSmallest', n) : String(n) }))}
                  onChange={(flacLevel) => set({ flacLevel })}
                />
              ) : null}
              {audio === 'pcm' ? (
                <Pick
                  label={t('TranscodeDepth')}
                  value={options.pcmDepth}
                  options={PCM_DEPTHS.map((depth, i) => ({ value: depth, label: ['16 bit', '24 bit', t('PcmFloat')][i] }))}
                  onChange={(pcmDepth) => set({ pcmDepth })}
                />
              ) : null}
              {audio !== 'libopus' && audio !== 'opus' ? (
                <PickOrKeep label={t('TranscodeSampleRate')} value={options.sampleRate} values={SAMPLE_RATES} name={(rate) => `${rate / 1000} kHz`} onChange={(sampleRate) => set({ sampleRate })} />
              ) : null}
              <PickOrKeep label={t('TranscodeChannels')} value={options.channels} values={[1, 2]} name={(count) => t(count === 1 ? 'Mono' : 'Stereo')} onChange={(channels) => set({ channels })} />
            </>
          ) : null}
        </Row>
      </Group>

      {format.isVideo && video ? (
        <Group title={t('TranscodeVideo')}>
          <Row>
            <Pick label={t('TranscodeEncoder')} value={options.videoCodec} options={encoders(format.videoCodecs)} onChange={(videoCodec) => set({ videoCodec })} />
            {encodesVideo ? (
              <>
                <Labelled label={t('TranscodeCrf')}>
                  <NumberInput label={t('TranscodeCrf')} value={options.crf ?? defaultCrf(video)} min={0} max={maxCrf(video)} onChange={(crf) => set({ crf })} />
                </Labelled>
                {video === 'libx264' ? (
                  <Pick
                    label={t('TranscodePreset')}
                    value={options.preset ?? 'medium'}
                    options={PRESETS.map((preset) => ({ value: preset, label: preset === 'medium' ? t('ChoiceDefault', preset) : preset }))}
                    onChange={(preset) => set({ preset })}
                  />
                ) : null}
                <PickOrKeep label={t('VideoResolution')} value={options.height} values={HEIGHTS} name={(height) => `${height}p`} onChange={(height) => set({ height })} />
                <PickOrKeep label={t('VideoFps')} value={options.fps} values={FRAME_RATES} name={(fps) => `${fps} fps`} onChange={(fps) => set({ fps })} />
              </>
            ) : null}
          </Row>
        </Group>
      ) : null}

      <section className="flex flex-col gap-3">
        <button type="button" aria-expanded={more} onClick={() => setMore(!more)} className="flex items-center gap-1.5 self-start font-semibold">
          {more ? <CaretDown size={12} /> : <CaretRight size={12} />}
          {t('TranscodeMore')}
        </button>
        {more ? (
          <>
            {encodesAudio ? (
              <>
                <Row>
                  <Halves label={t('TranscodeVolume')} value={options.volumeDb} min={-30} max={30} onChange={(volumeDb) => set({ volumeDb })} />
                  <Halves label={t('TranscodeFadeIn')} value={options.fadeIn} min={0} max={60} onChange={(fadeIn) => set({ fadeIn })} />
                  <Halves label={t('TranscodeFadeOut')} value={options.fadeOut} min={0} max={60} onChange={(fadeOut) => set({ fadeOut })} />
                </Row>
                <Checkbox checked={options.normalize} onChange={(normalize) => set({ normalize })}>
                  {t('TranscodeNormalize')}
                </Checkbox>
              </>
            ) : null}
            <Checkbox checked={options.keepMetadata} onChange={(keepMetadata) => set({ keepMetadata })}>
              {t('TranscodeKeepMetadata')}
            </Checkbox>
            <p className="text-xs text-faint">{t('TranscodeCopyNote')}</p>
            <Labelled label={t('TranscodeExtra')}>
              <TextInput aria-label={t('TranscodeExtra')} value={options.extra} placeholder="-metadata title=…" className="font-mono" onChange={(event) => set({ extra: event.target.value })} />
            </Labelled>
            {command ? (
              <Labelled label={t('TranscodeCommand')}>
                <code className="font-mono text-xs [overflow-wrap:anywhere] text-muted">{command}</code>
              </Labelled>
            ) : null}
          </>
        ) : null}
      </section>

      {!handsOver && platform().folders.canPick ? (
        <Group title={t('TranscodeOutput')}>
          <div className="flex items-center gap-2">
            <span className={cn('min-w-0 flex-1 truncate', !folder && 'text-muted')} title={folder?.path ?? undefined}>
              {folder ? (folder.path ?? folder.name) : t('TranscodeAskEach')}
            </span>
            {folder ? (
              <Button variant="ghost" onClick={() => session.setFolder(null)}>
                {t('TranscodeAskEach')}
              </Button>
            ) : null}
            <Button onClick={() => void platform().folders.pick().then((picked) => picked && session.setFolder(picked))}>{t('TranscodeChooseFolder')}</Button>
          </div>
        </Group>
      ) : null}
    </>
  )
}

/** The selected file heard, and cut on its waveform. */
function Range({ session, item, info, duration, audioIndex }: { session: Session; item: Item; info: MediaInfo; duration: number; audioIndex: number }) {
  const t = useT()
  const volume = useSettings((settings) => settings.volume)
  const [track, setTrack] = useState<Track | null>(null)
  const [said, setSaid] = useState<string | null>(null)
  const [position, setPosition] = useState(item.trim.start)
  const [playing, setPlaying] = useState(false)
  const listening = useRef<Listening | null>(null)
  const usable = info.audio[audioIndex] && !info.audio[audioIndex].unsupported

  useEffect(() => {
    if (!usable) return
    const loading = new AbortController()
    setTrack(null)
    setSaid(null)
    decodeTrack(platform().ffmpeg, item.file, audioIndex, loading.signal).then(setTrack, (error: unknown) => {
      if (!loading.signal.aborted) setSaid(reason(error))
    })
    return () => loading.abort()
  }, [item.file, audioIndex, usable])

  const pause = useCallback(() => {
    listening.current?.stop()
    listening.current = null
    setPlaying(false)
  }, [])
  useEffect(() => pause, [pause, track])
  useEffect(() => listening.current?.setVolume(volume), [volume])
  // Converting takes the machine; what plays is stopped for it.
  const busy = useStore(session, (state) => state.running !== null)
  useEffect(() => {
    if (busy) pause()
  }, [busy, pause])

  useEffect(() => {
    if (!playing) return
    let frame = requestAnimationFrame(function draw() {
      if (listening.current) setPosition(listening.current.position())
      frame = requestAnimationFrame(draw)
    })
    return () => cancelAnimationFrame(frame)
  }, [playing])

  const play = (from: number) => {
    if (!track) return
    pause()
    const end = Math.min(item.trim.end ?? duration, track.duration)
    // From the part's start when the position is outside it.
    const start = from < item.trim.start || from >= end - 0.05 ? item.trim.start : from
    setPosition(start)
    listening.current = listen(track, start, end, volume, () => {
      listening.current = null
      setPlaying(false)
      setPosition(end)
    })
    setPlaying(true)
  }
  const trim = (next: Item['trim']) => {
    pause()
    session.trim(item.id, next)
  }

  return (
    <Group title={t('TranscodeRange')}>
      <TrimWaveform
        label={t('TranscodeWave')}
        peaks={track?.peaks ?? null}
        duration={duration}
        trim={item.trim}
        position={position}
        onTrim={trim}
        onSeek={(time) => (playing ? play(time) : setPosition(time))}
      />
      <div className="flex flex-wrap items-center gap-2">
        <Tip text={t(playing ? 'PreviewPauseTip' : 'PreviewPlayTip')}>
          <Button icon disabled={!track} onClick={() => (playing ? pause() : play(position))}>
            {playing ? <Pause size={14} weight="fill" /> : <Play size={14} weight="fill" />}
          </Button>
        </Tip>
        <Button onClick={() => trim(moveEnd(item.trim, 'start', position, duration))}>{t('TrimStartHere')}</Button>
        <Button onClick={() => trim(moveEnd(item.trim, 'end', position, duration))}>{t('TrimEndHere')}</Button>
        {isWhole(item.trim) ? null : (
          <Button variant="ghost" onClick={() => trim(WHOLE)}>
            {t('TrimWhole')}
          </Button>
        )}
        <span className="text-xs text-muted tabular-nums">
          {said ?? (!usable ? t('PlanNoUsableAudio') : !track ? t('PreviewLoading') : clock(position))}
          {isWhole(item.trim) ? '' : ` · ${t('TranscodeTrimmed', clock(item.trim.start), clock(item.trim.end ?? duration))}`}
        </span>
      </div>
    </Group>
  )
}
