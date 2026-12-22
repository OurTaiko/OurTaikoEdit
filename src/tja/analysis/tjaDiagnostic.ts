// TJAParser's `Runtime/TjaDiagnostic.cs`: the parser's problems (otview/chart/problems.ts), the
// editor's own checks (TJA3xxx, `tjaLint.ts`), and one problem found where it is.

import { PROBLEMS, TjaDiagnosticKind as Kind, type ProblemArg, type TjaSeverity } from 'otview/chart/problems'
import type { TextSpan } from 'otview/chart/textSpan'
import { format } from './tjaMessages'

export type { ProblemArg, TjaSeverity } from 'otview/chart/problems'

export type TjaDiagnosticKind = Kind

export const TjaDiagnosticKind = {
  ...PROBLEMS,
  // What makes `songInfo.read` refuse the whole file.
  UnsupportedCourse: new Kind('TJA3001', 'error', "Unsupported COURSE '{0}': the whole file is refused."),
  BlockWrittenTwice: new Kind('TJA3002', 'error', '{0}/{1} is written twice: the whole file is refused.'),
  StartPlayer: new Kind('TJA3003', 'error', "#START takes P1 or P2, not '{0}': the whole file is refused."),
  LevelOutOfRange: new Kind('TJA3004', 'warning', 'LEVEL is {0}: not 1 to 10.'),
  SimilarCommand: new Kind('TJA3005', 'information', 'Did you mean {0}?'),
  UnusualSlots: new Kind('TJA3006', 'information', '{0} slots in a measure make notes of 1/{1}: not a division by 2s and 3s.'),
  RoutesEndApart: new Kind('TJA3007', 'warning', 'The routes of branch {0} end at different times ({1}).'),
} as const

/** Every kind, in the order of the codes (C# `TjaDiagnosticKind.All`). */
export const ALL_DIAGNOSTIC_KINDS: readonly Kind[] = Object.values(TjaDiagnosticKind)

/**
 * One problem found where it is. Every occurrence is one diagnostic (`TaikoChart.warnings` keeps
 * each text once). `line` counts from 1 (0: nowhere in particular, as a course not found); `span`
 * is in the text (zero length at a point, as where a missing #END would be).
 */
export class TjaDiagnostic {
  readonly kind: Kind
  readonly message: string
  readonly args: readonly ProblemArg[]
  readonly line: number
  readonly span: TextSpan

  constructor(kind: Kind, message: string, args: readonly ProblemArg[], line: number, span: TextSpan) {
    this.kind = kind
    this.message = message
    this.args = args
    this.line = line
    this.span = span
  }

  get code(): string {
    return this.kind.code
  }

  get severity(): TjaSeverity {
    return this.kind.severity
  }

  /** The message in a language (`zh…`, `ja…`, or English for any other). */
  messageIn(language?: string): string {
    return format(this.kind, language, this.args)
  }

  toString(): string {
    return `${this.code} line ${this.line} ${this.span}: ${this.message}`
  }
}
