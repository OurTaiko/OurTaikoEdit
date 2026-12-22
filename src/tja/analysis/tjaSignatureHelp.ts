// TJAParser's `Runtime/TjaSignatureHelp.cs`: a command's parameters while its arguments are
// written: the signature, where each parameter is in it, and the one the position is on.

import { isWhiteSpace } from 'otview/chart/text'
import type { TjaDocument } from './tjaDocument'
import { signature } from './tjaHover'
import { findKeyword, type TjaKeyword } from './tjaSchema'

export type TjaSignature = {
  readonly keyword: TjaKeyword
  /** As `tjaHover.signature` writes it. */
  readonly label: string
  /** Each parameter's stretch of `label` (start, length). */
  readonly parameters: readonly (readonly [start: number, length: number])[]
  readonly active: number
}

/**
 * Undefined where no command with parameters is being written: on a command line, after its name
 * and a space or tab, outside comments.
 */
export function at(document: TjaDocument, offset: number): TjaSignature | undefined {
  const text = document.text
  let first = document.lines.lineStart(document.lines.line(offset))
  while (first < offset && isWhiteSpace(text.charCodeAt(first))) first++
  const before = text.slice(first, offset)
  if (!before.startsWith('#') || before.includes('//') || before.includes('/*')) return undefined
  const space = before.search(/[ \t]/)
  if (space < 0) return undefined
  const keyword = findKeyword(before.slice(0, space))
  if (!keyword || keyword.parameters.length === 0) return undefined
  const args = before.slice(space + 1)
  const written = keyword.parameters.length === 1 ? 0 : keyword.name === '#BRANCHSTART' ? args.split(',').length - 1 : wordsWritten(args)
  const label = signature(keyword)
  return { keyword, label, parameters: stretches(label, keyword), active: Math.min(written, keyword.parameters.length - 1) }
}

/** The parameters already written: words followed by a space or tab. */
function wordsWritten(args: string): number {
  return args.match(/[^ \t]+[ \t]/g)?.length ?? 0
}

/** Each parameter is written as <name> or [name], in order. */
function stretches(label: string, keyword: TjaKeyword): [number, number][] {
  const found: [number, number][] = []
  const pattern = /[<[].*?[>\]]/g
  pattern.lastIndex = keyword.name.length
  for (let match = pattern.exec(label); match && found.length < keyword.parameters.length; match = pattern.exec(label))
    found.push([match.index, match[0].length])
  return found
}
