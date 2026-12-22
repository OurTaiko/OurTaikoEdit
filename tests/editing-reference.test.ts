// Timeline edits against the old app's C# (reference/editing), which made the charts, the edits
// and the texts or messages that came of them. A few hundred are kept in fixtures; a bigger set in
// reference/out/editing/*.jsonl, made with the same program, is read too when it is there.

import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { NoteKind } from 'otview/chart'
import { beforeAll, expect, test } from 'vitest'
import { MeasureGrid, isLongKind } from '@/model/grid'
import { applyEdits } from '@/model/text'
import type { BranchRoute, ChartAnalysis, ChartEventKind, EditResult, GridPosition, ImportedBlock, NewBlock, NotePlacement } from '@/model/types'
import { useSettings } from '@/store/settings'
import { createTja } from '@/tja'

type At = { measure: number; step: number; steps: number; route: BranchRoute }
type Op =
  | { name: 'edit'; remove: number[]; place: { at: At; kind: NoteKind; end?: At; partner: boolean }[] }
  | { name: 'move'; notes: number[]; division: number; steps: number; row: BranchRoute }
  | { name: 'insertEvent'; at: At; kind: ChartEventKind; value?: string }
  | { name: 'removeCommand'; command: number }
  | { name: 'changeCommand'; command: number; value: string }
  | { name: 'moveCommand'; command: number; to: At }
  | { name: 'insertBranch'; measure: number; condition: string }
  | { name: 'removeBranch'; branch: number; keep: BranchRoute }
  | { name: 'setAudio'; file: string }
  | { name: 'moveStart'; time: number }
  /** A count of -1 is one the imported chart did not know. */
  | { name: 'insertBlock'; block: Omit<NewBlock, 'imported'> & { imported?: Omit<ImportedBlock, 'balloonHits'> & { balloonHits: number[] } } }
/** Without a text: of the text the line before ended with. `after` is empty when nothing changed. */
type Line = { text?: string; block: number; op: Op; after?: string; error?: string }

const tja = createTja()
const { editing } = tja

/** Null when a moved note would leave the chart. */
function run(a: ChartAnalysis, op: Op): EditResult | null {
  const at = (p: At): GridPosition => ({ ...p, measure: a.measures[p.measure] })
  const notes = a.chart?.notes ?? []
  switch (op.name) {
    case 'edit':
      return editing.edit(
        a,
        op.remove.map((i) => notes[i]),
        op.place.map((p) => ({ ...p, at: at(p.at), end: p.end && at(p.end) })),
      )
    case 'move': {
      const places: NotePlacement[] = []
      for (const note of op.notes.map((i) => notes[i])) {
        const grid = new MeasureGrid(a, note.branchId >= 0 ? note.route : op.row, op.division)
        const moved = (tail: boolean) => {
          const beat = grid.beatOf(note, tail)
          return beat === null ? null : grid.at(beat + (op.steps * 4) / op.division)
        }
        const head = moved(false)
        const end = isLongKind(note.kind) ? moved(true) : null
        if (!head || (isLongKind(note.kind) && !end)) return null
        places.push({ at: head, kind: note.kind, end, partner: note.partner })
      }
      return editing.edit(
        a,
        op.notes.map((i) => notes[i]),
        places,
      )
    }
    case 'insertEvent':
      return editing.insertEvent(a, at(op.at), op.kind, op.value ?? null)
    case 'removeCommand':
      return editing.removeCommand(a, a.commands[op.command])
    case 'changeCommand':
      return editing.changeCommand(a, a.commands[op.command], op.value)
    case 'moveCommand':
      return editing.moveCommand(a, a.commands[op.command], at(op.to))
    case 'insertBranch':
      return editing.insertBranch(a, a.measures[op.measure], op.condition)
    case 'removeBranch':
      return editing.removeBranch(a, a.branches[op.branch], op.keep)
    case 'setAudio':
      return editing.setAudio(a, op.file)
    case 'moveStart':
      return editing.moveStart(a, op.time)
    case 'insertBlock': {
      const { imported } = op.block
      return editing.insertBlock(a, { ...op.block, imported: imported && { ...imported, balloonHits: imported.balloonHits.map((h) => (h < 0 ? null : h)) } })
    }
  }
}

beforeAll(() => useSettings.setState({ language: 'en' }))

const more = join(import.meta.dirname, '../reference/out/editing')
const others = existsSync(more) ? readdirSync(more).filter((name) => name.endsWith('.jsonl')) : []
const files = [join(import.meta.dirname, 'fixtures/editing.jsonl'), ...others.map((name) => join(more, name))]

test.each(files)('%s', { timeout: 600_000 }, (file) => {
  let last = ''
  const wrong: unknown[] = []
  const lines = readFileSync(file, 'utf8').trimEnd().split('\n')
  for (const [number, written] of lines.entries()) {
    const line = JSON.parse(written) as Line
    const text = line.text ?? last
    const result = run(tja.analyze(text, line.block), line.op)
    const got = result === null ? {} : result.ok ? { after: applyEdits(text, result.edits) } : { error: result.error }
    const after = line.after === '' ? text : line.after
    const expected = after !== undefined ? { after } : line.error !== undefined ? { error: line.error } : {}
    last = after ?? text
    if (JSON.stringify(got) !== JSON.stringify(expected)) wrong.push({ line: number + 1, op: line.op, block: line.block, text, got, expected })
  }
  expect(wrong.slice(0, 3), `${wrong.length} of ${lines.length} differ`).toEqual([])
})
