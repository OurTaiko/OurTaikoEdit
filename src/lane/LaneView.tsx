// The lane preview: the game's lane across the pane, on the store's playhead. A click on a note
// shows it in the code; Space plays and pauses.

import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { useStore } from 'zustand'
import { useT } from '@/i18n'
import type { BranchRoute } from '@/model/types'
import { clock, useEditor, useEditorStore } from '@/store/editor'
import { Button, Select } from '@/ui'
import { closeLane, laneOf, type Lane } from './lane'
import { readoutAt } from './readout'

/** The lane of the chart around, while it is there. */
export function useLane(): Lane | null {
  const store = useEditorStore()
  const [lane, setLane] = useState<Lane | null>(null)
  useEffect(() => setLane(laneOf(store)), [store])
  return lane
}

export function LaneView() {
  const store = useEditorStore()
  const home = useRef<HTMLDivElement>(null)
  const lane = useLane()
  useEffect(() => {
    laneOf(store).settle(home.current!)
    return () => closeLane(store)
  }, [store])

  const press = (event: PointerEvent) => {
    if (event.button !== 0) return
    const index = lane?.player?.noteAt(event.clientX, event.clientY) ?? null
    const note = index === null ? undefined : store.getState().analysis.chart?.notes[index]
    if (note) store.do.reveal(note)
  }
  const key = (event: KeyboardEvent) => {
    if (event.key !== ' ' || event.repeat || event.metaKey || event.ctrlKey || event.altKey) return
    event.preventDefault()
    store.do.togglePlay()
  }
  const t = useT()
  return (
    <div className="flex h-full min-h-0 flex-col bg-sunken">
      <Bar />
      <div role="application" aria-label={t('LaneName')} tabIndex={0} onPointerDown={press} onKeyDown={key} className="relative min-h-0 grow overflow-hidden -outline-offset-2">
        <div ref={home} className="absolute inset-0" />
        {lane ? <Cover lane={lane} /> : null}
      </div>
    </div>
  )
}

/** Over the picture while there is none, or none of this chart. */
function Cover({ lane }: { lane: Lane }) {
  const t = useT()
  const { phase, error, shown } = useStore(lane.state)
  const chart = useEditor((s) => s.analysis.chart !== null)
  if (phase === 'ready' && shown && chart) return null
  return (
    <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-sunken p-4 text-center text-muted">
      <p role="status" className="max-w-prose">
        {phase === 'failed' ? t('LaneFailed', error) : phase === 'ready' && !chart ? t('LaneEmpty') : t('LaneOpening')}
      </p>
      {phase === 'failed' ? <Button onClick={() => lane.retry()}>{t('LaneAgain')}</Button> : null}
    </div>
  )
}

/** Where the playhead is, the chart in a few words, and the route of one that branches. */
function Bar() {
  const t = useT()
  const { do: actions } = useEditorStore()
  const summary = useEditor((s) => s.summary)
  const route = useEditor((s) => s.route)
  const branches = useEditor((s) => (s.analysis.chart?.branches.length ?? 0) > 0)
  return (
    <div className="@container flex h-8 shrink-0 items-center gap-4 border-b border-line bg-panel px-3 whitespace-nowrap">
      <Playhead />
      <span className="ml-auto min-w-0 truncate text-xs text-faint @max-2xl:hidden" title={summary}>
        {summary}
      </span>
      {branches ? (
        <Select<BranchRoute>
          small
          label={t('Route')}
          value={route}
          options={[
            { value: 0, label: t('RouteNormal') },
            { value: 1, label: t('RouteExpert') },
            { value: 2, label: t('RouteMaster') },
          ]}
          onChange={actions.setRoute}
          className="-mr-1.5 shrink-0 @max-2xl:ml-auto"
        />
      ) : null}
    </div>
  )
}

/** Written straight to the page: it changes with every frame while playing. */
function Playhead() {
  const t = useT()
  const store = useEditorStore()
  const time = useRef<HTMLSpanElement>(null)
  const bpm = useRef<HTMLSpanElement>(null)
  const measure = useRef<HTMLSpanElement>(null)
  const notes = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    const write = (to: HTMLSpanElement | null, text: string) => {
      if (to && to.textContent !== text) to.textContent = text
    }
    const draw = () => {
      const { analysis, route, playhead } = store.getState()
      const now = readoutAt(analysis, route, playhead)
      write(time.current, clock(playhead))
      write(bpm.current, analysis.chart ? String(Math.round(now.bpm * 1000) / 1000) : '–')
      write(measure.current, analysis.chart ? t('LaneMeasure', now.measure) : '')
      write(notes.current, analysis.chart ? `${now.passed} / ${now.total}` : '')
    }
    draw()
    return store.subscribe((state, before) => {
      if (state.playhead !== before.playhead || state.analysis !== before.analysis || state.route !== before.route) draw()
    })
  }, [store, t])
  return (
    <div className="flex min-w-0 items-baseline gap-4 text-xs text-muted tabular-nums">
      <span ref={time} className="shrink-0 font-mono text-[14px] font-semibold text-text" />
      <span className="shrink-0">
        BPM <span ref={bpm} className="font-semibold text-text" />
      </span>
      <span ref={measure} className="truncate" />
      <span ref={notes} title={t('Notes')} className="truncate" />
    </div>
  )
}
