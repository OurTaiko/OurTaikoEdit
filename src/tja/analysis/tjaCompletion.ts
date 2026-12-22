// TJAParser's `Runtime/TjaCompletion.cs`: what can be written at a position: by what is written
// before it on its line, and whether it is in a block (and in a branch there). Nothing in a comment.

import { startsWithIgnoreAsciiCase, eqIgnoreAsciiCase, isWhiteSpace, trim } from 'otview/chart/text'
import { TextSpan } from 'otview/chart/textSpan'
import type { TjaDocument, TjaDocumentBlock } from './tjaDocument'
import { TJA_COMMANDS, TJA_HEADERS, TjaScope, findKeyword, summaryIn, type TjaParameter } from './tjaSchema'
import { TjaSyntaxKind, tokenIndexAt } from './tjaSyntax'
import { conditionName, noteCharacter, stars } from './tjaText'

/** `value`: a header's value or a command's argument (COURSE's Oni, #START's P1, #BRANCHSTART's p). */
export type TjaCompletionKind = 'header' | 'command' | 'value' | 'note'

/** A completion: `insert` replaces the text at `replace` (what has been typed of it). */
export type TjaCompletionItem = {
  readonly label: string
  readonly kind: TjaCompletionKind
  readonly detail: string
  readonly insert: string
  readonly replace: TextSpan
}

/** The note characters, in the order offered (`noteCharacter` says what they are). */
const NOTES = ['1', '2', '3', '4', '5', '6', '7', '9', '8', '0', 'A', 'B', 'G', 'C', 'F', ','] as const

/** Gathers the items of one call: what is typed on the line, where it starts, and the language. */
class Offers {
  readonly items: TjaCompletionItem[] = []
  /** What is written before the position on its line, from its first character, and where that is. */
  readonly before: string
  readonly first: number
  readonly offset: number
  readonly language: string | undefined

  constructor(before: string, first: number, offset: number, language: string | undefined) {
    this.before = before
    this.first = first
    this.offset = offset
    this.language = language
  }

  add(label: string, kind: TjaCompletionKind, detail: string, insert: string, from: number): void {
    this.items.push({ label, kind, detail, insert, replace: TextSpan.fromBounds(from, this.offset) })
  }

  /** A value, if it starts as what is typed from `at` characters into `before` (spaces first). */
  value(value: string, detail: string, at: number): void {
    let lead = at
    while (lead < this.before.length && isWhiteSpace(this.before.charCodeAt(lead))) lead++
    if (startsWithIgnoreAsciiCase(value, this.before.slice(lead))) this.add(value, 'value', detail, value, this.first + lead)
  }

  values(parameter: TjaParameter, at: number): void {
    for (const value of parameter.values) this.value(value, parameter.name, at)
  }

  /** The block's commands; the route markers and #BRANCHEND only in a branch. */
  commands(document: TjaDocument, block: TjaDocumentBlock, typed: string): void {
    const state = document.analyze(block.course, block.side).stateAt(this.offset)
    const inBranch = state !== undefined && state.branchId >= 0
    for (const k of TJA_COMMANDS) {
      if ((k.scope & TjaScope.Body) === 0 || !startsWithIgnoreAsciiCase(k.name, typed)) continue
      const branchOnly = k.name === '#N' || k.name === '#E' || k.name === '#M' || k.name === '#BRANCHEND'
      if (branchOnly && !inBranch) continue
      this.add(k.name, 'command', summaryIn(k, this.language), k.name, this.first)
    }
  }
}

/** Details in a language (`zh…`, `ja…`; anything else is English). */
export function at(document: TjaDocument, offset: number, language?: string): TjaCompletionItem[] {
  const text = document.text
  const place = Math.max(0, Math.min(offset, text.length))
  if (inComment(document, place)) return []
  const line = document.lines.line(place)
  let first = document.lines.lineStart(line)
  while (first < place && isWhiteSpace(text.charCodeAt(first))) first++
  const offers = new Offers(text.slice(first, place), first, place, language)
  const block = document.blockAt(place)
  // The #START line itself (its player) is written as outside the block.
  if (!block || line === block.line) outside(offers)
  else inside(document, block, offers)
  return offers.items
}

/** Whether the token the position is in or right after is a comment. */
function inComment(document: TjaDocument, offset: number): boolean {
  if (offset === 0) return false
  return document.syntax[tokenIndexAt(document.syntax, offset - 1)]?.kind === TjaSyntaxKind.Comment
}

function outside(offers: Offers): void {
  const { before, first, language } = offers
  if (before.startsWith('#')) {
    const space = before.search(/[ \t]/)
    if (space < 0) {
      for (const k of TJA_COMMANDS) {
        if ((k.scope & TjaScope.Outside) !== 0 && startsWithIgnoreAsciiCase(k.name, before))
          offers.add(k.name, 'command', summaryIn(k, language), k.name, first)
      }
    } else if (eqIgnoreAsciiCase(before.slice(0, space), '#START')) {
      const player = findKeyword('#START')?.parameters[0]
      if (player) offers.values(player, space)
    }
    return
  }
  const colon = before.indexOf(':')
  if (colon < 0) {
    for (const k of TJA_HEADERS) if (startsWithIgnoreAsciiCase(k.name, before)) offers.add(k.name, 'header', summaryIn(k, language), `${k.name}:`, first)
    return
  }
  const header = findKeyword(trim(before.slice(0, colon)))
  const parameter = header?.parameters[0]
  if (!header || !parameter) return
  if (header.name === 'LEVEL') for (let n = 1; n <= 10; n++) offers.value(String(n), stars(language), colon + 1)
  else offers.values(parameter, colon + 1)
}

function inside(document: TjaDocument, block: TjaDocumentBlock, offers: Offers): void {
  const { before, offset, language } = offers
  if (before.startsWith('#')) {
    const space = before.search(/[ \t]/)
    if (space < 0) {
      offers.commands(document, block, before)
    } else if (eqIgnoreAsciiCase(before.slice(0, space), '#BRANCHSTART') && !before.includes(',')) {
      // #BRANCHSTART's condition, before its first comma.
      for (const value of findKeyword('#BRANCHSTART')?.parameters[0].values ?? []) offers.value(value, conditionName(value, language), space)
    }
    return
  }
  // A note line (or a line not begun): the notes, and at its start the commands too.
  for (let i = 0; i < before.length; i++) if (!isWhiteSpace(before.charCodeAt(i)) && !/[,CFG[\]\p{Nd}]/u.test(before[i])) return
  for (const note of NOTES) offers.add(note, 'note', noteCharacter(note, language), note, offset)
  if (before.length === 0) offers.commands(document, block, '')
}
