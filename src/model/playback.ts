// What is played on a route, by time (the old app's RoutePlaybackIndex.cs): the slot at the
// playhead, for the box in the code and the caret that follows playback, and the notes to be hit
// that have passed. Looking up works in either seek direction.

import { isAdlib, isLong, isMine, resolveRoute } from 'otview/chart'
import type { BranchRoute, ChartAnalysis, SourceSpan, TaikoChart } from './types'

/** Whether what is written on a branch's route is played when `route` is asked for (a route a branch lacks is played as another). */
export function isPlayed(chart: TaikoChart | null, written: { branchId: number; route: BranchRoute }, route: BranchRoute): boolean {
  if (written.branchId < 0) return true
  const branch = chart?.branches[written.branchId]
  return branch !== undefined && resolveRoute(branch, route) === written.route
}

/** How many of a sorted list are at or before a time: the first index after it, past all ties. */
export function countUntil<T>(sorted: readonly T[], time: number, timeOf: (item: T) => number): number {
  let lo = 0
  let hi = sorted.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (timeOf(sorted[mid]) <= time) lo = mid + 1
    else hi = mid
  }
  return lo
}

type Entry = { time: number; measureStart: number; source: SourceSpan }

export class RoutePlaybackIndex {
  readonly #entries: Entry[] = []
  /** The times of the route's notes that are hit (no rolls, balloons, ad-libs or mines), sorted. */
  readonly hitTimes: readonly number[]

  constructor(analysis: ChartAnalysis, route: BranchRoute) {
    const { chart, measures } = analysis
    if (chart)
      for (const measure of measures) {
        if (!isPlayed(chart, measure, route)) continue
        if (measure.slots.length === 0 && measure.comma) this.#entries.push({ time: measure.time, measureStart: measure.time, source: measure.comma })
        for (const slot of measure.slots) this.#entries.push({ time: slot.time, measureStart: measure.time, source: slot.source })
      }
    // The sort is stable: of slots at one time the last written stays last.
    this.#entries.sort((a, b) => a.time - b.time)
    this.hitTimes = (chart?.notes ?? []).filter((n) => !isLong(n) && !isAdlib(n) && !isMine(n) && isPlayed(chart, n, route)).map((n) => n.time)
  }

  /** The slot at a time (or an empty measure's comma); null before the first measure. */
  sourceAt(time: number): SourceSpan | null {
    // Slot times allow a microsecond of tolerance, measure starts do not.
    for (let i = countUntil(this.#entries, time + 1e-6, (e) => e.time) - 1; i >= 0; i--)
      if (this.#entries[i].measureStart <= time) return this.#entries[i].source
    return null
  }

  hitsAt(time: number): { passed: number; total: number } {
    return { passed: countUntil(this.hitTimes, time, (t) => t), total: this.hitTimes.length }
  }
}

let last: { chart: TaikoChart | null; measures: ChartAnalysis['measures']; route: BranchRoute; index: RoutePlaybackIndex } | null = null

/** The index of an analysis and route; the last one made is kept, so the parts can each ask for it. */
export function playbackIndex(analysis: ChartAnalysis, route: BranchRoute): RoutePlaybackIndex {
  if (last?.measures !== analysis.measures || last.chart !== analysis.chart || last.route !== route)
    last = { chart: analysis.chart, measures: analysis.measures, route, index: new RoutePlaybackIndex(analysis, route) }
  return last.index
}
