import { Lock } from '@phosphor-icons/react'
import { useRef, type KeyboardEvent } from 'react'
import { useT } from '@/i18n'
import { isLongKind } from '@/model/grid'
import { useEditor, useEditorStore } from '@/store/editor'
import { DIVISIONS } from '@/store/settings'
import { TOOLS } from '@/store/types'
import { Select, Tip, cn } from '@/ui'
import { toolName, toolTip } from './format'
import { NoteGlyph } from './NoteGlyph'

const divisions = DIVISIONS.map((value) => ({ value, label: String(value) }))

/**
 * The note tools, drawn as the timeline draws its notes, and the grid.
 * `onPicked`: a tool was taken with the pointer, and the keys belong to the timeline again.
 */
export function ToolBar({ onPicked }: { onPicked: () => void }) {
  const t = useT()
  const store = useEditorStore()
  const tool = useEditor((s) => s.tool)
  const division = useEditor((s) => s.division)
  const readOnly = useEditor((s) => s.readOnly)
  const broken = useEditor((s) => !s.chartIsCurrent && s.text === s.analysis.text)
  const group = useRef<HTMLDivElement>(null)

  // One stop for Tab; the arrows go through the tools, as in any group of radio buttons.
  const walk = (e: KeyboardEvent) => {
    const by = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0
    if (by === 0) return
    e.preventDefault()
    const next = (TOOLS.findIndex((one) => one.kind === tool) + by + TOOLS.length) % TOOLS.length
    store.do.setTool(TOOLS[next].kind)
    group.current?.querySelectorAll('button')[next]?.focus()
  }

  const locked = readOnly ? t('ChartReadOnly') : broken ? t('FixErrorsFirst') : null
  return (
    <div className="@container shrink-0 border-b border-line bg-panel">
      <div className="flex h-9 items-center gap-2.5 pr-2.5 pl-2">
        <div ref={group} role="radiogroup" aria-label={t('TimelineTools')} onKeyDown={walk} className="flex min-w-0 shrink items-center overflow-hidden">
          {TOOLS.map(({ kind, key }) => (
            <Tip key={key} text={`${toolTip(t, kind, kind !== null && isLongKind(kind))} (${key})`}>
              <button
                type="button"
                role="radio"
                aria-checked={tool === kind}
                tabIndex={tool === kind ? 0 : -1}
                onClick={(e) => {
                  store.do.setTool(kind)
                  // Not when a key pressed it: that one stays among the tools.
                  if (e.detail > 0) onPicked()
                }}
                className={cn(
                  'flex h-7 shrink-0 items-end gap-px rounded-md pr-1 pl-0.5 focus-visible:-outline-offset-2',
                  tool === kind ? 'bg-active text-text' : 'text-muted hover:bg-hover hover:text-text',
                )}
              >
                <span className="self-center">
                  <NoteGlyph kind={kind} />
                </span>
                <span className={cn('pb-0.5 text-[10px] leading-3', tool === kind ? 'text-muted' : 'text-faint')}>{key}</span>
              </button>
            </Tip>
          ))}
        </div>
        <span className="hidden truncate text-xs text-muted @min-[600px]:block">{toolName(t, tool)}</span>
        <div className="ml-auto flex shrink-0 items-center gap-2 text-xs text-muted">
          {locked ? (
            <span className="flex items-center gap-1 text-warning" title={locked}>
              <Lock size={12} className="shrink-0" />
              <span className="hidden whitespace-nowrap @min-[820px]:block">{locked}</span>
            </span>
          ) : null}
          <span className="hidden whitespace-nowrap @min-[530px]:block">{t('Grid')}</span>
          <Select
            small
            label={t('Grid')}
            value={division}
            options={divisions}
            onChange={(value) => store.do.setDivision(value)}
            className="w-15 tabular-nums"
          />
        </div>
      </div>
    </div>
  )
}
