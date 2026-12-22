import { expect, test } from 'vitest'
import { LineIndex, applyEdits, mapPosition, newlineOf, orderedEdits, withOneNewline } from '@/model/text'

test('places are lines and columns whatever ends a line', () => {
  const text = 'ab\r\nc\n\nd'
  const lines = new LineIndex(text)
  expect(lines.lineCount).toBe(4)
  for (const [offset, line, column] of [
    [0, 1, 1],
    [2, 1, 3],
    [4, 2, 1],
    [6, 3, 1],
    [7, 4, 1],
    [8, 4, 2],
  ]) {
    expect(lines.position(offset)).toEqual({ line, column })
    expect(lines.offset(line, column)).toBe(offset)
  }
})

test('a text has one kind of line end, the one it mostly has', () => {
  expect(withOneNewline('a\r\nb\r\nc\nd')).toBe('a\r\nb\r\nc\r\nd')
  expect(withOneNewline('a\nb\nc\r\nd')).toBe('a\nb\nc\nd')
  expect(newlineOf('a\r\nb')).toBe('\r\n')
  expect(newlineOf('a')).toBe('\n')
})

test('edits all speak of the text before them, in any order', () => {
  const text = '1000,\n2000,\n'
  const edits = [
    { line: 2, column: 1, length: 1, newText: '0' },
    { line: 1, column: 5, length: 2, newText: ' ' },
    { line: 1, column: 2, length: 0, newText: 'xy' },
  ]
  expect(applyEdits(text, edits)).toBe('1xy000 0000,\n')
  expect(applyEdits(text, orderedEdits(text, edits))).toBe('1xy000 0000,\n')
})

test('edits at one place come out as the old app wrote them, and as one edit for the code editor', () => {
  const edits = ['a', 'b', 'c'].map((newText) => ({ line: 1, column: 2, length: 0, newText }))
  expect(applyEdits('12', edits)).toBe('1cba2')
  const ordered = orderedEdits('12', edits)
  expect(ordered).toHaveLength(1)
  expect(applyEdits('12', ordered)).toBe('1cba2')
})

test('a place stays with its text through a change', () => {
  const text = '1000,\n2000,\n'
  const edits = [{ line: 1, column: 1, length: 0, newText: '#SCROLL 2\n' }]
  expect(mapPosition(text, edits, 2, 3)).toEqual({ line: 3, column: 3 })
  expect(mapPosition(text, [{ line: 2, column: 1, length: 1, newText: '0' }], 1, 4)).toEqual({ line: 1, column: 4 })
})
