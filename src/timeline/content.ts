// What the timeline draws of a chart, looked up once per analysis: the rows, each row's notes and
// grid, go-go time and the shown route's commands, all in order of time so that only what is in
// view is visited.

import { isLong, type TaikoChart } from 'otview/chart'
import { MeasureGrid, isOn } from '@/model/grid'
import { isPlayed } from '@/model/playback'
import type { BranchRoute, ChartAnalysis, ChartCommand, ChartNote, MeasureView } from '@/model/types'
import { ROUTES } from './view'

export type Row = {
  route: BranchRoute
  grid: MeasureGrid
  measures: readonly MeasureView[]
  notes: readonly ChartNote[]
  /** Seconds of the longest roll: how far before the view to look for one that reaches into it. */
  longest: number
  gogos: readonly (readonly [number, number])[]
}

export type Content = {
  analysis: ChartAnalysis
  division: number
  route: BranchRoute
  branching: boolean
  rows: readonly Row[]
  /** The shown route's row (the only one when the chart does not branch). */
  shown: Row
  commands: readonly ChartCommand[]
  /** The time the chart covers. */
  from: number
  to: number
}

export function gogoSpans(chart: TaikoChart, route: BranchRoute): (readonly [number, number])[] {
  const out: (readonly [number, number])[] = []
  let from: number | null = null
  for (const gogo of chart.gogos) {
    if (!isPlayed(chart, gogo, route)) continue
    if (gogo.on) from ??= gogo.time
    else if (from !== null) {
      out.push([from, gogo.time])
      from = null
    }
  }
  if (from !== null) out.push([from, chart.duration])
  return out
}

function makeRow(analysis: ChartAnalysis, route: BranchRoute, division: number): Row {
  const { chart } = analysis
  const grid = new MeasureGrid(analysis, route, division)
  const notes = chart ? chart.notes.filter((n) => isOn(n, route)).sort((a, b) => a.time - b.time) : []
  return {
    route,
    grid,
    measures: grid.measures.map((m) => m.measure),
    notes,
    longest: notes.reduce((most, n) => (isLong(n) ? Math.max(most, n.endTime - n.time) : most), 0),
    gogos: chart ? gogoSpans(chart, route) : [],
  }
}

export function makeContent(analysis: ChartAnalysis, division: number, route: BranchRoute): Content {
  const { chart, measures } = analysis
  const branching = (chart?.branches.length ?? 0) > 0 || measures.some((m) => m.branchId >= 0)
  const rows = (branching ? ROUTES : ([0] as const)).map((r) => makeRow(analysis, r, division))
  return {
    analysis,
    division,
    route,
    branching,
    rows,
    shown: rows[branching ? route : 0],
    commands: analysis.commands.filter((c) => isOn(c, route)).sort((a, b) => a.time - b.time),
    from: measures.reduce((least, m) => Math.min(least, m.time), 0),
    to: measures.reduce((most, m) => Math.max(most, m.endTime), chart?.duration ?? 0),
  }
}

/** The first of a list ordered by time that is at or after `time`. */
export function firstFrom<V extends { time: number }>(list: readonly V[], time: number): number {
  let lo = 0
  let hi = list.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (list[mid].time < time) lo = mid + 1
    else hi = mid
  }
  return lo
}

/** The notes of a row with anything between two times, first to last. */
export function notesBetween(row: Row, from: number, to: number): ChartNote[] {
  const out: ChartNote[] = []
  for (let i = firstFrom(row.notes, from - row.longest); i < row.notes.length && row.notes[i].time <= to; i++)
    if (row.notes[i].endTime >= from || row.notes[i].time >= from) out.push(row.notes[i])
  return out
}

/** The tempo at a time on the shown route. */
export function bpmAt(content: Content, time: number): number {
  const { chart } = content.analysis
  if (!chart) return 120
  let bpm = chart.bpm
  for (const tempo of chart.tempos) {
    if (tempo.time > time + 1e-6) break
    if (isPlayed(chart, tempo, content.route)) bpm = tempo.bpm
  }
  return Math.abs(bpm) || 120
}
