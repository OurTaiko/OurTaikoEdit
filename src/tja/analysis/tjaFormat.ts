// TJAParser's `Runtime/TjaFormat.cs`: tidying that changes nothing played: command names and
// header keys in capitals, and, when a resolution is asked (slots per whole note, 16 for
// sixteenths), each measure written alone on its line in that many slots of its length, where
// the notes allow it. Every block's hash is checked: a block whose measures would play
// differently keeps them as written.

import { hash } from 'otview/chart/canonical'
import { roundTiesEven } from 'otview/chart/number'
import { TjaError, parse } from 'otview/chart/parser'
import { upperInvariant } from 'otview/chart/text'
import { TextSpan } from 'otview/chart/textSpan'
import type { ChartMeasure } from './tjaAnalysis'
import type { TjaDocument } from './tjaDocument'
import { applyEdits, type TjaTextEdit } from './tjaQuickFix'
import { plainNotes, stretch } from './tjaRefactor'
import { TjaSyntaxKind } from './tjaSyntax'

export function edits(document: TjaDocument, resolution = 0): TjaTextEdit[] {
  const text = document.text
  const found: TjaTextEdit[] = []
  for (const token of document.syntax) {
    if (token.kind !== TjaSyntaxKind.Command && token.kind !== TjaSyntaxKind.HeaderKey) continue
    const written = text.slice(token.span.start, token.span.end)
    const upper = upperInvariant(written)
    if (upper !== written) found.push({ span: token.span, newText: upper })
  }
  if (resolution <= 0) return found

  // Measures, block by block, with the hashes they must keep.
  const rewritten = document.distinctBlocks.flatMap((block) => {
    const analysis = document.analyze(block.course, block.side)
    if (!analysis.chart || analysis.hasErrors) return []
    const measures: TjaTextEdit[] = []
    for (const m of analysis.measures) {
      const newText = rewrite(text, m, resolution)
      if (newText !== undefined) measures.push({ span: TextSpan.fromBounds(m.span.start, m.span.end - 1), newText })
    }
    return measures.length === 0 ? [] : [{ block, hash: hash(analysis.chart), measures }]
  })
  // Keep a block's measures only where it still plays as it did.
  const after = applyEdits(text, [...found, ...rewritten.flatMap((b) => b.measures)])
  for (const b of rewritten) if (hashOf(after, b.block.course, b.block.side) === b.hash) found.push(...b.measures)
  return found
}

function hashOf(text: string, course: string, side: string): string | undefined {
  try {
    return hash(parse(text, course, side))
  } catch (error) {
    if (error instanceof TjaError) return undefined
    throw error
  }
}

/**
 * A measure's notes in `resolution` slots per whole note, or undefined to leave it: only a
 * measure that is one line of notes and its comma.
 */
function rewrite(text: string, m: ChartMeasure, resolution: number): string | undefined {
  const notes = plainNotes(text, m)
  if (notes === undefined) return undefined
  const exact = resolution * m.length
  const target = roundTiesEven(exact)
  if (target < 1 || Math.abs(exact - target) > 1e-9 || target === m.slots) return undefined
  if (target % m.slots === 0) return stretch(notes, target / m.slots)
  if (m.slots % target !== 0) return undefined
  const k = m.slots / target
  let kept = ''
  for (let i = 0; i < notes.length; i++) {
    if (i % k === 0) kept += notes[i]
    else if (notes[i] !== '0') return undefined
  }
  return kept
}
