// What is under the pointer.

import { isLong } from 'otview/chart'
import type { ChartBranchMark, ChartCommand, ChartNote } from '@/model/types'
import type { PlacedLabel } from './commands'
import { firstFrom, notesBetween, type Content, type Row } from './content'
import { LANE, TICK, commandsTop, noteRadius, rowCenter, timeOf, xOf, type View } from './view'

/** The big ones are this much bigger. */
export const BIG = 1.3

/** The note drawn at an x of a row (a roll anywhere along its body); of two as near, the one on top. */
export function noteAt(view: View, row: Row, x: number): ChartNote | null {
  const reach = noteRadius(view) * BIG
  let best: ChartNote | null = null
  let nearest = Infinity
  for (const note of notesBetween(row, timeOf(view, x - reach), timeOf(view, x + reach))) {
    const head = xOf(view, note.time)
    const tail = isLong(note) ? xOf(view, note.endTime) : head
    const distance = x < head ? head - x : x > tail ? x - tail : 0
    if (distance <= reach && distance < nearest) {
      best = note
      nearest = distance
    }
  }
  return best
}

/** Whether a y is on the notes of a row rather than above or below them. */
export function onNotes(view: View, row: number, y: number): boolean {
  return Math.abs(y - rowCenter(view, row)) <= noteRadius(view) * BIG + 6
}

/** The roll whose end is within reach. */
export function tailAt(view: View, row: Row, x: number): ChartNote | null {
  let best: ChartNote | null = null
  let nearest = 7
  for (const note of notesBetween(row, timeOf(view, x - 8), timeOf(view, x + 8))) {
    if (!isLong(note)) continue
    const tail = xOf(view, note.endTime)
    const distance = Math.abs(tail - x)
    if (distance > nearest || tail - xOf(view, note.time) <= 10) continue
    best = note
    nearest = distance
  }
  return best
}

/** The notes whose heads are between two times, on the rows whose middle is between two ys. */
export function notesInBox(view: View, content: Content, box: { from: number; to: number; top: number; bottom: number }): ChartNote[] {
  const picked = new Set<ChartNote>()
  content.rows.forEach((row, i) => {
    const y = rowCenter(view, i)
    if (y < box.top || y > box.bottom) return
    for (let n = firstFrom(row.notes, box.from); n < row.notes.length && row.notes[n].time <= box.to; n++) picked.add(row.notes[n])
  })
  return [...picked]
}

/** The commands under the pointer: the one whose label it is on, else those of the nearest tick. */
export function commandsAt(view: View, content: Content, labels: readonly PlacedLabel[], x: number, y: number): ChartCommand[] {
  const lane = Math.floor((y - commandsTop(view) - TICK) / LANE)
  const label = labels.find((l) => l.command && l.lane === lane && x >= l.x - 3 && x <= l.x + l.width + 2)
  if (label?.command) return [label.command]
  const { commands } = content
  const from = timeOf(view, x - 8)
  const to = timeOf(view, x + 8)
  let nearest: ChartCommand | null = null
  let distance = Infinity
  for (let i = firstFrom(commands, from); i < commands.length && commands[i].time <= to; i++) {
    const d = Math.abs(xOf(view, commands[i].time) - x)
    if (d < distance) {
      nearest = commands[i]
      distance = d
    }
  }
  if (!nearest) return []
  const { time } = nearest
  return commands.filter((c) => Math.abs(c.time - time) < 1e-6)
}

/** A branch's flag as drawn: at its start, or where it is judged. */
export type Flag = { x: number; y: number; width: number; height: number; branch: ChartBranchMark; judged: boolean; text: string }

export function flagAt(flags: readonly Flag[], x: number, y: number): ChartBranchMark | null {
  return flags.find((f) => x >= f.x && x <= f.x + f.width && y >= f.y && y <= f.y + f.height)?.branch ?? null
}
