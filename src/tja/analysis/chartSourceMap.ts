// TJAParser's `Runtime/ChartSourceMap.cs`: where the parts of an analysed chart come from in its
// text: a note its character (a balloon with its inline count), a roll's end the 8 (or whatever
// ended it), a bar line its measure (first note to comma), and an event its command line (tempo,
// gogo, section, judge move, lane alpha, branch). By the objects in the chart itself.

import type { ChartNote } from 'otview/chart/chart'
import type { TextSpan } from 'otview/chart/textSpan'

type Written = { readonly span: TextSpan; readonly note: ChartNote; readonly tail: boolean }

export class ChartSourceMap {
  private readonly spans = new Map<object, TextSpan>()
  private readonly tails = new Map<ChartNote, TextSpan>()
  /** Every note head and tail by where it is written, for `noteAt`. */
  private readonly written: Written[] = []
  private sorted = true

  add(item: object, span: TextSpan): void {
    this.spans.set(item, span)
  }

  addNote(note: ChartNote, span: TextSpan): void {
    this.spans.set(note, span)
    this.write({ span, note, tail: false })
  }

  /**
   * A roll's end. A roll shared by the routes is ended on each; its first end is kept as its tail
   * (as its `endTime` is), every one is found by `noteAt`.
   */
  addTail(note: ChartNote, span: TextSpan): void {
    if (!this.tails.has(note)) this.tails.set(note, span)
    this.write({ span, note, tail: true })
  }

  private write(entry: Written): void {
    const last = this.written.length - 1
    if (last >= 0 && this.written[last].span.start > entry.span.start) this.sorted = false
    this.written.push(entry)
  }

  /** Where a note, bar line or event is written (C# `TryGetSpan`). */
  spanOf(item: object): TextSpan | undefined {
    return this.spans.get(item)
  }

  /** Where a roll ends (C# `TryGetTailSpan`). */
  tailSpanOf(note: ChartNote): TextSpan | undefined {
    return this.tails.get(note)
  }

  /** The same map with every span moved (`TjaDocument`). */
  moved(move: (span: TextSpan) => TextSpan): ChartSourceMap {
    const moved = new ChartSourceMap()
    for (const [item, span] of this.spans) moved.spans.set(item, move(span))
    for (const [note, span] of this.tails) moved.tails.set(note, move(span))
    for (const entry of this.written) moved.written.push({ span: move(entry.span), note: entry.note, tail: entry.tail })
    moved.sorted = this.sorted
    return moved
  }

  /** Sorted for `noteAt` once the analysis is made: at one place the order written is kept. */
  seal(): void {
    if (this.sorted) return
    this.written.sort((a, b) => a.span.start - b.span.start)
    this.sorted = true
  }

  /**
   * The note written at an offset; `tail` says it is a roll's end there. Where a note ends a
   * roll, the note itself is given.
   */
  noteAt(offset: number): { note: ChartNote; tail: boolean } | undefined {
    const written = this.written
    let lo = 0
    let hi = written.length - 1
    let found = -1
    while (lo <= hi) {
      const mid = (lo + hi) >> 1
      if (written[mid].span.start <= offset) {
        found = mid
        lo = mid + 1
      } else {
        hi = mid - 1
      }
    }
    if (found < 0 || !written[found].span.contains(offset)) return undefined
    // Of the entries written at the same place (a note that ends a roll), the head.
    const start = written[found].span.start
    for (let k = found; k >= 0 && written[k].span.start === start; k--) {
      if (!written[k].tail) {
        found = k
        break
      }
    }
    return { note: written[found].note, tail: written[found].tail }
  }
}
