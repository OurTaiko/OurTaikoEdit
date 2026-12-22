// TJAParser's `Runtime/TjaSummary.cs`: hints written into the text (a measure's number, time and
// BPM) and each block at a glance.

import { ALL_ROUTES, NoteKind, resolveRoute, type BranchRoute, type TaikoChart } from 'otview/chart/chart'
import { hash } from 'otview/chart/canonical'
import type { TextSpan } from 'otview/chart/textSpan'
import { formatDecimals } from './numberFormat'
import type { TjaDocument, TjaDocumentBlock } from './tjaDocument'
import { formatIn } from './tjaText'

/** A hint written into the text where it applies: a measure's number and time, and its BPM where that changes. */
export type TjaInlayHint = { readonly offset: number; readonly label: string }

/** What is counted, by route: `unbranched`, or `normal`, `expert`, `master`. */
export type ByRoute = Readonly<Record<string, number>>

/**
 * One block at a glance: the notes to hit (don and ka, 1 to 4), the combo (those and Kadon), the
 * most of those in any one second, the length and the hash.
 */
export type TjaBlockSummary = {
  readonly block: TjaDocumentBlock
  readonly hash: string
  readonly duration: number
  readonly notes: ByRoute
  readonly combo: ByRoute
  readonly peakPerSecond: ByRoute
}

/** A summary in one line (`zh…`, `ja…`; anything else is English; C# `TjaBlockSummary.TitleIn`). */
export function titleIn(summary: TjaBlockSummary, language?: string): string {
  const routes = (byRoute: ByRoute): string => Object.values(byRoute).join('/')
  return formatIn(
    language,
    '{0} notes · max combo {1} · {2} s · peak {3}/s · {4}…',
    '{0} 个音符 · 最大连击 {1} · {2} 秒 · 峰值 {3}/秒 · {4}…',
    '音符 {0} · 最大コンボ {1} · {2} 秒 · ピーク {3}/秒 · {4}…',
    routes(summary.notes),
    routes(summary.combo),
    formatDecimals(summary.duration, 0, 3),
    routes(summary.peakPerSecond),
    summary.hash.slice(0, 15),
  )
}

/** The hints of the measures that start in a stretch of the text. */
export function hints(document: TjaDocument, within: TextSpan): TjaInlayHint[] {
  const found: TjaInlayHint[] = []
  for (const block of document.distinctBlocks) {
    if (block.endSpan.end < within.start || block.startSpan.start > within.end) continue
    let bpm = NaN
    for (const m of document.analyze(block.course, block.side).measures) {
      const changed = m.bpm !== bpm
      bpm = m.bpm
      if (m.span.start < within.start || m.span.start > within.end) continue
      let label = `#${m.playedIndex + 1} ${formatDecimals(m.startTime, 3, 3)}s`
      if (changed) label += ` ♩${formatDecimals(m.bpm, 0, 3)}`
      found.push({ offset: m.span.start, label })
    }
  }
  return found.sort((a, b) => a.offset - b.offset)
}

/** Summaries of charts already made: a block an edit elsewhere only moved keeps its chart's parts. */
const made = new WeakMap<TaikoChart['notes'], Omit<TjaBlockSummary, 'block'>>()

/** Each block that parses, at its #START. */
export function blocks(document: TjaDocument): TjaBlockSummary[] {
  const summaries: TjaBlockSummary[] = []
  for (const block of document.distinctBlocks) {
    const analysis = document.analyze(block.course, block.side)
    if (!analysis.chart || analysis.hasErrors) continue
    let summary = made.get(analysis.chart.notes)
    if (!summary) {
      summary = summarize(analysis.chart)
      made.set(analysis.chart.notes, summary)
    }
    summaries.push({ block, ...summary })
  }
  return summaries
}

function summarize(chart: TaikoChart): Omit<TjaBlockSummary, 'block'> {
  const routes: readonly (readonly [string, BranchRoute | undefined])[] =
    chart.branches.length === 0 ? [['unbranched', undefined]] : (['normal', 'expert', 'master'] as const).map((name, r) => [name, ALL_ROUTES[r]] as const)
  const notes: Record<string, number> = {}
  const combo: Record<string, number> = {}
  const peakPerSecond: Record<string, number> = {}
  for (const [name, route] of routes) {
    const times: number[] = []
    let hits = 0
    for (const note of chart.notes) {
      if (route !== undefined && note.branchId >= 0 && note.route !== resolveRoute(chart.branches[note.branchId], route)) continue
      const donOrKa = note.kind >= NoteKind.Don && note.kind <= NoteKind.BigKa
      if (donOrKa) hits++
      if (donOrKa || note.kind === NoteKind.Kadon) times.push(note.time)
    }
    times.sort((a, b) => a - b)
    let most = 0
    for (let i = 0, j = 0; i < times.length; i++) {
      while (times[i] - times[j] >= 1) j++
      most = Math.max(most, i - j + 1)
    }
    notes[name] = hits
    combo[name] = times.length
    peakPerSecond[name] = most
  }
  return { hash: hash(chart), duration: chart.duration, notes, combo, peakPerSecond }
}
