// TJAParser's `Runtime/TjaLint.cs`: an editor's checks of a document (TJA3xxx), beyond what the
// parser reports: what makes `songInfo.read` refuse the file, LEVEL outside 1 to 10, a command
// spelt close to a known one, a measure of unusual slots, a branch whose routes end apart. They
// are for the author; the game and the servers do not see them.

import { ALL_ROUTES, isLong, type BranchRoute } from 'otview/chart/chart'
import { LineKind, type LineSource, type TjaLine } from 'otview/chart/lines'
import { roundTiesEven, tjaNumber, toI32 } from 'otview/chart/number'
import { sideOfStart } from 'otview/chart/parser'
import { COURSE_NAMES, difficultyOf } from 'otview/chart/songInfo'
import { isWhiteSpace } from 'otview/chart/text'
import type { TextSpan } from 'otview/chart/textSpan'
import { formatDecimals } from './numberFormat'
import type { ChartMeasure, TjaAnalysis } from './tjaAnalysis'
import { TjaDiagnostic, TjaDiagnosticKind, type ProblemArg } from './tjaDiagnostic'
import type { TjaDocument } from './tjaDocument'
import { TJA_COMMANDS, TjaScope } from './tjaSchema'

export function check(document: TjaDocument): TjaDiagnostic[] {
  const into: TjaDiagnostic[] = []
  checkLines(document, into)
  for (const block of document.distinctBlocks) checkBlock(document.analyze(block.course, block.side), into)
  return into
}

function add(into: TjaDiagnostic[], kind: TjaDiagnosticKind, line: number, span: TextSpan, ...args: ProblemArg[]): void {
  into.push(new TjaDiagnostic(kind, kind.message(args), args, line, span))
}

/** The file as `songInfo.read` reads it: its courses, #STARTs and the LEVEL in force at each. */
function checkLines(document: TjaDocument, into: TjaDiagnostic[]): void {
  const { lines, positions } = document.file
  const seen = new Set<string>()
  let course = 'Oni'
  let level: { line: TjaLine; source: LineSource } | undefined
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const source = positions[i]
    if (line.kind === LineKind.Header && line.key === 'COURSE') {
      course = line.value
      level = undefined
      if (difficultyOf(line.value) === undefined) add(into, TjaDiagnosticKind.UnsupportedCourse, line.line, valueSpan(line, source), line.value)
    } else if (line.kind === LineKind.Header && line.key === 'LEVEL') {
      level = { line, source }
    } else if (line.kind === LineKind.Start) {
      const span = source.span(0, line.text.length)
      if (line.value !== '' && line.value !== 'P1' && line.value !== 'P2') add(into, TjaDiagnosticKind.StartPlayer, line.line, span, line.value)
      const difficulty = difficultyOf(course)
      const side = sideOfStart(line.value)
      if (difficulty !== undefined) {
        const key = `${difficulty}/${side}`
        if (seen.has(key)) add(into, TjaDiagnosticKind.BlockWrittenTwice, line.line, span, COURSE_NAMES[difficulty], side)
        seen.add(key)
      }
      // LEVEL: missing, or a number outside 1 to 10 (one that does not read is the parser's).
      if (!level) {
        add(into, TjaDiagnosticKind.LevelOutOfRange, line.line, span, 'missing')
      } else {
        const stars = tjaNumber(level.line.value)
        const whole = stars === undefined ? undefined : toI32(stars)
        if (whole !== undefined && (whole < 1 || whole > 10)) {
          add(into, TjaDiagnosticKind.LevelOutOfRange, level.line.line, valueSpan(level.line, level.source), String(whole))
        }
      }
    }
  }
}

function valueSpan(header: TjaLine, source: LineSource): TextSpan {
  const text = header.text
  let from = text.indexOf(':') + 1
  while (from < text.length && isWhiteSpace(text.charCodeAt(from))) from++
  return source.span(from, text.length)
}

function checkBlock(analysis: TjaAnalysis, into: TjaDiagnostic[]): void {
  const chart = analysis.chart
  if (!chart) return
  for (const d of analysis.diagnostics) {
    if (d.kind !== TjaDiagnosticKind.UnknownCommand) continue
    const name = similar(String(d.args[0]))
    if (name !== undefined) add(into, TjaDiagnosticKind.SimilarCommand, d.line, d.span, name)
  }
  const lines = analysis.lines
  const measures = analysis.measures
  // Measures with a hit note in them (by where the notes are written): a measure of blanks, rolls
  // and roll ends only places them, its slots say nothing of a rhythm.
  const heads = new Set<ChartMeasure>()
  for (const note of chart.notes) {
    if (isLong(note)) continue
    const at = analysis.sourceMap.spanOf(note)
    if (!at) continue
    let lo = 0
    let hi = measures.length - 1
    let found = -1
    while (lo <= hi) {
      const mid = (lo + hi) >> 1
      if (measures[mid].span.start <= at.start) {
        found = mid
        lo = mid + 1
      } else {
        hi = mid - 1
      }
    }
    if (found >= 0 && measures[found].span.contains(at.start)) heads.add(measures[found])
  }
  for (const m of measures) {
    // The note a slot is: slots per whole note (31 slots of #MEASURE 31/16 are sixteenths).
    const division = m.slots / m.length
    if (m.slots === 0 || !heads.has(m) || usual(division)) continue
    add(into, TjaDiagnosticKind.UnusualSlots, lines.line(m.span.start), m.span, String(m.slots), formatDecimals(division, 0, 2))
  }
  // Each branch: where each route it has written ends.
  const ends = new Map<string, number>()
  const keyOf = (branch: number, route: BranchRoute): string => `${branch}/${route}`
  for (const m of measures) {
    if (m.branchId < 0) continue
    const key = keyOf(m.branchId, m.route)
    ends.set(key, Math.max(ends.get(key) ?? -Number.MAX_VALUE, m.endTime))
  }
  for (const branch of chart.branches) {
    const written: { route: BranchRoute; end: number }[] = []
    for (const route of ALL_ROUTES) {
      const end = ends.get(keyOf(branch.id, route))
      if (end !== undefined) written.push({ route, end })
    }
    if (written.length < 2 || !written.some((w) => Math.abs(w.end - written[0].end) > 0.0005)) continue
    const span = analysis.sourceMap.spanOf(branch)
    if (!span) continue
    const parts = written.map((w) => `${'NEM'[w.route]} ${formatDecimals(w.end - branch.time, 0, 3)} s`)
    add(into, TjaDiagnosticKind.RoutesEndApart, lines.line(span.start), span, branch.id, parts.join(', '))
  }
}

/** A whole number of slots per whole note that is 2^a·3^b: halves, thirds, quarters, sixths… */
function usual(division: number): boolean {
  const whole = roundTiesEven(division)
  if (whole < 1 || Math.abs(division - whole) > 1e-3 * division) return false
  let n = whole
  while (n % 2 === 0) n /= 2
  while (n % 3 === 0) n /= 3
  return n === 1
}

/** The block command a name is a slip of (at most two edits, and less than half the name). */
function similar(name: string): string | undefined {
  let best: string | undefined
  let bestDistance = Infinity
  for (const keyword of TJA_COMMANDS) {
    if ((keyword.scope & TjaScope.Body) === 0 || keyword.name === '#END') continue
    const d = distance(name, keyword.name)
    if (d < bestDistance) {
      best = keyword.name
      bestDistance = d
    }
  }
  return bestDistance <= 2 && bestDistance * 2 < name.length ? best : undefined
}

/** The edit distance (Levenshtein). */
function distance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    let diagonal = row[0]
    row[0] = i
    for (let j = 1; j <= b.length; j++) {
      const above = row[j]
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, diagonal + (a[i - 1] === b[j - 1] ? 0 : 1))
      diagonal = above
    }
  }
  return row[b.length]
}
