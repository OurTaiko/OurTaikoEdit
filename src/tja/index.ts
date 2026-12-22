import type { ChartLanguage } from '@/model/types'
import { createEditing } from './editing'
import { TjaLanguage } from './language'

export { HIGHLIGHT_KINDS, TjaLanguage, type HighlightKind } from './language'

/** One per open chart: it keeps the last document it read. */
export function createTja(): ChartLanguage {
  return new TjaLanguage(createEditing())
}
