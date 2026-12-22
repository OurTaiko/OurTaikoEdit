// A text with its lines read, where each stands and its line table: each made once, when first
// asked for, and shared by everything an editor asks of that text. (Analyses keep this rather
// than the document they came from, which would keep every version before it alive.)

import { read, type LineSource, type TjaLine } from 'otview/chart/lines'
import { TjaSourceText } from './textSpan'

export class ReadText {
  readonly text: string
  private read: { lines: readonly TjaLine[]; positions: readonly LineSource[] } | undefined
  private sourceText: TjaSourceText | undefined

  constructor(text: string) {
    this.text = text
  }

  private get made(): { lines: readonly TjaLine[]; positions: readonly LineSource[] } {
    if (this.read === undefined) {
      const positions: LineSource[] = []
      this.read = { lines: read(this.text, positions), positions }
    }
    return this.read
  }

  /** The meaningful lines (`lines.read`). */
  get lines(): readonly TjaLine[] {
    return this.made.lines
  }

  /** Where each of `lines` stands. */
  get positions(): readonly LineSource[] {
    return this.made.positions
  }

  /** Lines and columns of the text. */
  get table(): TjaSourceText {
    return (this.sourceText ??= new TjaSourceText(this.text))
  }
}
