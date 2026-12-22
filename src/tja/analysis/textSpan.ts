// TJAParser's `Runtime/TextSpan.cs`: spans of a text (kept in otview/chart, where the line reader
// makes them) and the text's lines and columns.

export { TextSpan } from 'otview/chart/textSpan'

/**
 * Lines and columns of a TJA text, with the breaks the line reader reads (CRLF, a lone CR, LF).
 * Lines count from 1, as `TjaLine.line` and the warnings do; columns from 0 in UTF-16 units, as
 * LSP's `character` (a BOM at the start counts as one).
 */
export class TjaSourceText {
  private readonly starts: readonly number[]
  private readonly length: number

  constructor(text: string) {
    const starts = [0]
    for (let i = 0; i < text.length; i++) {
      const code = text.charCodeAt(i)
      if (code === 0x0a) starts.push(i + 1)
      else if (code === 0x0d) {
        if (text.charCodeAt(i + 1) === 0x0a) i++
        starts.push(i + 1)
      }
    }
    this.starts = starts
    this.length = text.length
  }

  get lineCount(): number {
    return this.starts.length
  }

  /** Where a line (from 1) starts. */
  lineStart(line: number): number {
    return this.starts[Math.max(1, Math.min(line, this.starts.length)) - 1]
  }

  /** The line (from 1) an offset is on; past the end, the last line. */
  line(offset: number): number {
    const at = Math.max(0, Math.min(offset, this.length))
    let lo = 0
    let hi = this.starts.length - 1
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1
      if (this.starts[mid] <= at) lo = mid
      else hi = mid - 1
    }
    return lo + 1
  }

  /** The line (from 1) and column (from 0) of an offset. */
  position(offset: number): { line: number; column: number } {
    const at = Math.max(0, Math.min(offset, this.length))
    const line = this.line(at)
    return { line, column: at - this.starts[line - 1] }
  }

  /** The offset of a line (from 1) and column (from 0). */
  offset(line: number, column: number): number {
    return Math.min(this.lineStart(line) + Math.max(0, column), this.length)
  }
}
