// What is written beside the lane at a time: the tempo, the measure as played, and how many of the
// route's notes have passed.

import { countUntil, isPlayed, playbackIndex } from '@/model/playback'
import type { BranchRoute, ChartAnalysis } from '@/model/types'

export type Readout = { bpm: number; /** From 1. */ measure: number; passed: number; total: number }

type Point = { time: number; value: number }
type Track = { measures: ChartAnalysis['measures']; chart: ChartAnalysis['chart']; route: BranchRoute; tempos: Point[]; numbers: Point[] }

/** Asked every frame, so what is on the route is picked out once. */
let last: Track | null = null

function trackOf(analysis: ChartAnalysis, route: BranchRoute): Track {
  const { chart, measures } = analysis
  if (last?.chart === chart && last.measures === measures && last.route === route) return last
  const inTime = (points: Point[]) => points.sort((a, b) => a.time - b.time)
  last = {
    chart,
    measures,
    route,
    tempos: inTime((chart?.tempos ?? []).filter((tempo) => isPlayed(chart, tempo, route)).map(({ time, bpm }) => ({ time, value: bpm }))),
    numbers: inTime(measures.filter((measure) => isPlayed(chart, measure, route)).map(({ time, playedIndex }) => ({ time, value: playedIndex + 1 }))),
  }
  return last
}

const at = (points: Point[], time: number, before: number) => points[countUntil(points, time, (point) => point.time) - 1]?.value ?? before

export function readoutAt(analysis: ChartAnalysis, route: BranchRoute, time: number): Readout {
  const { tempos, numbers } = trackOf(analysis, route)
  // A place typed or dragged to is a hair before the measure's own time at worst.
  const now = time + 1e-6
  return { bpm: at(tempos, now, analysis.chart?.bpm ?? 0), measure: at(numbers, now, 1), ...playbackIndex(analysis, route).hitsAt(now) }
}
