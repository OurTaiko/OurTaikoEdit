// TJAParser's `Runtime/TjaRefactor.cs`: rewrites of measures that keep every note where it is: a
// measure split in two at a slot, or joined with the next. Each is checked on its result (the
// same notes at the same times, one bar line more or less) and not offered otherwise.

import { write } from 'otview/chart/canonical'
import type { TaikoChart } from 'otview/chart/chart'
import { formatR, roundTiesEven } from 'otview/chart/number'
import { isBlank, trim } from 'otview/chart/text'
import { TextSpan } from 'otview/chart/textSpan'
import { analyze, type ChartMeasure, type TjaAnalysis } from './tjaAnalysis'
import type { TjaDocument } from './tjaDocument'
import { applyEdits, type TjaCodeAction, type TjaTextEdit } from './tjaQuickFix'
import { pick } from './tjaText'

/**
 * The measure at an offset split before the slot there: `#MEASURE` lengths for both halves, then
 * the measure's own length again.
 */
export function split(document: TjaDocument, course: string, side: string, offset: number, language?: string): TjaCodeAction | undefined {
  const analysis = document.analyze(course, side)
  const m = plainMeasure(document, analysis, offset)
  if (!m) return undefined
  const k = offset - m.span.start
  if (k < 1 || k >= m.slots) return undefined
  const notes = document.text.slice(m.span.start, m.span.start + m.slots)
  const newText = [
    `#MEASURE ${fraction((m.length * k) / m.slots)}`,
    `${notes.slice(0, k)},`,
    `#MEASURE ${fraction((m.length * (m.slots - k)) / m.slots)}`,
    `${notes.slice(k)},`,
    `#MEASURE ${fraction(m.length)}`,
  ].join('\n')
  return checked(document, analysis, pick(language, 'Split the measure here', '在此处拆分小节', 'ここで小節を分ける'), { span: m.span, newText }, 1)
}

/**
 * The measure at an offset joined with the next: both on one grid, one #MEASURE for the two,
 * then the second's length again.
 */
export function join(document: TjaDocument, course: string, side: string, offset: number, language?: string): TjaCodeAction | undefined {
  const analysis = document.analyze(course, side)
  const m = plainMeasure(document, analysis, offset)
  if (!m) return undefined
  const text = document.text
  const next = analysis.measures[analysis.measures.indexOf(m) + 1]
  if (!next || plainMeasure(document, analysis, next.span.start) !== next || next.branchId !== m.branchId || next.route !== m.route) return undefined
  if (!isBlank(text.slice(m.span.end, next.span.start))) return undefined
  // One grid for both: the greatest slot that divides both measures' slots (lengths as fractions
  // p/q, a slot of p/(q·slots)).
  const one = parts(m.length)
  const two = parts(next.length)
  if (!one || !two) return undefined
  const a = one[0] * two[1] * next.slots
  const b = two[0] * one[1] * m.slots
  const g = gcd(a, b)
  const k1 = a / g
  const k2 = b / g
  if (k1 * m.slots + k2 * next.slots > 4096) return undefined
  const first = stretch(text.slice(m.span.start, m.span.start + m.slots), k1)
  const second = stretch(text.slice(next.span.start, next.span.start + next.slots), k2)
  const newText = `#MEASURE ${fraction(m.length + next.length)}\n${first}${second},\n#MEASURE ${fraction(next.length)}`
  const span = TextSpan.fromBounds(m.span.start, next.span.end)
  return checked(document, analysis, pick(language, 'Join with the next measure', '与下一小节合并', '次の小節とつなげる'), { span, newText }, -1)
}

/** The measure at an offset if it is written alone on its line, notes and a comma only. */
function plainMeasure(document: TjaDocument, analysis: TjaAnalysis, offset: number): ChartMeasure | undefined {
  if (!analysis.chart || analysis.hasErrors) return undefined
  const m = analysis.measures.find((x) => x.span.contains(offset))
  if (!m || plainNotes(document.text, m) === undefined) return undefined
  const lines = document.lines
  const line = lines.line(m.span.start)
  const end = line < lines.lineCount ? lines.lineStart(line + 1) : document.text.length
  return trim(document.text.slice(lines.lineStart(line), end)) === document.text.slice(m.span.start, m.span.end) ? m : undefined
}

/** A measure's notes, if it is written as they and its comma alone (no commands, counts or comments in it). */
export function plainNotes(text: string, m: ChartMeasure): string | undefined {
  if (m.slots === 0 || m.span.length !== m.slots + 1) return undefined
  const written = text.slice(m.span.start, m.span.end)
  return /^[0-9A-Z]+,$/.test(written) ? written.slice(0, -1) : undefined
}

function gcd(a: number, b: number): number {
  return b === 0 ? a : gcd(b, a % b)
}

/** Each note with `k` - 1 blanks after it. */
export function stretch(notes: string, k: number): string {
  let out = ''
  for (const c of notes) out += c + '0'.repeat(k - 1)
  return out
}

const DENOMINATORS = [4, 8, 16, 32, 64, 128, 12, 24, 48, 96, 192, 3, 6, 5, 10, 20, 40, 7, 14, 28] as const

/** A length in whole notes as a fraction p/q (0.75 as 3/4), if it is one of a usual q. */
function parts(length: number): [number, number] | undefined {
  for (const d of DENOMINATORS) {
    const n = length * d
    const whole = roundTiesEven(n)
    if (Math.abs(n - whole) < 1e-9) return [whole, d]
  }
  return undefined
}

/** A length in whole notes as #MEASURE writes it. */
function fraction(length: number): string {
  const pq = parts(length)
  return pq ? `${pq[0]}/${pq[1]}` : `${formatR(length)}/1`
}

/** The edit if its result has the same notes at the same times and `bars` more bar lines. */
function checked(document: TjaDocument, analysis: TjaAnalysis, title: string, edit: TjaTextEdit, bars: number): TjaCodeAction | undefined {
  const result = analyze(applyEdits(document.text, [edit]), analysis.course, analysis.side)
  if (!analysis.chart || !result.chart || result.hasErrors || result.chart.bars.length !== analysis.chart.bars.length + bars) return undefined
  // Everything played but the bar lines the same (times, speeds, the beat clock BM/HB notes move
  // by: a floating sum over other measures may differ in its last digits).
  if (withoutBars(result.chart) !== withoutBars(analysis.chart)) return undefined
  return { title, edits: [edit] }
}

/** The canonical text but bar lines and what refers to them (the lists, branches' first entries). */
export function withoutBars(chart: TaikoChart): string {
  return write(chart)
    .split('\n')
    .filter((line) => !/^(?:b|bars|list|br) /.test(line))
    .join('\n')
}
