// Where things are on the timeline: time runs left to right; from the top the ruler, one row of
// notes or one per route, and the commands row. Pure, so the pointer and the drawing agree.

import type { BranchRoute, GridPosition } from '@/model/types'
import { fractionAt, gridSteps, gridTime, type MeasureGrid } from '@/model/grid'

export const HEADER = 78
export const RULER = 28
/** One line of labels in the commands row. */
export const LANE = 14
/** The commands' ticks, over their labels. */
export const TICK = 5
/** The go-go band at the foot of the commands row. */
export const GOGO = 6
export const MIN_SCALE = 8
export const MAX_SCALE = 2400

export type View = {
  /** Seconds at the left edge of the rows, right of their names. */
  start: number
  /** CSS pixels to a second. */
  scale: number
  width: number
  height: number
  rows: number
}

export type Zone = { kind: 'header' } | { kind: 'ruler' } | { kind: 'row'; row: number } | { kind: 'commands' }

/** Lines of labels in the commands row: fewer when the timeline is low, so that the notes keep their room. */
export function commandLanes(view: View): number {
  const spare = view.height - RULER - view.rows * 40
  return spare >= 100 ? 3 : spare >= 60 ? 2 : 1
}
export const commandsHeight = (view: View) => commandLanes(view) * LANE + TICK + GOGO
export const commandsTop = (view: View) => view.height - commandsHeight(view)
export const rowHeight = (view: View) => Math.max(28, (commandsTop(view) - RULER) / view.rows)
export const rowTop = (view: View, row: number) => RULER + row * rowHeight(view)
export const rowCenter = (view: View, row: number) => rowTop(view, row) + rowHeight(view) / 2

export const xOf = (view: View, time: number) => HEADER + (time - view.start) * view.scale
export const timeOf = (view: View, x: number) => view.start + (x - HEADER) / view.scale
export const endTime = (view: View) => timeOf(view, Math.max(view.width, HEADER + 1))
/** Seconds the rows show. */
export const span = (view: View) => Math.max(1, view.width - HEADER) / view.scale

export function zoneAt(view: View, x: number, y: number): Zone {
  if (x < HEADER) return { kind: 'header' }
  if (y < RULER) return { kind: 'ruler' }
  if (y >= commandsTop(view)) return { kind: 'commands' }
  return { kind: 'row', row: Math.min(view.rows - 1, Math.floor((y - RULER) / rowHeight(view))) }
}

/** A small note's radius: it shrinks when zoomed out, so that a stream does not become one blob. */
export function noteRadius(view: View): number {
  return Math.min(rowHeight(view) * 0.28, 11, Math.max(4.5, view.scale * 0.085))
}
/** Zoomed out this far, notes are bars: circles would hide all but the first of a stream. */
export const barsOnly = (view: View) => view.scale < 40

/** Zoomed with the time under `x` staying there. */
export function zoomAbout(view: View, x: number, factor: number): View {
  const at = Math.max(x, HEADER)
  const scale = Math.min(Math.max(view.scale * factor, MIN_SCALE), MAX_SCALE)
  return { ...view, scale, start: timeOf(view, at) - (at - HEADER) / scale }
}

/** Moved by pixels, but not so far that nothing of `from`–`to` is left to see. */
export function pan(view: View, pixels: number, from: number, to: number): View {
  const seconds = span(view)
  const low = Math.min(from - seconds * 0.9, view.start)
  const high = Math.max(to - seconds * 0.1, view.start)
  return { ...view, start: Math.min(Math.max(view.start + pixels / view.scale, low), high) }
}

/** The playhead kept in view: by pages while playing, brought back when it jumps away. The same view when nothing moves. */
export function follow(view: View, time: number, playing: boolean): View {
  const seconds = span(view)
  const at = (time - view.start) / seconds
  if (playing && at > 0.85) return { ...view, start: time - seconds * 0.1 }
  return at < 0 || at > 1 ? { ...view, start: time - seconds * 0.3 } : view
}

const EDGE = 28
/** Pixels a second the view moves while something is dragged at (or past) its edges. */
export function edgeSpeed(view: View, x: number): number {
  const left = HEADER + EDGE - x
  const right = x - (view.width - EDGE)
  const into = Math.max(left, right)
  return into <= 0 ? 0 : Math.sign(right - left) * Math.min(120 + into * 12, 1600)
}

/** The grid step nearest a time on the grid's route: past either end, the first or the last one. */
export function snap(grid: MeasureGrid, time: number): GridPosition | null {
  const { measures, division, route } = grid
  if (measures.length === 0) return null
  const i = Math.max(0, lastAt(measures, time))
  const { measure } = measures[i]
  const steps = gridSteps(measure, division)
  const step = Math.round(fractionAt(measure, time) * steps)
  if (step < steps) return { measure, step, steps, route }
  const next = measures.at(i + 1)?.measure
  // Not across the stretch a branch leaves out of this route.
  if (i + 1 < measures.length && next && next.time <= measure.endTime + 1e-6) return { measure: next, step: 0, steps: gridSteps(next, division), route }
  return { measure, step: steps - 1, steps, route }
}

function lastAt(measures: MeasureGrid['measures'], time: number): number {
  let lo = -1
  let hi = measures.length - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (measures[mid].measure.time <= time) lo = mid
    else hi = mid - 1
  }
  return lo
}

/** The step after one: the shortest a roll can be. Null at the chart's end. */
export function nextStep(grid: MeasureGrid, at: GridPosition): GridPosition | null {
  if (at.step + 1 < at.steps) return { ...at, step: at.step + 1 }
  const i = grid.measures.findIndex((m) => m.measure === at.measure)
  const next = i < 0 ? undefined : grid.measures[i + 1]?.measure
  return next ? { measure: next, step: 0, steps: grid.steps(next), route: at.route } : null
}

/** The time of the grid line `steps` lines from a time (off the grid, the first is the nearest that way). */
export function stepTime(grid: MeasureGrid, time: number, steps: number, bpm: number): number {
  const { measures } = grid
  const free = time + (steps * 240) / bpm / grid.division
  if (measures.length === 0) return free
  const first = measures[0].measure.time
  const last = measures[measures.length - 1].measure.endTime
  if (time < first - 1e-6 || (steps < 0 && time <= first + 1e-6)) return steps > 0 ? Math.min(free, first) : free
  if (time > last + 1e-6 || (steps > 0 && time >= last - 1e-6)) return steps < 0 ? Math.max(free, last) : free
  const i = lastAt(measures, time + 1e-6)
  const { measure } = measures[Math.max(0, i)]
  const count = grid.steps(measure)
  const at = fractionAt(measure, time) * count
  const to = steps > 0 ? Math.floor(at + 1e-3) + steps : Math.ceil(at - 1e-3) + steps
  if (to < 0) {
    const before = measures[i - 1]?.measure
    return before ? gridTime({ measure: before, step: Math.max(0, grid.steps(before) + to), steps: grid.steps(before), route: grid.route }) : free
  }
  return to >= count ? measure.endTime : gridTime({ measure, step: to, steps: count, route: grid.route })
}

export const ROUTES: readonly BranchRoute[] = [0, 1, 2]
