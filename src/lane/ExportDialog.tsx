// A video of the play scene playing itself, made by the player frame by frame. The picture in the
// dialog is the player's own: while the video is made it shows the frame being drawn.

import { Player, type Video } from 'otview'
import { useEffect, useRef, useState } from 'react'
import { useStore } from 'zustand'
import { useT } from '@/i18n'
import { platform } from '@/platform'
import { useEditor, useEditorStore } from '@/store/editor'
import { useSettings } from '@/store/settings'
import { Button, Checkbox, Dialog, Field, NumberInput, Select } from '@/ui'
import { laneOf } from './lane'
import { FPS, RATES, SIDE, SIZES, minutes, videoName } from './video'

/** A video from the playhead begins as much before it as a play does. */
const LEAD_IN = 2
const CUSTOM = -1

type Step = { kind: 'choosing' } | { kind: 'making'; done: number; since: number } | { kind: 'saving' } | { kind: 'unsaved'; video: Video; name: string }

const words = (error: unknown): string => (error instanceof Error && error.message ? error.message : String(error))

export function ExportDialog() {
  const t = useT()
  const store = useEditorStore()
  const lane = laneOf(store)
  const { phase, error: laneError } = useStore(lane.state)
  const notes = useEditor((s) => (s.analysis.chart?.notes.length ?? 0) > 0)
  const loading = useEditor((s) => s.audio.kind === 'loading')
  const settings = useSettings()
  const [size, setSize] = useState(() => SIZES.findIndex((one) => one.width === settings.videoWidth && one.height === settings.videoHeight))
  const [width, setWidth] = useState(settings.videoWidth)
  const [height, setHeight] = useState(settings.videoHeight)
  const [rate, setRate] = useState(() => (RATES.some((one) => one === settings.videoFps) ? settings.videoFps : CUSTOM))
  const [fps, setFps] = useState(settings.videoFps)
  const [fromPlayhead, setFromPlayhead] = useState(false)
  const [sounds, setSounds] = useState(settings.hitSounds)
  const [ready, setReady] = useState(false)
  const [notices, setNotices] = useState<string[]>([])
  const [error, setError] = useState<string | null>(null)
  const [step, setStep] = useState<Step>({ kind: 'choosing' })
  // (A state, not a ref: the dialog's content is put on the page only after its first effects.)
  const [host, setHost] = useState<HTMLDivElement | null>(null)
  const stop = useRef<AbortController | null>(null)

  useEffect(() => {
    if (store.getState().playing) store.do.togglePlay()
  }, [store])
  useEffect(() => {
    if (phase !== 'ready' || !host) return
    let over = false
    void lane.dress(host).then((said) => {
      if (over || !said) return
      setNotices(said)
      setReady(true)
    })
    return () => {
      over = true
      stop.current?.abort()
      setReady(false)
      lane.undress()
    }
  }, [lane, phase, host])

  const close = () => store.do.setExporting(false)
  const { player } = lane
  const begin = player?.begin ?? 0
  const from = fromPlayhead ? Math.max(begin, store.getState().playhead - LEAD_IN) : begin
  const busy = step.kind === 'making' || step.kind === 'saving'
  const refusal = !Player.canExportVideo
    ? t('VideoUnsupported')
    : phase === 'failed'
      ? t('VideoFailed', laneError)
      : !notes
        ? t('NothingToPlay')
        : loading
          ? t('VideoNoAudioYet')
          : null

  const save = async (video: Video, name: string) => {
    setStep({ kind: 'saving' })
    try {
      if (await platform().saveFile(name, video.blob)) {
        store.do.say(t('VideoDone', name))
        return close()
      }
    } catch (reason) {
      setError(t('VideoFailed', words(reason)))
    }
    // Called off, or not written: it took long to make, so it can still be saved.
    setStep({ kind: 'unsaved', video, name })
  }

  const make = async () => {
    if (!player || !ready || busy || refusal) return
    settings.set({ videoWidth: width, videoHeight: height, videoFps: fps })
    setError(null)
    const since = performance.now()
    setStep({ kind: 'making', done: 0, since })
    const abort = new AbortController()
    stop.current = abort
    try {
      const video = await player.exportVideo({ width, height, fps, from, sounds, signal: abort.signal, onProgress: (done) => setStep({ kind: 'making', done, since }) })
      const { title, chart } = store.getState().analysis
      await save(video, videoName(title, chart?.course ?? '', video.extension))
    } catch (reason) {
      setStep({ kind: 'choosing' })
      if (abort.signal.aborted) store.do.say(t('VideoCancelled'))
      else setError(words(reason) === 'VIDEO_UNSUPPORTED' ? t('VideoTooLarge') : t('VideoFailed', words(reason)))
    } finally {
      stop.current = null
    }
  }

  return (
    <Dialog
      title={t('VideoTitle')}
      width={560}
      onClose={busy ? undefined : close}
      onSubmit={() => void (step.kind === 'unsaved' ? save(step.video, step.name) : make())}
      footer={
        step.kind === 'making' ? (
          <Button onClick={() => stop.current?.abort()}>{t('VideoStop')}</Button>
        ) : (
          <>
            <Button onClick={close} disabled={busy}>
              {t('Cancel')}
            </Button>
            <Button type="submit" variant="accent" disabled={busy || (step.kind === 'choosing' && (!ready || refusal !== null))}>
              {t(step.kind === 'unsaved' ? 'VideoSaveAgain' : 'VideoExport')}
            </Button>
          </>
        )
      }
    >
      <div ref={setHost} className="relative aspect-video w-full shrink-0 overflow-hidden rounded-md bg-black" />
      {step.kind === 'choosing' ? (
        <>
          <Field label={t('VideoResolution')}>
            <Select
              label={t('VideoResolution')}
              value={size}
              options={[...SIZES.map((one, value) => ({ value, label: `${one.width} × ${one.height} (${one.name})` })), { value: CUSTOM, label: t('VideoCustom') }]}
              onChange={(next) => {
                setSize(next)
                const chosen = SIZES[next]
                if (!chosen) return
                setWidth(chosen.width)
                setHeight(chosen.height)
              }}
            />
            {size === CUSTOM ? (
              <div className="flex items-center gap-2">
                <NumberInput label={t('VideoWidth')} value={width} {...SIDE} step={2} onChange={(next) => setWidth(next - (next % 2))} />
                <span className="text-muted">×</span>
                <NumberInput label={t('VideoHeight')} value={height} {...SIDE} step={2} onChange={(next) => setHeight(next - (next % 2))} />
              </div>
            ) : null}
          </Field>
          <Field label={t('VideoFps')}>
            <div className="flex items-center gap-2">
              <Select
                label={t('VideoFps')}
                className="grow"
                value={rate}
                options={[...RATES.map((value) => ({ value: value as number, label: String(value) })), { value: CUSTOM, label: t('VideoCustom') }]}
                onChange={(next) => {
                  setRate(next)
                  if (next !== CUSTOM) setFps(next)
                }}
              />
              {rate === CUSTOM ? <NumberInput label={t('VideoFps')} value={fps} {...FPS} onChange={setFps} className="!w-24" /> : null}
            </div>
          </Field>
          <Field label={t('VideoRange')}>
            <Select
              label={t('VideoRange')}
              value={fromPlayhead ? 1 : 0}
              options={[
                { value: 0, label: t('VideoFromStart') },
                { value: 1, label: t('VideoFromPlayhead') },
              ]}
              onChange={(next) => setFromPlayhead(next === 1)}
            />
          </Field>
          <Checkbox checked={sounds} onChange={setSounds}>
            {t('VideoHitSounds')}
          </Checkbox>
          {player && ready ? <p className="text-xs text-faint">{t('VideoSpan', from.toFixed(1), minutes(player.end - from))}</p> : null}
        </>
      ) : (
        <Progress step={step} fps={fps} seconds={player ? player.end - from : 0} />
      )}
      {notices.map((notice) => (
        <p key={notice} role="status" className="text-warning">
          {notice}
        </p>
      ))}
      {(error ?? refusal) ? (
        <p role="alert" className="text-error">
          {error ?? refusal}
        </p>
      ) : null}
    </Dialog>
  )
}

function Progress({ step, fps, seconds }: { step: Exclude<Step, { kind: 'choosing' }>; fps: number; seconds: number }) {
  const t = useT()
  if (step.kind === 'unsaved') return <p role="status">{t('VideoKept')}</p>
  if (step.kind === 'saving') return <p role="status">{t('VideoSaving')}</p>
  const total = Math.ceil(seconds * fps) + 1
  const spent = (performance.now() - step.since) / 1000
  return (
    <div className="flex flex-col gap-2">
      <div role="progressbar" aria-label={t('VideoTitle')} aria-valuenow={Math.floor(step.done * 100)} className="h-1.5 overflow-hidden rounded-full bg-line-strong">
        <div className="h-full bg-accent" style={{ width: `${step.done * 100}%` }} />
      </div>
      <p className="flex justify-between text-xs text-muted tabular-nums">
        <span>{step.done > 0 ? t('VideoRendering', Math.round(step.done * total), total) : t('VideoPreparing')}</span>
        {step.done > 0.02 ? <span>{t('VideoLeft', minutes((spent / step.done) * (1 - step.done)))}</span> : null}
      </p>
    </div>
  )
}
