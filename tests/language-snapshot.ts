// What src/tja/language.ts answers about a chart, as lists of strings: the same
// reference/editor/Program.cs (`Language`) writes of the old app's TjaLanguage, so that the two
// can be compared line by line. How answers are written is OTView's tests' (editor-snapshot.ts).

import { TextSpan, TjaDocument, TjaSyntaxKind } from 'otview/editor'
import type { ChartAnalysis, ChartLanguage, CodeAction, SourceSpan } from '@/model/types'
import { Answers, type Snapshot } from '../external/OTView/tests/editor-snapshot'

const at = (span: SourceSpan | null): string => (span ? `${span.line}:${span.column}+${span.length}` : '')

export function languageSnapshot(tja: ChartLanguage, text: string, places: readonly (readonly [line: number, column: number])[]): Snapshot {
  const a = new Answers()
  a.add('language', tja.messageLanguage)
  const count = Math.max(1, tja.analyze(text, 0).blocks.length)
  const document = new TjaDocument(text)
  const lines = document.lines
  for (let block = 0; block < count; block++) view(a, document, tja.analyze(text, block), block)
  for (const f of tja.folds(text)) a.add('folds', f.kind, f.startLine, f.endLine)
  for (const [from, to] of [
    [1, lines.lineCount],
    [Math.trunc(lines.lineCount / 3), Math.trunc(lines.lineCount / 2)],
  ]) {
    for (const h of tja.hints(text, from, to)) a.add('hints', from, to, h.line, h.column, h.label)
  }
  const format = tja.format(text)
  if (format) edits(a, 'format', format)
  for (const s of tja.summaries(text)) a.add('summaries', s.block, s.text, s.hash)
  for (const c of tja.newBlockCourses(tja.analyze(text, 0))) a.add('courses', c.id, c.name, c.level)
  for (const [line, column] of places) {
    a.add('places', line, column)
    const complete = tja.complete(text, line, column)
    const items = complete.items.map((i) => `${i.text} ${i.label} ${i.detail}`).join('\n')
    a.add('completion', line, column, complete.items.length === 0 ? null : complete.replaceColumn, items)
    const h = tja.hover(text, line, column)
    if (h) a.add('hover', line, column, at(h.span), h.markdown)
    const s = tja.signature(text, line, column)
    if (s) a.add('signature', line, column, s.label, s.parameters.map(([start, length]) => `${start}+${length}`).join(' '), s.active, s.summary)
    const offset = lines.offset(line, column - 1)
    for (const action of tja.actions(tja.analyze(text, offset % count), line, column)) edits(a, 'actions', action)
  }
  const { lyrics, movie, scenePreset } = tja.analyze(text, 0)
  a.add('media', lyrics.join('|'), movie?.file, movie?.offset, scenePreset)
  return a.lists
}

function view(a: Answers, document: TjaDocument, r: ChartAnalysis, block: number): void {
  a.add('analysis', block, r.block, r.title, r.audio, r.hasErrors, r.startLine, r.endLine, r.chart?.notes.length)
  if (block === 0) {
    for (const b of r.blocks) a.add('blocks', b.index, b.name, b.course, b.side, b.level, b.startLine, b.isBranching)
    for (const d of r.diagnostics) a.add('diagnostics', d.code, d.severity, at(d.source), d.message)
  }
  for (const m of r.measures) {
    a.add('measures', m.index, m.playedIndex, m.branchId, m.route, m.time, m.endTime, m.bpm, m.length, at(m.comma))
    for (const s of m.slots) a.add('slots', at(s.source), s.token, s.time, s.note?.kind)
  }
  if (!r.chart) return
  for (const n of r.chart.notes) a.add('sources', at(r.sourceOf(n)), at(r.tailOf(n)))
  for (const c of r.commands) {
    if (markedBefore(document, c.source)) a.add('commands', c.name, c.value, at(c.source))
    else a.add('commands', c.name, c.value, at(c.source), c.time, c.branchId, c.route)
  }
  for (const b of r.branches) a.add('branches', b.id, b.start.value, at(b.start.source), b.start.time, b.time, b.endTime, b.decisionTime)
}

/**
 * Whether a branch marker comes between a command and the next slot: there the old app named the
 * wrong route (language.ts says how), and only what is written is compared.
 */
function markedBefore(document: TjaDocument, command: SourceSpan): boolean {
  const from = document.lines.offset(command.line, command.column - 1)
  for (const { kind, span } of document.syntax) {
    if (span.start <= from) continue
    if (kind >= TjaSyntaxKind.Note && kind <= TjaSyntaxKind.Unknown && kind !== TjaSyntaxKind.InlineCount) return false
    if (kind === TjaSyntaxKind.Command && /^#(BRANCHSTART|BRANCHEND|N|E|M)$/i.test(textAt(document, span))) return true
  }
  return false
}

const textAt = (document: TjaDocument, span: TextSpan): string => document.text.slice(span.start, span.end)

function edits(a: Answers, name: string, action: CodeAction): void {
  a.add(name, action.title, action.isQuickFix, action.edits.map((e) => `${at(e)}=${e.newText}`).join(' '))
}
