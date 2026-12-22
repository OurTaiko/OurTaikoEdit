// TJAParser's `Runtime/TjaSyntax.cs`: the whole text as tokens for an editor (colouring, folding,
// formatting). Every character is in one token, so the tokens put together are the text. Lines,
// comments and blocks are read by the rules the line reader reads them by, and each line's
// tokens follow its kind there.

import { noteKindFromValue, type NoteKind } from 'otview/chart/chart'
import { LineKind, type TjaLine } from 'otview/chart/lines'
import { noteValue } from 'otview/chart/parser'
import { isWhiteSpace } from 'otview/chart/text'
import { TextSpan } from 'otview/chart/textSpan'
import { ReadText } from './readText'

export const TjaSyntaxKind = {
  Whitespace: 0,
  /** \r\n, \r or \n. */
  NewLine: 1,
  /** A byte order mark at the start. */
  Bom: 2,
  /** `//` to the end of the line, or `/* … *\/` (one token per line it spans). */
  Comment: 3,
  /** A header's KEY, its colon and its value (KEY:VALUE outside a block). */
  HeaderKey: 4,
  Colon: 5,
  HeaderValue: 6,
  /** A command's #NAME (also #START and #END), and what follows it. */
  Command: 7,
  Argument: 8,
  /** In a note line: a note (`note` says which), 0, 8, an inline balloon count [n], a comma. */
  Note: 9,
  Blank: 10,
  RollEnd: 11,
  InlineCount: 12,
  Comma: 13,
  /** A character of a note line that is no note (E, lower case, other symbols). */
  Unknown: 14,
  /** Anything else outside a block (a line that is neither header nor command). */
  Text: 15,
} as const
export type TjaSyntaxKind = (typeof TjaSyntaxKind)[keyof typeof TjaSyntaxKind]

/** The names of the kinds, by number. */
export const TJA_SYNTAX_KIND_NAMES = Object.keys(TjaSyntaxKind) as readonly (keyof typeof TjaSyntaxKind)[]

export type TjaSyntaxToken = {
  readonly kind: TjaSyntaxKind
  readonly span: TextSpan
  /** For a `Note`, its kind. */
  readonly note: NoteKind | undefined
}

const CR = 0x0d
const LF = 0x0a

/** Of a text, or of one the caller has read. */
export function tokenize(source: string | ReadText): TjaSyntaxToken[] {
  const file = typeof source === 'string' ? new ReadText(source) : source
  const text = file.text
  const n = text.length
  const kinds = new Uint8Array(n)
  markLayout(text, kinds)

  // What each kept character of a line is, by the line's kind.
  for (let index = 0; index < file.lines.length; index++) {
    const line = file.lines[index]
    if (line.implicit) continue
    const source = file.positions[index]
    const roles = rolesOf(line)
    for (let i = 0; i < roles.length; i++) {
      const at = source.sourceOffset(i)
      // The space a /* */ leaves in a line stands for the comment, not for the text.
      if (at < n && kinds[at] === TjaSyntaxKind.Whitespace) kinds[at] = roles[i]
    }
  }

  const tokens: TjaSyntaxToken[] = []
  for (let start = 0; start < n;) {
    const kind = kinds[start] as TjaSyntaxKind
    let end = start + 1
    if (kind === TjaSyntaxKind.NewLine) {
      if (text.charCodeAt(start) === CR && text.charCodeAt(end) === LF) end++
    } else if (merges(kind)) {
      while (end < n && kinds[end] === kind) end++
    }
    const note = kind === TjaSyntaxKind.Note ? noteKindFromValue(noteValue(text[start])[0]) : undefined
    tokens.push({ kind, span: TextSpan.fromBounds(start, end), note })
    start = end
  }
  return tokens
}

/** Notes, blanks, roll ends and commas are a character each; the rest run on. */
function merges(kind: TjaSyntaxKind): boolean {
  switch (kind) {
    case TjaSyntaxKind.Note:
    case TjaSyntaxKind.Blank:
    case TjaSyntaxKind.RollEnd:
    case TjaSyntaxKind.Comma:
    case TjaSyntaxKind.Unknown:
      return false
    default:
      return true
  }
}

/**
 * Line breaks, the BOM and comments, as the line reader finds them; the rest is whitespace until
 * a line's kind says what it is.
 */
function markLayout(text: string, kinds: Uint8Array): void {
  const n = text.length
  let i = 0
  while (i < n && text.charCodeAt(i) === 0xfeff) kinds[i++] = TjaSyntaxKind.Bom
  let inComment = false
  while (i <= n) {
    let end = i
    let slash = false
    while (end < n) {
      const code = text.charCodeAt(end)
      if (code === CR || code === LF) break
      if (code === 0x2f) slash = true
      end++
    }
    // The line [i, end): comments in it (none begins or ends without a slash).
    if (inComment && !slash) kinds.fill(TjaSyntaxKind.Comment, i, end)
    for (let k = i; slash && k < end;) {
      if (inComment) {
        const close = indexIn(text, '*/', k, end)
        const stop = close < 0 ? end : close + 2
        kinds.fill(TjaSyntaxKind.Comment, k, stop)
        if (close < 0) break
        inComment = false
        k = stop
        continue
      }
      const lineComment = indexIn(text, '//', k, end)
      const block = indexIn(text, '/*', k, end)
      if (block < 0 || (lineComment >= 0 && lineComment < block)) {
        if (lineComment >= 0) kinds.fill(TjaSyntaxKind.Comment, lineComment, end)
        break
      }
      kinds.fill(TjaSyntaxKind.Comment, block, block + 2)
      inComment = true
      k = block + 2
    }
    if (end >= n) break
    kinds[end] = TjaSyntaxKind.NewLine
    if (text.charCodeAt(end) === CR && text.charCodeAt(end + 1) === LF) kinds[++end] = TjaSyntaxKind.NewLine
    i = end + 1
  }
}

/** Where `what` (two characters) stands whole in [from, to), or -1. */
function indexIn(text: string, what: string, from: number, to: number): number {
  for (let i = from; i + 1 < to; i++) if (text[i] === what[0] && text[i + 1] === what[1]) return i
  return -1
}

/** The kind of each character of a line's text (`TjaLine.text`, comments taken out). */
function rolesOf(line: TjaLine): Uint8Array {
  const text = line.text
  const roles = new Uint8Array(text.length)
  if (line.kind === LineKind.Header) {
    const colon = text.indexOf(':')
    fill(roles, text, 0, colon, TjaSyntaxKind.HeaderKey)
    roles[colon] = TjaSyntaxKind.Colon
    fill(roles, text, colon + 1, text.length, TjaSyntaxKind.HeaderValue)
  } else if (line.kind === LineKind.Start) {
    fill(roles, text, 0, 6, TjaSyntaxKind.Command)
    fill(roles, text, 6, text.length, TjaSyntaxKind.Argument)
  } else if (line.kind === LineKind.Body && text[0] !== '#') {
    notes(text, roles)
  } else if (line.kind === LineKind.Other && text[0] !== '#') {
    fill(roles, text, 0, text.length, TjaSyntaxKind.Text)
  } else {
    // A command: its name up to the first space or tab, then its argument.
    const found = text.search(/[ \t]/)
    const space = found < 0 ? text.length : found
    fill(roles, text, 0, space, TjaSyntaxKind.Command)
    fill(roles, text, space, text.length, TjaSyntaxKind.Argument)
  }
  return roles
}

/** [from, to) as `kind`, its leading and trailing whitespace as whitespace. */
function fill(roles: Uint8Array, text: string, from: number, to: number, kind: TjaSyntaxKind): void {
  let a = from
  let b = to
  while (a < b && isWhiteSpace(text.charCodeAt(a))) a++
  while (b > a && isWhiteSpace(text.charCodeAt(b - 1))) b--
  roles.fill(kind, a, b)
}

function notes(text: string, roles: Uint8Array): void {
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (isWhiteSpace(text.charCodeAt(i))) continue
    if (c === '[') {
      // To its ], or to the end of the line when there is none.
      const close = text.indexOf(']', i)
      const end = close < 0 ? text.length : close + 1
      roles.fill(TjaSyntaxKind.InlineCount, i, end)
      i = end - 1
      continue
    }
    const [value] = noteValue(c)
    roles[i] =
      c === ','
        ? TjaSyntaxKind.Comma
        : value === 0
          ? TjaSyntaxKind.Blank
          : value === 8
            ? TjaSyntaxKind.RollEnd
            : noteKindFromValue(value) !== undefined
              ? TjaSyntaxKind.Note
              : TjaSyntaxKind.Unknown
  }
}

/** The index of the first token that ends after an offset (the one the offset is in), or their count. */
export function tokenIndexAt(tokens: readonly TjaSyntaxToken[], offset: number): number {
  let lo = 0
  let hi = tokens.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (tokens[mid].span.end <= offset) lo = mid + 1
    else hi = mid
  }
  return lo
}
