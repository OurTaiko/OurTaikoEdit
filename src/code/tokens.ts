// The language's colours as Monaco asks for them: line by line, each line with the state the one
// before it ended in. The language colours a whole text at once, so the state is the place in the
// text: which line comes next, and what is on it. Two states are equal when they mean the same
// line with the same colours; Monaco then leaves the lines after it as they are, and goes on when
// a change (a comment opened above, a line put in) reached them.
//
// This runs while Monaco draws the line that was typed in, so a typed character has its colour in
// the same frame.

import type { HighlightToken } from '@/model/types'

export type LineToken = { startIndex: number; scopes: string }

/** A text that can be coloured: the open model. `version` changes with the text. */
export type ColouredText = {
  version(): number
  /** The language's tokens of the whole text, in text order. */
  tokens(): readonly HighlightToken[]
  line(number: number): string | null
  /** The lines on screen, for a line Monaco asks for without knowing where it is. */
  visible(): readonly [number, number] | null
}

const PLAIN: readonly LineToken[] = [{ startIndex: 0, scopes: '' }]

export class TokenTable {
  readonly #text: ColouredText
  #version = -1
  #tokens: readonly HighlightToken[] = []
  /** The index of each line's first token; one more entry than there are lines with tokens. */
  #starts = new Map<number, number>()

  constructor(text: ColouredText) {
    this.#text = text
  }

  #read(): void {
    const version = this.#text.version()
    if (version === this.#version) return
    this.#version = version
    this.#tokens = this.#text.tokens()
    this.#starts = new Map()
    for (let i = 0; i < this.#tokens.length; i++) if (!this.#starts.has(this.#tokens[i].line)) this.#starts.set(this.#tokens[i].line, i)
  }

  /** What Monaco wants of a line: where each colour starts, the gaps between tokens plain. */
  at(line: number): readonly LineToken[] {
    this.#read()
    const first = this.#starts.get(line)
    if (first === undefined) return PLAIN
    const out: LineToken[] = []
    let end = 0
    for (let i = first; i < this.#tokens.length && this.#tokens[i].line === line; i++) {
      const token = this.#tokens[i]
      const start = token.column - 1
      if (start > end || (i === first && start > 0)) out.push({ startIndex: end, scopes: '' })
      out.push({ startIndex: start, scopes: token.kind })
      end = start + token.length
    }
    out.push({ startIndex: end, scopes: '' })
    return out
  }

  /**
   * Which line this really is. Monaco guesses at the lines of a place scrolled to before it has
   * read up to there, and hands over a state that is not theirs: then the line on screen that
   * reads the same is taken. Null when there is none.
   */
  find(line: number, content: string): number | null {
    if (this.#text.line(line) === content) return line
    const visible = this.#text.visible()
    if (visible) for (let at = visible[0]; at <= visible[1]; at++) if (this.#text.line(at) === content) return at
    return null
  }
}

export class LineState {
  readonly table: TokenTable
  readonly line: number
  /** Taken when the state is made: the table moves on with the text, this is how the line was. */
  readonly #look: string

  private constructor(table: TokenTable, line: number, look: string) {
    this.table = table
    this.line = line
    this.#look = look
  }

  /** Before the first line; asked for while the model is still being made, so the text is not read. */
  static first(table: TokenTable): LineState {
    return new LineState(table, 1, '')
  }

  clone(): LineState {
    return this
  }

  equals(other: unknown): boolean {
    return other instanceof LineState && other.table === this.table && other.line === this.line && other.#look === this.#look
  }

  tokenize(content: string): { tokens: LineToken[]; endState: LineState } {
    const line = this.table.find(this.line, content)
    const next = (line ?? this.line) + 1
    return { tokens: [...(line === null ? PLAIN : this.table.at(line))], endState: new LineState(this.table, next, signature(this.table.at(next))) }
  }
}

function signature(tokens: readonly LineToken[]): string {
  let out = ''
  for (const token of tokens) out += token.startIndex + token.scopes + ' '
  return out
}
