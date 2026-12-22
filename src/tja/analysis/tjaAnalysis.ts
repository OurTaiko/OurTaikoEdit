// TJAParser's `Runtime/TjaAnalysis.cs` and `TjaParser.Analyze`: what an editor reads of one block
// of a file: the chart, every problem where it is, and where each part of the chart comes from.
// `parse` (otview/chart) is for play and tracks none of this. An analysis is a snapshot: nothing in
// it changes once it is made, the chart included.

import { BranchRoute, resolveRoute, type ChartNote, type TaikoChart } from 'otview/chart/chart'
import { LineKind, type TjaLine } from 'otview/chart/lines'
import { captureState, record } from 'otview/chart/parser'
import type { ChartMeasure, TjaPositionState } from 'otview/chart/recording'
import { NO_SPAN, type TextSpan } from 'otview/chart/textSpan'
import { ChartSourceMap } from './chartSourceMap'
import { ReadText } from './readText'
import type { TjaSourceText } from './textSpan'
import { TjaDiagnostic } from './tjaDiagnostic'

export type { ChartMeasure, TjaPositionState } from 'otview/chart/recording'

export type TjaAnalysisParts = {
  file: ReadText
  course: string
  side: string
  version: number
  chart: TaikoChart | undefined
  diagnostics: readonly TjaDiagnostic[]
  measures: readonly ChartMeasure[]
  sourceMap: ChartSourceMap
  startSpan: TextSpan
  endSpan: TextSpan
  readLines: readonly TjaLine[]
  startLineIndex: number
}

export class TjaAnalysis {
  /** The block asked for, as in `parse`. */
  readonly course: string
  readonly side: string
  /** The `TjaDocument` version it is of (0 when made by `analyze`). */
  readonly version: number
  /**
   * The chart as read, errors recovered from (see `analyze`); undefined when there is no such
   * block, or no text.
   */
  readonly chart: TaikoChart | undefined
  readonly diagnostics: readonly TjaDiagnostic[]
  readonly hasErrors: boolean
  /**
   * Every measure in the order it is written: the common ones and each route's (see `played` for
   * one route's run through the chart).
   */
  readonly measures: readonly ChartMeasure[]
  /** Where each note, bar line and event of `chart` is written. */
  readonly sourceMap: ChartSourceMap
  /** The block's #START line, and where it ends (its #END, or where a missing #END would be). */
  readonly startSpan: TextSpan
  readonly endSpan: TextSpan
  /** The lines read that matter to the block, and where its #START is among them (`TjaDocument`). */
  readonly readLines: readonly TjaLine[]
  readonly startLineIndex: number
  private readonly file: ReadText

  constructor(parts: TjaAnalysisParts) {
    this.file = parts.file
    this.course = parts.course
    this.side = parts.side
    this.version = parts.version
    this.chart = parts.chart
    this.diagnostics = parts.diagnostics
    this.hasErrors = parts.diagnostics.some((d) => d.severity === 'error')
    this.measures = parts.measures
    this.sourceMap = parts.sourceMap
    this.startSpan = parts.startSpan
    this.endSpan = parts.endSpan
    this.readLines = parts.readLines
    this.startLineIndex = parts.startLineIndex
  }

  get text(): string {
    return this.file.text
  }

  /** Lines and columns of `text`. */
  get lines(): TjaSourceText {
    return this.file.table
  }

  /**
   * What is in force at a position of the block's body (from the end of #START to the start of
   * #END): what the next token there is read with. Undefined outside the body or without a chart.
   * The block is read again up to there, so a call costs about one parse of the block.
   */
  stateAt(offset: number): TjaPositionState | undefined {
    if (this.chart === undefined || offset < this.startSpan.end || offset > this.endSpan.start) return undefined
    const { lines, positions } = this.file
    return captureState(this.text, lines, positions, this.course, this.side, offset)
  }

  /**
   * The note nearest a time that a player on a route hits (common notes, and in each branch the
   * route drawn for it), for a preview to find in the text; the first of notes as near.
   */
  noteNear(time: number, route: BranchRoute = BranchRoute.Normal): ChartNote | undefined {
    if (this.chart === undefined) return undefined
    let best: ChartNote | undefined
    let distance = Infinity
    for (const note of this.chart.notes) {
      if (note.branchId >= 0 && note.route !== resolveRoute(this.chart.branches[note.branchId], route)) continue
      const d = Math.abs(note.time - time)
      if (d < distance) {
        best = note
        distance = d
      }
    }
    return best
  }

  /**
   * The measures a player on a route goes through, in time order: the common ones and, in each
   * branch, the route drawn for it (`resolveRoute`: a missing #E plays #N). Measures at one time
   * keep their written order.
   */
  played(route: BranchRoute): ChartMeasure[] {
    const chart = this.chart
    if (chart === undefined) return []
    const played = this.measures.filter((m) => m.branchId < 0 || m.route === resolveRoute(chart.branches[m.branchId], route))
    // Mostly in order already; a time that is no number (delays past what a double holds) stays where it is written.
    for (let i = 1; i < played.length; i++) {
      for (let k = i; k > 0 && played[k - 1].startTime > played[k].startTime; k--) [played[k - 1], played[k]] = [played[k], played[k - 1]]
    }
    return played
  }
}

/**
 * One block with every problem where it is (C# `TjaParser.Analyze`). Unlike `parse` it does not
 * stop at an error: it notes it, reads on as the error's recovery says, and gives the chart that
 * comes out. Only an unknown side throws, as in `parse`.
 */
export function analyze(text: string, course = 'Oni', side = 'single'): TjaAnalysis {
  return analyzeRead(new ReadText(text), course, side, 0)
}

/** The same of a text the caller has read. */
export function analyzeRead(file: ReadText, course: string, side: string, version: number): TjaAnalysis {
  const diagnostics: TjaDiagnostic[] = []
  const measures: ChartMeasure[] = []
  const sourceMap = new ChartSourceMap()
  const { lines: all, positions } = file
  const read = record(file.text, all, course, side, {
    positions,
    captureAt: -1,
    problem: (kind, message, args, line, span) => diagnostics.push(new TjaDiagnostic(kind, message, args, line, span)),
    item: (item, span) => sourceMap.add(item, span),
    note: (note, span) => sourceMap.addNote(note, span),
    tail: (note, span) => sourceMap.addTail(note, span),
    measure: (measure) => measures.push(measure),
  })
  sourceMap.seal()
  // The lines that matter to the block (`TjaDocument` compares them to reuse an analysis): all up
  // to its end but the other blocks' bodies.
  const readLines: TjaLine[] = []
  let startLineIndex = -1
  for (let i = 0; i <= read.endLineIndex; i++) {
    const inBlock = read.startLineIndex >= 0 && i > read.startLineIndex
    if (i === read.startLineIndex) startLineIndex = readLines.length
    if (inBlock || all[i].kind !== LineKind.Body) readLines.push(all[i])
  }
  return new TjaAnalysis({
    file,
    course,
    side,
    version,
    chart: read.chart,
    diagnostics,
    measures,
    sourceMap,
    startSpan: read.startSpan ?? NO_SPAN,
    endSpan: read.endSpan ?? NO_SPAN,
    readLines,
    startLineIndex,
  })
}
