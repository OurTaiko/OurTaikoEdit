import { describe, expect, it } from 'vitest'
import { onlyChanges } from '@/code/edits'
import { Follow, pageTo } from '@/code/follow'
import { LineState, TokenTable } from '@/code/tokens'
import { applyEdits, mapPosition } from '@/model/text'
import type { HighlightToken } from '@/model/types'

/** Digits are notes; after a line with a `/`, everything is a comment. */
function colour(text: string): HighlightToken[] {
  let comment = false
  return text.split('\n').flatMap((line, i): HighlightToken[] => {
    if (line.includes('/')) comment = true
    if (comment) return line ? [{ line: i + 1, column: 1, length: line.length, kind: 'comment' }] : []
    return [...line].flatMap((c, k) => (/\d/.test(c) ? [{ line: i + 1, column: k + 1, length: 1, kind: c === '1' ? 'don' : 'ka' }] : []))
  })
}

/** Colours a text as Monaco does: line after line, stopping where a line ends in the state it ended in before. */
class FakeMonaco {
  text = ''
  version = 0
  visible: [number, number] | null = null
  readonly table = new TokenTable({
    version: () => this.version,
    tokens: () => colour(this.text),
    line: (n) => this.lines[n - 1] ?? null,
    visible: () => this.visible,
  })
  ends: (LineState | null)[] = []
  shown: string[] = []
  get lines(): string[] {
    return this.text.split('\n')
  }

  /** `removed` lines from `line` became `added`, at least one each (a line taken out takes the end of the one before). */
  edit(text: string, line: number, removed: number, added: number): number {
    this.text = text
    this.version++
    // The last line's state is kept, whatever line it was of.
    this.ends.splice(line - 1, removed - 1, ...Array<null>(added - 1).fill(null))
    const changed = line + added - 2
    this.shown.splice(line - 1, removed, ...Array<string>(added).fill('?'))
    let asked = 0
    let dirty = false
    for (let i = 0; i < this.lines.length; i++) {
      if (!dirty && this.ends[i] && i !== changed) continue
      const before = this.ends[i]
      const { tokens, endState } = (i === 0 ? LineState.first(this.table) : this.ends[i - 1]!).tokenize(this.lines[i])
      this.shown[i] = tokens.map((t) => `${t.startIndex}${t.scopes}`).join(' ')
      this.ends[i] = endState
      dirty = !before || !before.equals(endState)
      asked++
    }
    return asked
  }
}

const fresh = (text: string) => {
  const monaco = new FakeMonaco()
  monaco.edit(text, 1, 1, text.split('\n').length)
  return monaco
}

describe('colours line by line', () => {
  it('leaves the gaps plain', () => {
    expect(fresh('x1 2').shown).toEqual(['0 1don 2 3ka 4'])
    expect(fresh('').shown).toEqual(['0'])
  })

  it('asks for one line only when a change stays in it', () => {
    const monaco = fresh('1\n2\n1\n2')
    expect(monaco.edit('1\n21\n1\n2', 2, 1, 1)).toBe(1)
    expect(monaco.shown).toEqual(fresh(monaco.text).shown)
  })

  it('goes on to the lines a change above colours', () => {
    const monaco = fresh('1\n2\n1\n2')
    monaco.edit('1\n/\n1\n2', 2, 1, 1)
    expect(monaco.shown).toEqual(['0don 1', '0comment 1', '0comment 1', '0comment 1'])
    monaco.edit('1\n2\n1\n2', 2, 1, 1)
    expect(monaco.shown).toEqual(fresh(monaco.text).shown)
  })

  it('keeps its place when lines come and go', () => {
    const monaco = fresh('1\n2\n12\n21\n22')
    monaco.edit('1\n11\n\n2\n12\n21\n22', 1, 1, 3)
    monaco.edit('1\n11\n\n2\n12\n211\n22', 6, 1, 1)
    expect(monaco.shown).toEqual(fresh(monaco.text).shown)
    monaco.edit('1\n12\n211\n22', 1, 4, 1)
    monaco.edit('1\n12\n211\n2', 4, 1, 1)
    expect(monaco.shown).toEqual(fresh(monaco.text).shown)
  })

  it('finds the line on screen when Monaco guesses at the state', () => {
    const monaco = fresh('1\n2\n12\n21')
    monaco.visible = [3, 4]
    const guess = LineState.first(monaco.table).tokenize('21')
    expect(guess.tokens[0].scopes).toBe('ka')
    expect(guess.endState.line).toBe(5)
    expect(LineState.first(monaco.table).tokenize('9').tokens).toEqual([{ startIndex: 0, scopes: '' }])
  })
})

describe('following the playhead', () => {
  it('leaves the caret to the person until playing starts again or a seek', () => {
    const follow = new Follow()
    follow.touched()
    expect(follow.caret).toBe(true)
    follow.playing(true)
    follow.touched()
    follow.playing(true)
    expect(follow.caret).toBe(false)
    follow.release()
    expect(follow.caret).toBe(true)
    follow.touched()
    follow.playing(false)
    follow.playing(true)
    expect(follow.caret).toBe(true)
  })

  it('leaves the view where the wheel put it until the slot is in sight again', () => {
    const follow = new Follow()
    follow.playing(true)
    follow.wheeled(1000)
    expect(follow.scroll(true, 1100)).toBe(false)
    expect(follow.scroll(false, 9000)).toBe(false)
    expect(follow.scroll(true, 9000)).toBe(true)
    expect(follow.scroll(false, 9100)).toBe(true)
  })

  it('turns the page rather than scrolling along', () => {
    const view = { top: 1000, height: 400 }
    const at = (top: number) => pageTo({ top, height: 20 }, view)
    expect(at(1020)).toBeNull()
    expect(at(1320)).toBeNull()
    expect(at(1340)).toBe(1260)
    expect(at(900)).toBe(820)
    expect(pageTo({ top: 0, height: 20 }, { top: 0, height: 400 })).toBeNull()
    expect(pageTo({ top: 10, height: 20 }, { top: 500, height: 400 })).toBe(0)
  })
})

describe('a change as only what it changes', () => {
  const both = (text: string, next: string) => {
    const edits = onlyChanges(text, [{ line: 1, column: 1, length: text.length, newText: next }])
    expect(applyEdits(text, edits)).toBe(next)
    return edits
  }

  it('cuts off what stays, and the caret after it keeps its text', () => {
    const text = 'TITLE:??\n#START\n1000,\n'
    const edits = both(text, 'TITLE:太鼓の\n#START\n1000,\n')
    expect(edits).toEqual([{ line: 1, column: 7, length: 2, newText: '太鼓の' }])
    expect(mapPosition(text, edits, 3, 2)).toEqual({ line: 3, column: 2 })
    expect(both(text, text)).toEqual([])
  })

  it('does not cut a CRLF in two', () => {
    for (const [text, next] of [
      ['a\r\nb', 'a\r\n\r\nb'],
      ['a\r\n\r\nb', 'a\r\nb'],
      ['a\r\nb\r\n', 'a\r\nc\r\n'],
      ['\r\n', 'x\r\n'],
    ])
      for (const edit of both(text, next)) {
        const at = text.split('\r\n').slice(0, edit.line - 1).join('\r\n').length + (edit.line > 1 ? 2 : 0) + edit.column - 1
        expect(text[at - 1] === '\r' && text[at] === '\n').toBe(false)
        expect(text[at + edit.length - 1] === '\r' && text[at + edit.length] === '\n').toBe(false)
        expect(edit.newText).not.toMatch(/\r(?!\n)|(?<!\r)\n/)
      }
  })
})
