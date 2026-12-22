import { useEffect, useRef, type KeyboardEvent, type MouseEvent } from 'react'
import { plural, useLanguage, useT } from '@/i18n'
import { useEditor, useEditorStore } from '@/store/editor'
import { ContextMenu, type MenuEntry } from '@/ui'
import { palette } from '@/ui/palette'
import { TimelineController } from './controller'
import { toolName } from './format'
import { ToolBar } from './ToolBar'

/** The timing timeline with its tools. The canvases and everything that moves are the controller's (controller.ts). */
export function Timeline() {
  const t = useT()
  const language = useLanguage()
  const store = useEditorStore()
  const host = useRef<HTMLDivElement>(null)
  const chart = useRef<HTMLCanvasElement>(null)
  const live = useRef<HTMLCanvasElement>(null)
  const playhead = useRef<HTMLDivElement>(null)
  const status = useRef<HTMLSpanElement>(null)
  const controller = useRef<TimelineController | null>(null)
  const menu = useRef<readonly MenuEntry[]>([])
  /** The menu key was pressed: the event it makes looks like a click somewhere. */
  const menuKey = useRef(false)

  useEffect(() => {
    if (!host.current || !chart.current || !live.current || !playhead.current || !status.current) return
    const made = new TimelineController(store, {
      host: host.current,
      chart: chart.current,
      live: live.current,
      playhead: playhead.current,
      status: status.current,
    })
    controller.current = made
    return () => {
      controller.current = null
      made.dispose()
    }
  }, [store])
  useEffect(() => controller.current?.redraw(), [language])

  const notes = useEditor((s) => s.analysis.chart?.notes.length ?? 0)
  const selected = useEditor((s) => s.selected.size)
  const tool = useEditor((s) => s.tool)
  const division = useEditor((s) => s.division)
  const label = [
    t('TimelineName'),
    plural('NoteCount', notes),
    ...(selected > 0 ? [plural('TimelineSelected', selected)] : []),
    t('TimelineTool', toolName(t, tool)),
    t('Grid') + division,
  ].join(', ')

  const keyDown = (e: KeyboardEvent) => {
    menuKey.current = e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)
    if (!controller.current?.key(e.nativeEvent)) return
    e.preventDefault()
    // The page's own shortcuts (Space plays there too) must not run it a second time.
    e.stopPropagation()
  }
  const contextMenu = (e: MouseEvent) => {
    const items = menuKey.current ? controller.current?.menuByKey() : controller.current?.menu(e)
    menuKey.current = false
    if (items) menu.current = items
    else {
      e.preventDefault()
      e.stopPropagation()
    }
  }

  return (
    <section className="flex h-full min-h-0 min-w-0 flex-col" aria-label={t('SectionTimeline')}>
      <ToolBar onPicked={() => host.current?.focus({ preventScroll: true })} />
      <ContextMenu items={() => menu.current} className="relative min-h-0 flex-1">
        <div
          ref={host}
          role="application"
          tabIndex={0}
          aria-label={label}
          onKeyDown={keyDown}
          onPointerDown={() => (menuKey.current = false)}
          onContextMenu={contextMenu}
          // The controller tells a held finger from a drag or a pinch, and makes the event above of it.
          onTouchStart={(e) => e.stopPropagation()}
          className="absolute inset-0 touch-none overflow-hidden focus-visible:-outline-offset-2"
        >
          <canvas ref={chart} className="absolute inset-0" />
          <canvas ref={live} className="absolute inset-0" />
          <div ref={playhead} className="pointer-events-none invisible absolute inset-y-0 left-0 w-0 will-change-transform">
            <div className="absolute inset-y-0 -left-[0.75px] w-[1.5px] bg-accent" />
            <svg width={9} height={10} className="absolute top-0 -left-[4.5px]" aria-hidden>
              <path d="M0 0H9V5L4.5 10L0 5Z" fill={palette.accent} />
            </svg>
          </div>
          <span ref={status} aria-live="polite" className="sr-only" />
        </div>
      </ContextMenu>
    </section>
  )
}
