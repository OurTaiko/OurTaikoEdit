import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { cn } from '@/ui'

/**
 * The bar between two parts, dragged or moved with the arrow keys; a double click puts it back.
 * `vertical` is the bar's own direction: a vertical one stands between left and right. The share is
 * the first part's; `onChange` while it moves, `onCommit` when it is let go.
 */
export function Splitter({
  vertical,
  value,
  usual,
  min,
  max,
  label,
  onChange,
  onCommit,
  className,
}: {
  vertical: boolean
  value: number
  usual: number
  min: number
  max: number
  label: string
  onChange: (value: number) => void
  onCommit: (value: number) => void
  className?: string
}) {
  const bar = useRef<HTMLDivElement>(null)
  const [dragging, setDragging] = useState(false)
  const clamp = (share: number) => Math.min(Math.max(share, min), max)
  const at = (event: PointerEvent) => {
    const box = bar.current!.parentElement!.getBoundingClientRect()
    return clamp(vertical ? (event.clientX - box.left) / box.width : (event.clientY - box.top) / box.height)
  }
  const key = (event: KeyboardEvent) => {
    const step = event.shiftKey ? 0.1 : 0.02
    const next = {
      [vertical ? 'ArrowLeft' : 'ArrowUp']: value - step,
      [vertical ? 'ArrowRight' : 'ArrowDown']: value + step,
      Home: min,
      End: max,
      Enter: usual,
    }[event.key]
    if (next === undefined) return
    event.preventDefault()
    // Not the timeline's or the player's key.
    event.stopPropagation()
    onCommit(clamp(next))
  }
  const release = (event: PointerEvent) => {
    if (!dragging) return
    setDragging(false)
    onCommit(at(event))
  }
  return (
    <div
      ref={bar}
      role="separator"
      tabIndex={0}
      aria-label={label}
      aria-orientation={vertical ? 'vertical' : 'horizontal'}
      aria-valuemin={Math.round(min * 100)}
      aria-valuemax={Math.round(max * 100)}
      aria-valuenow={Math.round(value * 100)}
      onKeyDown={key}
      onDoubleClick={() => onCommit(usual)}
      onPointerDown={(event) => {
        if (event.button !== 0) return
        event.currentTarget.setPointerCapture(event.pointerId)
        setDragging(true)
      }}
      onPointerMove={(event) => dragging && onChange(at(event))}
      onPointerUp={release}
      onPointerCancel={release}
      className={cn(
        // A thin line with room around it to take hold of.
        'relative z-10 touch-none bg-line transition-colors after:absolute after:content-[""] hover:bg-line-strong focus-visible:bg-ka focus-visible:outline-none',
        vertical ? 'cursor-col-resize after:inset-y-0 after:-inset-x-[3px]' : 'cursor-row-resize after:inset-x-0 after:-inset-y-[3px]',
        dragging && '!bg-ka',
        className,
      )}
    />
  )
}
