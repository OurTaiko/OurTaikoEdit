// TJAParser's `Runtime/TjaQuickFix.cs`: what an editor can offer to mend a diagnostic, and to
// rewrite a block's balloon counts.

import { isBalloon } from 'otview/chart/chart'
import { TextSpan } from 'otview/chart/textSpan'
import { TjaDiagnosticKind, type TjaDiagnostic } from './tjaDiagnostic'
import type { TjaDocument } from './tjaDocument'
import { formatIn, pick } from './tjaText'

/** A replacement of a stretch of the text. */
export type TjaTextEdit = { readonly span: TextSpan; readonly newText: string }

/** The text with edits that do not overlap made, the last first (C# `TjaTextEdit.Apply`). */
export function applyEdits(text: string, edits: readonly TjaTextEdit[]): string {
  let out = text
  for (const e of [...edits].sort((a, b) => b.span.start - a.span.start)) out = out.slice(0, e.span.start) + e.newText + out.slice(e.span.end)
  return out
}

export type TjaCodeAction = {
  readonly title: string
  readonly edits: readonly TjaTextEdit[]
  /** What it fixes, if a diagnostic. */
  readonly fixes?: TjaDiagnostic
}

/** Titles in a language (`zh…`, `ja…`; anything else is English). */
export function fixesFor(document: TjaDocument, d: TjaDiagnostic, language?: string): TjaCodeAction[] {
  const fix = (title: string, span: TextSpan, newText: string): TjaCodeAction[] => [{ title, edits: [{ span, newText }], fixes: d }]
  const text = document.text
  switch (d.kind) {
    case TjaDiagnosticKind.LastMeasureWithoutComma:
      return fix(pick(language, 'End the measure with a comma', '在小节末尾加上逗号', '小節の終わりにカンマを付ける'), new TextSpan(d.span.end, 0), ',')
    case TjaDiagnosticKind.MissingCommaBeforeBranch:
      return fix(
        pick(language, 'End the measure before the branch', '在分歧前结束小节', '分岐の前で小節を終える'),
        new TextSpan(document.lines.lineStart(d.line), 0),
        ',\n',
      )
    case TjaDiagnosticKind.EndMissing: {
      // Where the block ended: the start of the line that ended it, or the end of the file.
      const alone = d.span.start < text.length || text.length === 0 || text.endsWith('\n') || text.endsWith('\r')
      const title = pick(language, 'Write the missing #END', '补上缺少的 #END', '足りない #END を書く')
      return fix(title, new TextSpan(d.span.start, 0), alone ? '#END\n' : '\n#END\n')
    }
    case TjaDiagnosticKind.SimilarCommand: {
      const name = String(d.args[0])
      let end = d.span.start
      while (end < d.span.end && text[end] !== ' ' && text[end] !== '\t') end++
      return fix(formatIn(language, 'Change to {0}', '改为 {0}', '{0} に直す', name), TextSpan.fromBounds(d.span.start, end), name)
    }
    default:
      return []
  }
}

/**
 * Every balloon of a block without its count written on it gets it, `7` becoming `7[n]`: the
 * chart plays the same (an inline count still takes its place in the lists). Undefined when
 * every balloon has one already, or the block does not parse.
 */
export function inlineBalloons(document: TjaDocument, course: string, side: string, language?: string): TjaCodeAction | undefined {
  const analysis = document.analyze(course, side)
  if (!analysis.chart || analysis.hasErrors) return undefined
  const edits: TjaTextEdit[] = []
  for (const note of analysis.chart.notes) {
    const span = isBalloon(note) ? analysis.sourceMap.spanOf(note) : undefined
    if (span?.length === 1) edits.push({ span: new TextSpan(span.end, 0), newText: `[${note.balloonHits}]` })
  }
  if (edits.length === 0) return undefined
  return { title: pick(language, 'Write the balloon counts on the balloons', '把打数写在气球上', '風船の打数を風船に書く'), edits }
}
