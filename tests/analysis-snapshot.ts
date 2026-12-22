// What src/tja/analysis answers about a chart, as lists of strings: the same the C# program of
// OurTaikoEdit's repository (reference/editor/Program.cs, `Library`) writes of TJAParser's editor
// API, so that the two can be compared line by line.

import { ALL_ROUTES } from 'otview/chart/chart'
import { hash } from 'otview/chart/canonical'
import { formatR } from 'otview/chart/number'
import type { TextSpan } from 'otview/chart/textSpan'
import {
  ALL_DIAGNOSTIC_KINDS,
  TJA_COMMANDS,
  TJA_HEADERS,
  TJA_SYNTAX_KIND_NAMES,
  TjaDocument,
  blockContains,
  summaryIn,
  tjaCompletion,
  tjaFolding,
  tjaFormat,
  tjaHover,
  tjaMessages,
  tjaQuickFix,
  tjaRefactor,
  tjaSignatureHelp,
  tjaSummary,
  type TjaCodeAction,
  type TjaDocumentBlock,
} from '@/tja/analysis'
import { TextSpan as Span } from 'otview/chart/textSpan'

export type Snapshot = Record<string, string[]>
/** A line of the reference: `answers` is null for a chart the C# library fails on (`crash`). */
export type ReferenceChart = { name: string; text: string; crash: string | null; answers: Snapshot | null }

const LANGUAGES = ['en', 'zh', 'ja'] as const

type Part = string | number | boolean | null | undefined

export class Answers {
  readonly lists: Snapshot = {}

  add(name: string, ...parts: Part[]): void {
    const line = parts.map((p) => (typeof p === 'number' && Number.isFinite(p) ? formatR(p) : String(p ?? ''))).join('\t')
    // Half a surrogate pair (each half is a note to the parser) is written to the reference as U+FFFD.
    ;(this.lists[name] ??= []).push(line.replace(/\p{Surrogate}/gu, '\uFFFD'))
  }
}

const at = (span: TextSpan | undefined): string => (span ? `${span.start}+${span.length}` : '')
const counts = (of: tjaSummary.ByRoute): string =>
  Object.entries(of)
    .map(([name, n]) => `${name}=${n}`)
    .join(' ')

export function snapshot(document: TjaDocument, places: readonly number[]): Snapshot {
  const a = new Answers()
  const text = document.text
  for (const t of document.syntax) a.add('syntax', TJA_SYNTAX_KIND_NAMES[t.kind], at(t.span), t.note)
  for (const b of document.blocks) a.add('blocks', b.course, b.side, b.line, at(b.startSpan), at(b.endSpan))
  for (const d of document.diagnostics()) {
    a.add('diagnostics', d.code, d.severity, d.line, at(d.span), d.message, d.messageIn('en'), d.messageIn('zh'), d.messageIn('ja'))
    for (const language of LANGUAGES) for (const fix of tjaQuickFix.fixesFor(document, d, language)) action(a, 'fixes', fix)
  }
  for (const r of tjaFolding.ranges(document)) a.add('folds', r.kind, r.startLine, r.endLine)
  for (const h of tjaSummary.hints(document, new Span(0, text.length))) a.add('hints', h.offset, h.label)
  for (const s of tjaSummary.blocks(document)) {
    const titles = LANGUAGES.map((language) => tjaSummary.titleIn(s, language))
    a.add('summaries', s.block.line, s.hash, s.duration, counts(s.notes), counts(s.combo), counts(s.peakPerSecond), ...titles)
  }
  for (const resolution of [0, 16, 48]) for (const e of tjaFormat.edits(document, resolution)) a.add('format', resolution, at(e.span), e.newText)
  for (const b of document.blocks) analysis(a, document, b)
  for (const offset of places) place(a, document, offset)
  return a.lists
}

/** Every command, header and kind of diagnostic: the first line of a reference file (`SCHEMA`). */
export const SCHEMA = '(schema)'

export function schemaSnapshot(): Snapshot {
  const a = new Answers()
  for (const k of [...TJA_COMMANDS, ...TJA_HEADERS]) {
    const summaries = LANGUAGES.map((language) => summaryIn(k, language))
    a.add('keywords', k.name, k.scope, k.origin, k.inHash, k.onError, k.section, ...summaries, tjaHover.signature(k))
    for (const p of k.parameters) a.add('parameters', k.name, p.name, p.type, p.optional, p.unit, p.values.join(' '))
  }
  const holes = ['{0}', '{1}']
  for (const kind of ALL_DIAGNOSTIC_KINDS) {
    const messages = ['en', 'zh-cn', 'ja'].map((language) => tjaMessages.format(kind, language, holes))
    a.add('kinds', kind.code, kind.severity, kind.fromParser, kind.format, ...messages)
  }
  return a.lists
}

function analysis(a: Answers, document: TjaDocument, b: TjaDocumentBlock): void {
  const r = document.analyze(b.course, b.side)
  const chart = r.chart
  a.add('analyses', b.course, b.side, at(r.startSpan), at(r.endSpan), r.hasErrors, chart && hash(chart))
  for (const d of r.diagnostics) a.add('blockDiagnostics', d.code, d.line, at(d.span), d.message)
  if (!chart) return
  const map = r.sourceMap
  for (const w of chart.warnings) a.add('warnings', w)
  const bars = new Map(chart.bars.map((bar, i) => [bar, i]))
  for (const m of r.measures) {
    const { index, playedIndex, span, startTime, endTime, bpm, length, slots, branchId, route, bar } = m
    a.add('measures', index, playedIndex, at(span), startTime, endTime, bpm, length, slots, branchId, route, bars.get(bar) ?? -1)
  }
  for (const route of ALL_ROUTES) {
    a.add(
      'played',
      route,
      r
        .played(route)
        .map((m) => m.index)
        .join(' '),
    )
  }
  for (const n of chart.notes) a.add('notes', n.kind, n.time, n.endTime, at(map.spanOf(n)), at(map.tailSpanOf(n)))
  for (const n of chart.bars) a.add('bars', n.time, at(map.spanOf(n)))
  const events: [string, readonly object[]][] = [
    ['branch', chart.branches],
    ['section', chart.sections],
    ['judge', chart.judgeMoves],
    ['gogo', chart.gogos],
    ['tempo', chart.tempos],
    ['alpha', chart.laneAlphas],
  ]
  for (const [name, items] of events) for (const item of items) a.add('items', name, at(map.spanOf(item)))
  for (const route of ALL_ROUTES) {
    for (const part of [0, 0.31, 0.77]) {
      const near = r.noteNear(chart.duration * part, route)
      a.add('near', route, part, near && chart.notes.indexOf(near))
    }
  }
  for (const language of LANGUAGES) {
    const inline = tjaQuickFix.inlineBalloons(document, b.course, b.side, language)
    if (inline) action(a, 'inline', inline)
  }
}

function place(a: Answers, document: TjaDocument, offset: number): void {
  a.add('places', offset)
  const { line, column } = document.lines.position(offset)
  a.add('positions', offset, line, column, document.lines.offset(line, column), document.blockAt(offset)?.line)
  for (const language of LANGUAGES) {
    const items = tjaCompletion.at(document, offset, language)
    a.add('completion', offset, language, items.map((i) => `${COMPLETION_KINDS[i.kind]} ${i.label} ${at(i.replace)} ${i.insert} ${i.detail}`).join('\n'))
  }
  for (const language of LANGUAGES) {
    const h = tjaHover.at(document, offset, language)
    if (!h) continue
    const about = [h.note?.time, h.tail ?? false, h.measure?.index, h.slot ?? 0, h.balloonList, h.balloonIndex ?? 0, h.inline ?? false, h.keyword?.name]
    a.add('hover', offset, language, at(h.span), h.markdown, ...about)
  }
  const s = tjaSignatureHelp.at(document, offset)
  if (s) a.add('signature', offset, s.keyword.name, s.label, s.parameters.map(([start, length]) => `${start}+${length}`).join(' '), s.active)
  for (const b of document.blocks) {
    if (!blockContains(b, offset)) continue
    const t = document.analyze(b.course, b.side).stateAt(offset)
    if (t) {
      const speed = [t.time, t.beat, t.bpm, t.measureLength, t.scrollX, t.scrollY, t.scrollMode, t.barline, t.gogo, t.suddenShow, t.suddenMove]
      const written = [t.measure, t.playedMeasure, t.slot, t.slots, t.branchId, t.route, t.openRoll]
      a.add('states', offset, ...speed, ...written, t.balloonList, t.balloonIndex, t.nextBalloonHits, t.balloonListed)
    }
    const language = LANGUAGES[offset % 3]
    const split = tjaRefactor.split(document, b.course, b.side, offset, language)
    if (split) action(a, 'split', split)
    const join = tjaRefactor.join(document, b.course, b.side, offset, language)
    if (join) action(a, 'join', join)
  }
}

/** In C# an enumeration, written by number. */
const COMPLETION_KINDS: Record<tjaCompletion.TjaCompletionKind, string> = { header: 'Header', command: 'Command', value: 'Value', note: 'Note' }

function action(a: Answers, name: string, of: TjaCodeAction): void {
  a.add(name, of.title, of.fixes?.code, of.edits.map((e) => `${at(e.span)}=${e.newText}`).join(' '))
}

/** The lines two snapshots differ in, the first few of each list. */
export function differences(name: string, want: Snapshot, got: Snapshot): string[] {
  const found: string[] = []
  for (const list of new Set([...Object.keys(want), ...Object.keys(got)])) {
    const wanted = want[list] ?? []
    const have = got[list] ?? []
    let shown = 0
    for (let i = 0; i < Math.max(wanted.length, have.length) && shown < 3; i++) {
      if (wanted[i] === have[i]) continue
      shown++
      const [w, h] = [JSON.stringify(wanted[i]), JSON.stringify(have[i])]
      let from = 0
      while (w && h && from < w.length && w[from] === h[from]) from++
      const near = (line: string | undefined): string => (line === undefined ? '(none)' : line.slice(Math.max(0, from - 60), from + 200))
      found.push(`${name} ${list}[${i}]\n  C#         ${near(w)}\n  TypeScript ${near(h)}`)
    }
  }
  return found
}
