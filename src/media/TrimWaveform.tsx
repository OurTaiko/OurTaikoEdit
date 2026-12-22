// A file's whole waveform with the part to convert marked: its two ends are dragged, a click
// elsewhere moves where listening starts, and a time ruler runs along the top.

import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { palette } from '@/ui/palette'
import type { Trim } from './formats'

const RULER = 16
const TAB = 12
const GRAB = 8
const SHORTEST = 0.1
const STEPS = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800, 3600]

const millis = (seconds: number) => Math.round(seconds * 1000) / 1000

/** The part after one of its ends is moved to `time`: never shorter than a tenth of a second; at the file's end there is no end. */
export function moveEnd(trim: Trim, end: 'start' | 'end', time: number, duration: number): Trim {
  const last = trim.end ?? duration
  if (end === 'start') return { ...trim, start: Math.max(0, millis(Math.min(time, last - SHORTEST))) }
  const to = millis(Math.max(time, trim.start + SHORTEST))
  return { ...trim, end: to >= duration - 0.0005 ? null : to }
}

function clock(time: number, step: number): string {
  const total = step < 1 ? Math.round(time * 10) / 10 : Math.round(time)
  const seconds = total % 60
  return `${Math.floor(total / 60)}:${(step < 1 ? seconds.toFixed(1) : String(seconds)).padStart(step < 1 ? 4 : 2, '0')}`
}

export function TrimWaveform({
  peaks,
  duration,
  trim,
  position,
  onTrim,
  onSeek,
  label,
}: {
  /** Null while there are none. */
  peaks: Float32Array | null
  duration: number
  trim: Trim
  position: number
  onTrim: (trim: Trim) => void
  onSeek: (time: number) => void
  label: string
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const drag = useRef<'start' | 'end' | 'seek' | null>(null)
  const [size, setSize] = useState({ width: 0, height: 0 })
  const [near, setNear] = useState(false)

  useEffect(() => {
    const element = canvas.current!
    const observer = new ResizeObserver(() => setSize({ width: element.clientWidth, height: element.clientHeight }))
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    const { width, height } = size
    const context = canvas.current!.getContext('2d')
    if (!context || width === 0) return
    const scale = devicePixelRatio
    canvas.current!.width = Math.round(width * scale)
    canvas.current!.height = Math.round(height * scale)
    context.scale(scale, scale)
    context.fillStyle = palette.sunken
    context.fillRect(0, 0, width, height)
    if (duration <= 0) return
    const x = (time: number) => (time / duration) * width
    const a = x(trim.start)
    const b = x(trim.end ?? duration)
    const middle = RULER + (height - RULER) / 2

    // A label about every 70 pixels.
    const step = STEPS.find((each) => each >= (duration * 70) / width) ?? 3600
    context.font = '10px "Inter Variable", system-ui, sans-serif'
    context.textBaseline = 'top'
    for (let i = 0; i * step <= duration; i++) {
      const at = Math.round(x(i * step))
      context.fillStyle = palette.lineStrong
      context.fillRect(at, RULER - 5, 1, 5)
      context.fillStyle = palette.faint
      context.fillText(clock(i * step, step), at + 3, 2)
    }
    context.fillStyle = palette.lineStrong
    context.fillRect(0, RULER - 1, width, 1)

    if (peaks && peaks.length > 0) {
      for (let pixel = 0; pixel < width; pixel++) {
        const from = Math.floor((pixel / width) * peaks.length)
        const to = Math.max(from + 1, Math.ceil(((pixel + 1) / width) * peaks.length))
        const half = Math.max(1, Math.max(...peaks.subarray(from, to)) * ((height - RULER) / 2 - 4))
        context.fillStyle = pixel >= a && pixel <= b ? palette.ka : palette.muted
        context.fillRect(pixel, middle - half, 1, half * 2)
      }
    } else context.fillRect(0, middle, width, 1)

    context.globalAlpha = 0.62
    context.fillStyle = palette.sunken
    context.fillRect(0, RULER, a, height)
    context.fillRect(b, RULER, width - b, height)
    context.globalAlpha = 1
    context.fillStyle = palette.accent
    for (const end of [a, b]) {
      context.fillRect(end - 1, RULER, 2, height)
      context.fillRect(end - TAB / 2, RULER, TAB, TAB)
    }
    context.fillStyle = palette.text
    context.fillRect(x(position) - 0.75, RULER, 1.5, height)
  }, [size, peaks, duration, trim, position])

  const timeAt = (event: PointerEvent) => {
    const x = event.clientX - canvas.current!.getBoundingClientRect().left
    return Math.min(Math.max((x / Math.max(1, size.width)) * duration, 0), duration)
  }
  /** The end within reach of the pointer. */
  const endAt = (event: PointerEvent): 'start' | 'end' | null => {
    const reach = (GRAB / Math.max(1, size.width)) * duration
    const time = timeAt(event)
    const toStart = Math.abs(time - trim.start)
    const toEnd = Math.abs(time - (trim.end ?? duration))
    if (Math.min(toStart, toEnd) > reach) return null
    return toStart <= toEnd ? 'start' : 'end'
  }
  const move = (event: PointerEvent) => {
    if (drag.current === 'seek') onSeek(timeAt(event))
    else if (drag.current) onTrim(moveEnd(trim, drag.current, timeAt(event), duration))
  }
  const key = (event: KeyboardEvent) => {
    const by = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0
    if (by === 0) return
    event.preventDefault()
    onSeek(Math.min(Math.max(position + by * (event.shiftKey ? 5 : 1), 0), duration))
  }

  return (
    <canvas
      ref={canvas}
      tabIndex={0}
      role="slider"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={duration}
      aria-valuenow={position}
      aria-valuetext={clock(position, 0.1)}
      className="h-30 w-full touch-none rounded-md"
      style={{ cursor: near ? 'ew-resize' : 'default' }}
      onKeyDown={key}
      onPointerDown={(event) => {
        if (event.button !== 0 || duration <= 0) return
        drag.current = endAt(event) ?? 'seek'
        event.currentTarget.setPointerCapture(event.pointerId)
        move(event)
      }}
      onPointerMove={(event) => {
        if (drag.current) move(event)
        else setNear(duration > 0 && endAt(event) !== null)
      }}
      onPointerUp={() => (drag.current = null)}
      onPointerCancel={() => (drag.current = null)}
    />
  )
}
