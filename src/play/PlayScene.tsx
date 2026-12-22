// The play scene, over the whole editor: the chart played as in the game, by hand or by itself,
// from where the editor asked for.

import { ArrowClockwise, CaretLeft, Pause, Play } from '@phosphor-icons/react'
import type { Result } from 'otview'
import { useEffect, useRef, useState, type MouseEvent, type PointerEvent } from 'react'
import { useStore } from 'zustand'
import { useT } from '@/i18n'
import { useEditor, useEditorStore } from '@/store/editor'
import { Button, Tip, cn } from '@/ui'
import { drumKey, drumZone } from './drum'
import { laneOf, type Lane } from '@/lane'
import { LivePlay } from './live'

/** How long what a file is refused for stays over the picture. */
const NOTICE_MS = 9000
/** A chart whose play begins within this of the place asked for is played whole. */
const NEAR_BEGINNING = 2

export function PlayScene() {
  const store = useEditorStore()
  const lane = laneOf(store)
  const t = useT()
  const scene = useRef<HTMLDivElement>(null)
  const [host, setHost] = useState<HTMLDivElement | null>(null)
  const { phase, error, player } = useStore(lane.state)
  const [notices, setNotices] = useState<string[]>([])
  const [begun, setBegun] = useState<LivePlay | null>(null)
  const live = begun?.under ? begun : null
  const play = useEditor((s) => s.play)

  // What had the focus has it again afterwards.
  useEffect(() => {
    const back = document.activeElement instanceof HTMLElement ? document.activeElement : null
    scene.current?.focus()
    return () => back?.focus({ preventScroll: true })
  }, [])

  // The picture is dressed and the play begun once; the scene's end puts everything back.
  useEffect(() => {
    if (phase !== 'ready' || !host || !play) return
    let over = false
    let live: LivePlay | null = null
    void lane.dress(host).then((said) => {
      if (over || !said || !lane.player || !lane.chart) return
      if (said.length > 0) store.do.say(said.join(' '))
      setNotices(said)
      const whole = play.from <= lane.player.begin + NEAR_BEGINNING
      live = LivePlay.begin(lane.player, lane.chart, { from: whole ? null : play.from, auto: play.auto, route: store.getState().route })
      setBegun(live)
      if (live) return
      store.do.say(t('NothingToPlay'))
      store.do.closePlay()
    })
    return () => {
      over = true
      live?.end()
      setBegun(null)
      lane.undress()
    }
    // `t` only words a message.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store, lane, phase, host, play])

  useEffect(() => {
    if (notices.length === 0) return
    const timer = setTimeout(() => setNotices([]), NOTICE_MS)
    return () => clearTimeout(timer)
  }, [notices])

  useKeys(lane, live, () => store.do.closePlay())
  const back = () => store.do.closePlay()
  const paused = live !== null && player !== null && !player.playing && !player.ended

  return (
    <div ref={scene} tabIndex={-1} className="relative h-full touch-none overflow-hidden bg-black outline-none">
      <div ref={setHost} className="absolute inset-0" />
      <Drum live={live} />
      {phase !== 'ready' || !live ? (
        <p role="status" className="absolute inset-x-0 top-1/2 -translate-y-1/2 text-center text-muted">
          {phase === 'failed' ? t('CannotPlay', error) : t('PlayPreparing')}
        </p>
      ) : null}
      {notices.length > 0 ? (
        <div role="status" className="absolute top-3 left-1/2 max-w-[min(40rem,90%)] -translate-x-1/2 rounded-md border border-line-strong bg-raised px-3 py-2 text-warning shadow-xl pointer-coarse:top-14">
          {notices.map((notice) => (
            <p key={notice}>{notice}</p>
          ))}
        </div>
      ) : null}
      {paused ? (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <p role="status" className="rounded-xl border border-line-strong bg-panel/90 px-8 py-4 text-xl font-semibold shadow-2xl">
            {t('PlayPaused')}
          </p>
        </div>
      ) : null}
      {live && player?.ended && player.result ? <ResultCard result={player.result} onRestart={() => live.restart()} onBack={back} /> : null}
      <Bar lane={lane} live={live} paused={paused} ended={player?.ended ?? false} onBack={back} />
    </div>
  )
}

/** The scene has the keyboard: D K ka, F J don, Space, R, Tab, Esc. */
function useKeys(lane: Lane, live: LivePlay | null, onBack: () => void): void {
  const back = useRef(onBack)
  back.current = onBack
  useEffect(() => {
    const press = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return
      const drum = drumKey(event.code)
      const act = drum
        ? () => live?.hit(drum, event.timeStamp)
        : event.code === 'Space'
          ? () => live && togglePause(lane)
          : event.code === 'KeyR'
            ? () => live?.restart()
            : event.code === 'Tab'
              ? () => live?.setAuto(!live.auto)
              : event.code === 'Escape'
                ? () => back.current()
                : null
      if (!act) return
      event.preventDefault()
      event.stopPropagation()
      if (!event.repeat) act()
    }
    // In the capture phase: a press is the drum's before it is a button's or the code's.
    window.addEventListener('keydown', press, true)
    const hidden = () => document.hidden && live && lane.player?.pause()
    document.addEventListener('visibilitychange', hidden)
    return () => {
      window.removeEventListener('keydown', press, true)
      document.removeEventListener('visibilitychange', hidden)
    }
  }, [lane, live])
}

function togglePause({ player }: Lane): void {
  if (player && !player.state.ended) player.toggle()
}

/** Fingers (or the mouse) on the picture: ka at its sides, don in the middle. */
function Drum({ live }: { live: LivePlay | null }) {
  const t = useT()
  const [lit, setLit] = useState<Record<number, number>>({})
  const press = (event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return
    const box = event.currentTarget.getBoundingClientRect()
    const { zone, press: drum } = drumZone((event.clientX - box.left) / box.width)
    if (live?.hit(drum, event.timeStamp)) setLit((now) => ({ ...now, [zone]: (now[zone] ?? 0) + 1 }))
  }
  return (
    <div aria-label={t('PlayDrum')} role="img" onPointerDown={press} className="absolute inset-0 grid touch-none grid-cols-4">
      {[0, 1, 2, 3].map((zone) => (
        <span
          key={zone}
          className={cn(
            'pointer-events-none hidden items-end justify-center self-end border-line-strong/40 pb-6 text-sm font-semibold text-text/50 pointer-coarse:flex',
            'h-2/5 border-t bg-gradient-to-t to-transparent',
            zone === 0 || zone === 3 ? 'from-ka/30' : 'from-accent/30',
            zone < 3 && 'border-r',
          )}
        >
          {/* Lit again by each press: another element starts its animation over. */}
          {lit[zone] ? <span key={lit[zone]} className={cn('absolute bottom-0 h-2/5 w-1/4 animate-[lane-hit_160ms_ease-out_forwards]', zone === 0 || zone === 3 ? 'bg-ka/40' : 'bg-accent/40')} /> : null}
          {t(zone === 0 || zone === 3 ? 'NoteKa' : 'NoteDon')}
        </span>
      ))}
      <style>{'@keyframes lane-hit { from { opacity: 1 } to { opacity: 0 } }'}</style>
    </div>
  )
}

/** None of it takes the focus: Space and Enter would press it again. */
const keepFocus = (event: MouseEvent) => event.preventDefault()

function Bar({ lane, live, paused, ended, onBack }: { lane: Lane; live: LivePlay | null; paused: boolean; ended: boolean; onBack: () => void }) {
  const t = useT()
  const ready = live !== null
  const auto = live?.auto ?? false
  return (
    <div
      onMouseDown={keepFocus}
      className="absolute bottom-3.5 left-1/2 flex max-w-[calc(100%-1rem)] -translate-x-1/2 items-center gap-0.5 rounded-lg border border-line-strong bg-panel/90 p-1 shadow-xl pointer-coarse:top-2 pointer-coarse:bottom-auto"
    >
      <Tip text={t('PlayBackTip')}>
        <Button variant="ghost" tabIndex={-1} className="!px-2" onClick={onBack}>
          <CaretLeft size={14} weight="bold" />
          {t('PlayBack')}
        </Button>
      </Tip>
      <Rule />
      <Tip text={t('PlayRestartTip')}>
        <Button variant="ghost" tabIndex={-1} className="!px-2" disabled={!ready} onClick={() => live?.restart()}>
          <ArrowClockwise size={14} weight="bold" />
          <span className="max-sm:hidden">{t('PlayRestart')}</span>
        </Button>
      </Tip>
      <Tip text={t('PlayPauseTip')}>
        <Button variant="ghost" tabIndex={-1} className="!px-2" disabled={!ready || ended} onClick={() => togglePause(lane)}>
          {paused ? <Play size={14} weight="fill" /> : <Pause size={14} weight="fill" />}
          <span className="max-sm:hidden">{t(paused ? 'PlayResume' : 'PlayPause')}</span>
        </Button>
      </Tip>
      <Tip text={t('PlayAutoTip')}>
        <Button variant="ghost" tabIndex={-1} className="!px-2" pressed={auto} disabled={!ready} onClick={() => live?.setAuto(!auto)}>
          {t('PlayAuto')}
        </Button>
      </Tip>
      <span className="flex items-center pointer-coarse:hidden">
        <Rule />
        <span className="px-2 text-xs whitespace-nowrap text-faint">{t('PlayKeys')}</span>
      </span>
    </div>
  )
}
const Rule = () => <span aria-hidden="true" className="mx-1 h-4 w-px shrink-0 bg-line-strong" />

function ResultCard({ result, onRestart, onBack }: { result: Result; onRestart: () => void; onBack: () => void }) {
  const t = useT()
  const rows: [string, string | number][] = [
    ['PlayGood', result.good],
    ['PlayOk', result.ok],
    ['PlayBad', result.bad],
    ['PlayRolls', result.rolls],
    ['PlayMaxCombo', result.maxCombo],
    ['PlayGauge', `${Math.floor(result.gauge * 100 + 1e-6)}%`],
  ]
  return (
    <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-4">
      <section
        aria-label={t(result.clear ? 'PlayCleared' : 'PlayFailed')}
        onMouseDown={keepFocus}
        className="pointer-events-auto flex min-w-80 flex-col gap-3 rounded-xl border border-line-strong bg-panel/95 px-7 py-5 shadow-2xl"
      >
        <h2 className={cn('text-center text-xl font-semibold', !result.clear && 'text-muted')}>{t(result.clear ? 'PlayCleared' : 'PlayFailed')}</h2>
        <p className="text-center font-mono text-4xl font-bold tabular-nums" aria-label={`${t('PlayScore')} ${result.score}`}>
          {result.score}
        </p>
        <dl className="grid grid-cols-[1fr_auto] gap-x-10 gap-y-1.5">
          {rows.map(([name, value]) => (
            <div key={name} className="contents">
              <dt className="text-muted">{t(name)}</dt>
              <dd className="text-right font-medium tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
        <div className="mt-1 flex justify-center gap-2">
          <Button variant="accent" tabIndex={-1} onClick={onRestart}>
            {t('PlayRestart')}
          </Button>
          <Button tabIndex={-1} onClick={onBack}>
            {t('PlayBack')}
          </Button>
        </div>
      </section>
    </div>
  )
}
