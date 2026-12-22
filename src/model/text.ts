// Places in a text and changes to it (the old app's TextEdits.cs). Lines and columns count from 1;
// CRLF, a lone CR and LF all end a line, as TJAParser and Monaco count them.

import type { TextEdit } from './types'

export class LineIndex {
  readonly #starts: number[] = [0]
  readonly #length: number

  constructor(text: string) {
    this.#length = text.length
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i)
      if (c === 13 && text.charCodeAt(i + 1) === 10) i++
      if (c === 10 || c === 13) this.#starts.push(i + 1)
    }
  }

  get lineCount(): number {
    return this.#starts.length
  }

  /** A line or a column past the end is taken back to the text. */
  offset(line: number, column: number): number {
    const at = Math.min(Math.max(line, 1), this.#starts.length) - 1
    return Math.min(this.#starts[at] + Math.max(0, column - 1), this.#length)
  }

  position(offset: number): { line: number; column: number } {
    const at = Math.min(Math.max(offset, 0), this.#length)
    let lo = 0
    let hi = this.#starts.length - 1
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1
      if (this.#starts[mid] <= at) lo = mid
      else hi = mid - 1
    }
    return { line: lo + 1, column: at - this.#starts[lo] + 1 }
  }
}

/** The text's lines without their ends. */
export function linesOf(text: string): string[] {
  return text.split(/\r\n|\r|\n/)
}

/** What a line written into the text ends with. */
export function newlineOf(text: string): '\r\n' | '\n' {
  return text.includes('\r\n') ? '\r\n' : '\n'
}

/**
 * The text with one kind of line end, chosen as Monaco chooses it when it takes a text: Monaco
 * keeps only one, and the places of the analysis have to be the same in both.
 */
export function withOneNewline(text: string): string {
  const ends = text.match(/\r\n|\r|\n/g)
  if (!ends) return text
  const newline = ends.filter((end) => end !== '\n').length > ends.length / 2 ? '\r\n' : '\n'
  return ends.every((end) => end === newline) ? text : text.replace(/\r\n|\r|\n/g, newline)
}

/** `length` characters from `start` become `newText`. */
export type OffsetEdit = { start: number; length: number; newText: string }

/**
 * Edits that do not overlap as offsets, first to last. Those at one place become one, the later in
 * the list standing before the earlier (each is put in at the place itself).
 */
export function offsetEdits(text: string, edits: readonly TextEdit[], index = new LineIndex(text)): OffsetEdit[] {
  const out: OffsetEdit[] = []
  const sorted = edits.map((e) => ({ start: index.offset(e.line, e.column), length: e.length, newText: e.newText })).sort((a, b) => a.start - b.start)
  for (const edit of sorted) {
    const last = out.at(-1)
    if (last && last.start === edit.start) {
      last.length = Math.max(last.length, edit.length)
      last.newText = edit.newText + last.newText
    } else out.push(edit)
  }
  for (const edit of out) edit.length = Math.min(edit.length, text.length - edit.start)
  return out
}

/** The same edits, first to last and no two at one place, for whoever applies them another way (Monaco). */
export function orderedEdits(text: string, edits: readonly TextEdit[]): TextEdit[] {
  const index = new LineIndex(text)
  return offsetEdits(text, edits, index).map((e) => ({ ...index.position(e.start), length: e.length, newText: e.newText }))
}

export function applyEdits(text: string, edits: readonly TextEdit[]): string {
  let out = ''
  let at = 0
  for (const edit of offsetEdits(text, edits)) {
    out += text.slice(at, edit.start) + edit.newText
    at = Math.max(at, edit.start + edit.length)
  }
  return out + text.slice(at)
}

/**
 * Where a place of the text is once the edits are applied: after what is put in at it, and at the
 * end of what replaces it when it was inside a replaced stretch.
 */
export function mapPosition(text: string, edits: readonly TextEdit[], line: number, column: number): { line: number; column: number } {
  const index = new LineIndex(text)
  const offset = index.offset(line, column)
  let moved = offset
  for (const edit of offsetEdits(text, edits, index)) {
    if (edit.start > offset) break
    const end = edit.start + edit.length
    // At the start of a stretch that is only replaced, the place stays in front of it.
    if (edit.start === offset && edit.length > 0) break
    moved += edit.newText.length - (Math.min(end, offset) - edit.start)
  }
  return new LineIndex(applyEdits(text, edits)).position(moved)
}
