// What the tests of timeline edits share.

import { expect } from 'vitest'
import { applyEdits } from '@/model/text'
import type { ChartAnalysis, EditResult, GridPosition } from '@/model/types'

export const chart = (body: string, headers = '') => `BPM:120\n${headers}COURSE:Oni\nLEVEL:5\n#START\n${body}\n#END\n`

/** The text with an edit done to it; the edit must have been let through. */
export function done(text: string, result: EditResult): string {
  expect(result).toMatchObject({ ok: true })
  return result.ok ? applyEdits(text, result.edits) : text
}

export const place = (analysis: ChartAnalysis, measure: number, step: number, steps: number): GridPosition => ({
  measure: analysis.measures[measure],
  step,
  steps,
  route: 0,
})

export const crlf = (text: string) => text.replaceAll('\n', '\r\n')
