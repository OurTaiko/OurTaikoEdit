// Times, beats and grid steps of a chart's measures, and what is written where (the old app's
// MeasureGrid.cs and the lookups of its ChartAnalysis.cs).

import { NoteKind, number } from 'otview/chart'
import type { BranchRoute, ChartAnalysis, ChartBranchMark, ChartCommand, ChartNote, ChartSlot, GridPosition, MeasureView, SourceSpan } from './types'

const clamp01 = (value: number) => Math.min(Math.max(value, 0), 1)

/** A measure or a command of every route, or of this one. */
export function isOn(written: { branchId: number; route: BranchRoute }, route: BranchRoute): boolean {
  return written.branchId < 0 || written.route === route
}

/** Rolls, balloons and kusudama: the kinds that have an end. */
export function isLongKind(kind: NoteKind): boolean {
  return kind === NoteKind.Roll || kind === NoteKind.BigRoll || kind === NoteKind.Balloon || kind === NoteKind.Kusudama
}

export function sameSpan(a: SourceSpan | null, b: SourceSpan | null): boolean {
  return a === b || (a !== null && b !== null && a.line === b.line && a.column === b.column && a.length === b.length)
}

/**
 * Where in a measure (0 to 1) a time falls: linear between the slots, so a tempo change inside the
 * measure keeps the grid on the written slots.
 */
export function fractionAt(measure: MeasureView, time: number): number {
  const { slots, endTime } = measure
  const n = slots.length
  if (n === 0 || endTime <= measure.time) return endTime > measure.time ? clamp01((time - measure.time) / (endTime - measure.time)) : 0
  // One after another: a negative #DELAY can leave the times out of order.
  let i = 0
  while (i < n - 1 && time >= slots[i + 1].time) i++
  const from = slots[i].time
  const to = i + 1 < n ? slots[i + 1].time : endTime
  return clamp01((i + (to > from ? (time - from) / (to - from) : 0)) / n)
}

export function timeAt(measure: MeasureView, fraction: number): number {
  const { slots, endTime } = measure
  const n = slots.length
  const at = clamp01(fraction)
  if (n === 0) return measure.time + (endTime - measure.time) * at
  const position = at * n
  const i = Math.min(Math.floor(position), n - 1)
  const from = slots[i].time
  const to = i + 1 < n ? slots[i + 1].time : endTime
  return from + (to - from) * (position - i)
}

export function gridFraction(at: GridPosition): number {
  return at.steps > 0 ? at.step / at.steps : 0
}

export function gridTime(at: GridPosition): number {
  return timeAt(at.measure, gridFraction(at))
}

/** Grid steps in a measure: `division` to a 4/4 one. */
export function gridSteps(measure: MeasureView, division: number): number {
  return Math.max(1, number.roundTiesEven(Math.max(1, division) * measure.length))
}

/** The grid step nearest a time in a measure (the next bar line belongs to the next measure). */
export function gridAt(measure: MeasureView, time: number, division: number, route: BranchRoute): GridPosition {
  const steps = gridSteps(measure, division)
  return { measure, step: Math.min(number.roundTiesEven(fractionAt(measure, time) * steps), steps - 1), steps, route }
}

/** A note's place, or the place of a long note's end: a slot of a measure. */
export type NotePlace = { measure: MeasureView; slot: number; fraction: number }

type Places = { heads: Map<ChartNote, NotePlace>; spans: Map<string, NotePlace> }
const placesOf = new WeakMap<readonly MeasureView[], Places>()
const spanKey = (span: SourceSpan) => `${span.line}:${span.column}:${span.length}`

function places(measures: readonly MeasureView[]): Places {
  let found = placesOf.get(measures)
  if (!found) {
    found = { heads: new Map(), spans: new Map() }
    for (const measure of measures)
      measure.slots.forEach((slot, i) => {
        const place = { measure, slot: i, fraction: i / measure.slots.length }
        const key = spanKey(slot.source)
        if (slot.note && !found!.heads.has(slot.note)) found!.heads.set(slot.note, place)
        if (!found!.spans.has(key)) found!.spans.set(key, place)
      })
    placesOf.set(measures, found)
  }
  return found
}

/** Where a note is written, or with `tail` where its `8` is; null when it is in no measure. */
export function placeOf(analysis: ChartAnalysis, note: ChartNote, tail = false): NotePlace | null {
  const { heads, spans } = places(analysis.measures)
  if (!tail) return heads.get(note) ?? null
  const span = analysis.tailOf(note)
  return span ? (spans.get(spanKey(span)) ?? null) : null
}

/**
 * One route's run through the measures, counted in beats (quarter notes) from the first bar line,
 * for moving and pasting by grid steps: a note's place is its measure and its slot's fraction of
 * it; a beat goes back to the nearest grid step of the measure it falls in.
 */
export class MeasureGrid {
  readonly analysis: ChartAnalysis
  readonly route: BranchRoute
  readonly division: number
  readonly #measures: { measure: MeasureView; beat: number }[] = []
  readonly #beats = new Map<MeasureView, number>()

  constructor(analysis: ChartAnalysis, route: BranchRoute, division: number) {
    this.analysis = analysis
    this.route = route
    this.division = Math.max(1, division)
    let beat = 0
    for (const measure of analysis.measures.filter((m) => isOn(m, route)).sort((a, b) => a.time - b.time)) {
      this.#measures.push({ measure, beat })
      this.#beats.set(measure, beat)
      beat += measure.length * 4
    }
  }

  /** The route's measures in the order played. */
  get measures(): readonly { measure: MeasureView; beat: number }[] {
    return this.#measures
  }

  /** One grid step in beats. */
  get stepBeats(): number {
    return 4 / this.division
  }

  steps(measure: MeasureView): number {
    return gridSteps(measure, this.division)
  }

  /** Null when the measure is not on this route. */
  beat(measure: MeasureView, fraction: number): number | null {
    const start = this.#beats.get(measure)
    return start === undefined ? null : start + fraction * measure.length * 4
  }

  beatAt(at: GridPosition): number | null {
    return this.beat(at.measure, gridFraction(at))
  }

  beatOf(note: ChartNote, tail = false): number | null {
    const place = placeOf(this.analysis, note, tail)
    return place && this.beat(place.measure, place.fraction)
  }

  /** The grid step nearest a beat; null past the last measure or before the first. */
  at(beat: number): GridPosition | null {
    const last = this.#measures.length - 1
    if (last < 0 || beat < -1e-9) return null
    // The first measure that ends after it.
    let i = 0
    for (let end = last; i < end; ) {
      const middle = (i + end) >> 1
      if (beat > this.#measures[middle].beat + this.#measures[middle].measure.length * 4 - 1e-9) i = middle + 1
      else end = middle
    }
    const { measure, beat: start } = this.#measures[i]
    const steps = this.steps(measure)
    const step = number.roundTiesEven(((beat - start) / (measure.length * 4)) * steps)
    if (step < steps) return { measure, step: Math.max(0, step), steps, route: this.route }
    if (i === last) return null
    const next = this.#measures[i + 1].measure
    return { measure: next, step: 0, steps: this.steps(next), route: this.route }
  }

  /** The grid step nearest a time; null when no measure of the route is there. */
  atTime(time: number): GridPosition | null {
    const list = this.#measures
    if (list.length === 0 || time < list[0].measure.time || time > list[list.length - 1].measure.endTime) return null
    let lo = 0
    let hi = list.length - 1
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1
      if (list[mid].measure.time <= time) lo = mid
      else hi = mid - 1
    }
    const { measure, beat } = list[lo]
    return this.at(beat + fractionAt(measure, time) * measure.length * 4)
  }
}

// ---- What is written at a place of the text, within the parsed block.

const before = (a: SourceSpan, line: number, column: number) => a.line < line || (a.line === line && a.column <= column)

/** The slot written at or before a place. */
export function slotAt(analysis: ChartAnalysis, line: number, column: number): ChartSlot | null {
  let best: ChartSlot | null = null
  for (const measure of analysis.measures)
    for (const slot of measure.slots)
      if (before(slot.source, line, column) && (!best || !before(slot.source, best.source.line, best.source.column))) best = slot
  return best
}

/**
 * The time written at or before a place: that of the slot there, or the start of a measure with
 * nothing written in it, at its comma.
 */
export function timeWrittenAt(analysis: ChartAnalysis, line: number, column: number): number | null {
  let best: SourceSpan | null = null
  let time: number | null = null
  const see = (span: SourceSpan, at: number) => {
    if (!before(span, line, column) || (best && before(span, best.line, best.column))) return
    best = span
    time = at
  }
  for (const measure of analysis.measures) {
    if (measure.slots.length === 0 && measure.comma) see(measure.comma, measure.time)
    for (const slot of measure.slots) see(slot.source, slot.time)
  }
  return time
}

/**
 * The branch and route a line is written in (branchId -1: the part every route plays): that of the
 * notes or command on the line, or for a line with neither, of what is written before and after it
 * when the two agree. Null between routes (a branch's own markers) and outside the chart.
 */
export function routeWrittenAt(analysis: ChartAnalysis, line: number): { branchId: number; route: BranchRoute } | null {
  type Seen = { line: number; branchId: number; route: BranchRoute }
  const found: { above?: Seen; below?: Seen } = {}
  const see = (at: number, written: { branchId: number; route: BranchRoute }) => {
    const seen: Seen = written.branchId < 0 ? { line: at, branchId: -1, route: 0 } : { line: at, branchId: written.branchId, route: written.route }
    if (at <= line && (!found.above || at > found.above.line)) found.above = seen
    if (at >= line && (!found.below || at < found.below.line)) found.below = seen
  }
  for (const measure of analysis.measures) {
    for (const slot of measure.slots) see(slot.source.line, measure)
    if (measure.comma) see(measure.comma.line, measure)
  }
  for (const command of analysis.commands) see(command.source.line, command)
  const { above, below } = found
  if (!above || !below || above.branchId !== below.branchId || above.route !== below.route) return null
  return { branchId: above.branchId, route: above.route }
}

/** The same command in another analysis: itself, else the one of its name written at its place. */
export function findCommand(analysis: ChartAnalysis, command: ChartCommand): ChartCommand | null {
  const all = [...analysis.commands, ...analysis.branches.map((b) => b.start)]
  return (
    all.find((c) => c === command) ??
    all.find((c) => sameCommand(c, command)) ??
    all.find((c) => sameSpan(c.source, command.source) && c.name === command.name) ??
    null
  )
}

function sameCommand(a: ChartCommand, b: ChartCommand): boolean {
  return a.name === b.name && a.value === b.value && sameSpan(a.source, b.source) && a.time === b.time && a.branchId === b.branchId && a.route === b.route
}

export function findBranch(analysis: ChartAnalysis, branch: ChartBranchMark): ChartBranchMark | null {
  return analysis.branches.find((b) => b === branch) ?? analysis.branches.find((b) => sameSpan(b.start.source, branch.start.source)) ?? null
}
