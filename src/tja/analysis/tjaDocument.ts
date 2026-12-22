// TJAParser's `Runtime/TjaDocument.cs`: an editor's text at one version, read block by block as
// asked (`analyze`). A new version (`withText`, `withChange`) reuses the analyses of the one
// before for every block the edit did not touch: its lines and every header line before it are
// the same, only moved. Those analyses are moved to where the block now stands rather than read
// again, and are equal to a fresh `analyze`. A snapshot is not changed by later versions.

import { LineKind, type TjaLine } from 'otview/chart/lines'
import { atLine, sideOfStart } from 'otview/chart/parser'
import { TextSpan } from 'otview/chart/textSpan'
import { ReadText } from './readText'
import type { TjaSourceText } from './textSpan'
import { TjaAnalysis, analyzeRead } from './tjaAnalysis'
import { TjaDiagnostic } from './tjaDiagnostic'
import { check } from './tjaLint'
import { tokenize, type TjaSyntaxToken } from './tjaSyntax'

/**
 * One #START of a document: COURSE as written (what `analyze` takes), its side, its #START line
 * and where it ends (its #END, or where a missing #END would be).
 */
export type TjaDocumentBlock = {
  readonly course: string
  readonly side: string
  readonly line: number
  readonly startSpan: TextSpan
  readonly endSpan: TextSpan
}

/** Whether an offset is in a block's body: from the end of #START to the start of its end (C# `TjaDocumentBlock.Contains`). */
export function blockContains(block: TjaDocumentBlock, offset: number): boolean {
  return offset >= block.startSpan.end && offset <= block.endSpan.start
}

export class TjaDocument {
  /** The text with its lines read and where each stands. */
  readonly file: ReadText
  readonly version: number
  /** This version's analyses, by course as asked and side. */
  private readonly analyses = new Map<string, TjaAnalysis>()
  /** Analyses of earlier versions not yet asked for here: reused if still valid, else read again. */
  private readonly earlier: ReadonlyMap<string, TjaAnalysis>
  private tokens: readonly TjaSyntaxToken[] | undefined
  private blockList: readonly TjaDocumentBlock[] | undefined
  /** How many analyses this version moved from an earlier one, and read afresh. */
  reused = 0
  fresh = 0

  constructor(text: string, version = 0, earlier: ReadonlyMap<string, TjaAnalysis> = new Map()) {
    this.file = new ReadText(text)
    this.version = version
    this.earlier = earlier
  }

  get text(): string {
    return this.file.text
  }

  /** Lines and columns of `text`. */
  get lines(): TjaSourceText {
    return this.file.table
  }

  /** The next version with this text. This one stays as it is, for whoever still reads it. */
  withText(text: string, version = this.version + 1): TjaDocument {
    return new TjaDocument(text, version, new Map([...this.earlier, ...this.analyses]))
  }

  /** The next version with `length` characters from `start` replaced by `text` (an LSP change). */
  withChange(start: number, length: number, text: string, version = this.version + 1): TjaDocument {
    return this.withText(this.text.slice(0, start) + text + this.text.slice(start + length), version)
  }

  /** The whole text as syntax tokens, made once per version. */
  get syntax(): readonly TjaSyntaxToken[] {
    return (this.tokens ??= tokenize(this.file))
  }

  /** The block whose body an offset is in. */
  blockAt(offset: number): TjaDocumentBlock | undefined {
    return this.blocks.find((block) => blockContains(block, offset))
  }

  /** Every #START, in file order. */
  get blocks(): readonly TjaDocumentBlock[] {
    return (this.blockList ??= blocksOf(this.file))
  }

  /** The blocks `analyze` tells apart: the first of each course and side. */
  get distinctBlocks(): readonly TjaDocumentBlock[] {
    const seen = new Set<string>()
    return this.blocks.filter((block) => {
      const key = keyOf(block.course, block.side)
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
  }

  /**
   * Every problem of the document: each block's, analysed as asked, once each where several
   * blocks share one (a header before them all), and the editor's checks (TJA3xxx), in the order
   * of the text (a block's own order where they meet).
   */
  diagnostics(): TjaDiagnostic[] {
    const all: TjaDiagnostic[] = []
    const seen = new Set<string>()
    const add = (d: TjaDiagnostic): void => {
      const key = `${d.code}\t${d.span.start}\t${d.span.length}\t${d.message}`
      if (seen.has(key)) return
      seen.add(key)
      all.push(d)
    }
    for (const block of this.distinctBlocks) this.analyze(block.course, block.side).diagnostics.forEach(add)
    check(this).forEach(add)
    return all.sort((a, b) => a.span.start - b.span.start)
  }

  /** One block, as `analyze` (tjaAnalysis.ts) reads it. */
  analyze(course = 'Oni', side = 'single'): TjaAnalysis {
    const key = keyOf(course, side)
    const done = this.analyses.get(key)
    if (done) return done
    const old = this.earlier.get(key)
    let analysis = old && moved(old, this)
    if (analysis) {
      this.reused++
    } else {
      this.fresh++
      analysis = analyzeRead(this.file, course, side, this.version)
    }
    this.analyses.set(key, analysis)
    return analysis
  }
}

function keyOf(course: string, side: string): string {
  return `${side}\n${course}`
}

function blocksOf(file: ReadText): TjaDocumentBlock[] {
  const blocks: { course: string; side: string; line: number; startSpan: TextSpan; endSpan: TextSpan }[] = []
  let course = 'Oni'
  for (let i = 0; i < file.lines.length; i++) {
    const line = file.lines[i]
    if (line.kind === LineKind.Header && line.key === 'COURSE') course = line.value
    // An #END with no #START before it moves the end of the block above, as in C#.
    if (line.kind === LineKind.End && blocks.length > 0) blocks[blocks.length - 1].endSpan = file.positions[i].span(0, line.implicit ? 0 : line.text.length)
    if (line.kind !== LineKind.Start) continue
    const startSpan = file.positions[i].span(0, line.text.length)
    // Every #START gets an end further on.
    blocks.push({ course, side: sideOfStart(line.value), line: line.line, startSpan, endSpan: startSpan })
  }
  return blocks
}

/**
 * An earlier analysis moved into a document's text, or undefined when the edit may have changed
 * it. It is moved only when every line that matters to it (`readLines`: every line up to its
 * block's end but the other blocks' bodies) is the same there, character for character, and has
 * moved as the edit moves it.
 */
function moved(old: TjaAnalysis, document: TjaDocument): TjaAnalysis | undefined {
  if (old.chart === undefined || old.startLineIndex < 0) return undefined
  const before = old.text
  const text = document.text
  // The edit: what lies between the common start and the common end.
  const max = Math.min(before.length, text.length)
  let start = 0
  while (start < max && before.charCodeAt(start) === text.charCodeAt(start)) start++
  let end = 0
  while (end < max - start && before.charCodeAt(before.length - 1 - end) === text.charCodeAt(text.length - 1 - end)) end++
  const oldEnd = before.length - end
  const newEnd = text.length - end
  const delta = text.length - before.length
  const same = (value: number): number => value
  if (start === before.length && start === text.length) return copy(old, document, same, same, same, old.readLines, old.startLineIndex)
  // An edit that makes or breaks a comment (a / or * in it or beside it) can change how any later
  // line reads: not reused.
  if (touchesComment(before, start, oldEnd) || touchesComment(text, start, newEnd)) return undefined
  // An edit in or next to the block itself: read it again, without looking further.
  if (start <= old.endSpan.end && oldEnd >= old.startSpan.start) return undefined
  // A position moves with the text after the edit; a span's end (just past its last character) at
  // the edit's start stays, so text inserted right after a span is not in it. A position within
  // the edit has nowhere to go: the block is read again.
  let lost = false
  const move = (offset: number): number => {
    if (offset < start) return offset
    if (offset < oldEnd) lost = true
    return offset + delta
  }
  const moveEnd = (offset: number): number => {
    if (offset <= start) return offset
    if (offset < oldEnd) lost = true
    return offset + delta
  }
  const oldLines = old.lines
  const newLines = document.lines

  /** The same line: equal characters, and its start moved as the edit moves it. */
  const sameLine = (was: number, is: number): boolean => {
    const a = oldLines.lineStart(was)
    const b = newLines.lineStart(is)
    if (move(a) !== b || lost) return false
    const lengthA = lineLength(before, oldLines, was)
    if (lengthA !== lineLength(text, newLines, is)) return false
    // What lies wholly before or after the edit is the same text.
    return a + lengthA <= start || a >= oldEnd || before.slice(a, a + lengthA) === text.slice(b, b + lengthA)
  }

  // Walk the new text's lines beside the old relevant ones.
  const read: TjaLine[] = []
  let startIndex = -1
  for (const line of document.file.lines) {
    if (read.length === old.readLines.length) break
    // The other blocks' bodies do not matter (and were not kept).
    if (line.kind === LineKind.Body && startIndex < 0) continue
    const was = old.readLines[read.length]
    if (was.kind !== line.kind || was.implicit !== line.implicit || was.text !== line.text || !sameLine(was.line, line.line)) return undefined
    if (read.length === old.startLineIndex) startIndex = read.length
    read.push(line)
    if (startIndex >= 0 && line.kind === LineKind.End) break
  }
  if (read.length !== old.readLines.length || startIndex < 0) return undefined
  const result = copy(old, document, move, moveEnd, (line) => (line === 0 ? 0 : newLines.line(move(oldLines.lineStart(line)))), read, startIndex)
  return lost ? undefined : result
}

function touchesComment(text: string, start: number, end: number): boolean {
  for (let i = Math.max(0, start - 1); i < Math.min(text.length, end + 1); i++) if (text[i] === '/' || text[i] === '*') return true
  return false
}

function lineLength(text: string, lines: TjaSourceText, line: number): number {
  return (line < lines.lineCount ? lines.lineStart(line + 1) : text.length) - lines.lineStart(line)
}

/** The analysis with its spans and lines moved; the warnings follow the diagnostics. */
function copy(
  old: TjaAnalysis,
  document: TjaDocument,
  move: (offset: number) => number,
  moveEnd: (offset: number) => number,
  moveLine: (line: number) => number,
  readLines: readonly TjaLine[],
  startLineIndex: number,
): TjaAnalysis {
  // A span over several lines (a measure) takes in what was inserted in a line between.
  const span = (was: TextSpan): TextSpan => (was.length === 0 ? new TextSpan(move(was.start), 0) : TextSpan.fromBounds(move(was.start), moveEnd(was.end)))
  const warned = new Set<string>()
  const warnings: string[] = []
  const diagnostics = old.diagnostics.map((d) => {
    const line = moveLine(d.line)
    if (d.severity === 'warning' && !warned.has(d.message)) {
      warned.add(d.message)
      warnings.push(atLine(d.message, line))
    }
    return new TjaDiagnostic(d.kind, d.message, d.args, line, span(d.span))
  })
  return new TjaAnalysis({
    file: document.file,
    course: old.course,
    side: old.side,
    version: document.version,
    chart: old.chart && { ...old.chart, warnings },
    diagnostics,
    measures: old.measures.map((m) => ({ ...m, span: span(m.span) })),
    sourceMap: old.sourceMap.moved(span),
    startSpan: span(old.startSpan),
    endSpan: span(old.endSpan),
    readLines,
    startLineIndex,
  })
}
