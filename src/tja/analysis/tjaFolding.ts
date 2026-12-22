// TJAParser's `Runtime/TjaFolding.cs`: the stretches an editor may fold: blocks (#START to their
// end), branches (#BRANCHSTART to #BRANCHEND, or where the branch ends without it), routes (#N,
// #E, #M to before the next marker or the branch's end), and /* *\/ comments over several lines.

import { LineKind } from 'otview/chart/lines'
import { upperInvariant } from 'otview/chart/text'
import type { TjaDocument } from './tjaDocument'
import { TjaSyntaxKind } from './tjaSyntax'

export type TjaFoldingKind = 'Block' | 'Branch' | 'Route' | 'Comment'

/** From `startLine` to `endLine` (lines from 1, both shown when folded at the first). */
export type TjaFoldingRange = { readonly startLine: number; readonly endLine: number; readonly kind: TjaFoldingKind }

/** Only what spans two lines or more. */
export function ranges(document: TjaDocument): TjaFoldingRange[] {
  const found: TjaFoldingRange[] = []
  const add = (startLine: number, endLine: number, kind: TjaFoldingKind): void => {
    if (endLine > startLine) found.push({ startLine, endLine, kind })
  }
  // The lines of what is open; 0 when nothing is.
  let block = 0
  let branch = 0
  let route = 0
  for (const line of document.file.lines) {
    if (line.kind === LineKind.Start) {
      block = line.line
      continue
    }
    if (line.kind === LineKind.End) {
      // An implicit end is at the line that ended the block: the block is before it.
      const end = line.implicit ? Math.max(block, line.line - 1) : line.line
      const inner = line.implicit ? end : end - 1
      if (route > 0) add(route, inner, 'Route')
      if (branch > 0) add(branch, inner, 'Branch')
      add(block, end, 'Block')
      block = branch = route = 0
      continue
    }
    if (line.kind !== LineKind.Body || line.text[0] !== '#') continue
    switch (upperInvariant(line.text.split(/[ \t]/, 1)[0])) {
      case '#BRANCHSTART':
        if (route > 0) add(route, line.line - 1, 'Route')
        if (branch > 0) add(branch, line.line - 1, 'Branch')
        branch = line.line
        route = 0
        break
      case '#N':
      case '#E':
      case '#M':
        if (route > 0) add(route, line.line - 1, 'Route')
        if (branch > 0) route = line.line
        break
      case '#BRANCHEND':
        if (route > 0) add(route, line.line - 1, 'Route')
        if (branch > 0) add(branch, line.line, 'Branch')
        branch = route = 0
        break
    }
  }
  addComments(document, add)
  return found.sort((a, b) => a.startLine - b.startLine || b.endLine - a.endLine)
}

/** Comments: a /* not closed on its line, to the line where its *\/ is (or the last line). */
function addComments(document: TjaDocument, add: (startLine: number, endLine: number, kind: TjaFoldingKind) => void): void {
  const lines = document.lines
  let opened = 0
  for (const token of document.syntax) {
    if (token.kind !== TjaSyntaxKind.Comment) continue
    const body = document.text.slice(token.span.start, token.span.end)
    if (opened === 0) {
      const closedHere = body.length >= 4 && body.endsWith('*/')
      if (body.startsWith('/*') && !closedHere) opened = lines.line(token.span.start)
    } else if (body.includes('*/')) {
      add(opened, lines.line(token.span.start), 'Comment')
      opened = 0
    }
  }
  if (opened > 0) add(opened, lines.lineCount, 'Comment')
}
