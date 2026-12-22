import { LineIndex, offsetEdits } from '@/model/text'
import type { TextEdit } from '@/model/types'

/**
 * The same change without what it leaves as it was: a whole text read again in another encoding
 * becomes the stretch that reads differently, and the caret outside it keeps its place.
 */
export function onlyChanges(text: string, edits: readonly TextEdit[]): TextEdit[] {
  const index = new LineIndex(text)
  return offsetEdits(text, edits, index).flatMap(({ start, length, newText }) => {
    const old = text.slice(start, start + length)
    const most = Math.min(old.length, newText.length)
    let head = 0
    while (head < most && old[head] === newText[head]) head++
    let tail = 0
    while (tail < most - head && old[old.length - 1 - tail] === newText[newText.length - 1 - tail]) tail++
    // A CRLF is not cut in two.
    if (head > 0 && old[head - 1] === '\r') head--
    if (tail > 0 && old[old.length - tail] === '\n' && (old[old.length - tail - 1] === '\r' || newText[newText.length - tail - 1] === '\r')) tail--
    if (head + tail === old.length && old.length === newText.length) return []
    return [{ ...index.position(start + head), length: old.length - head - tail, newText: newText.slice(head, newText.length - tail) }]
  })
}
