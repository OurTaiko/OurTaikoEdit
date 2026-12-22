// The rules of timeline edits (the old app's TimelineEditTests and NewBlockTests). That every edit
// writes just what the old app did is editing-reference.test.ts's.

import { NoteKind } from 'otview/chart'
import { beforeAll, describe, expect, test } from 'vitest'
import type { BranchRoute, ChartAnalysis, NewBlock } from '@/model/types'
import { useSettings } from '@/store/settings'
import { createTja } from '@/tja'
import { chart, crlf, done, place } from './editing-chart'

const tja = createTja()
const { editing } = tja
const read = (text: string, block = 0) => tja.analyze(text, block)
const ROUTES: readonly BranchRoute[] = [0, 1, 2]

beforeAll(() => useSettings.setState({ language: 'en' }))

describe('notes', () => {
  test('a note moved is removed and placed again', () => {
    const text = chart('1020,\n0000,')
    const a = read(text)
    expect(done(text, editing.edit(a, [a.chart!.notes[0]], [{ at: place(a, 1, 1, 4), kind: NoteKind.Don }]))).toBe(chart('0020,\n0100,'))
  })

  test('a note moved to the place of one that moves too wins it', () => {
    const text = chart('1200,')
    const a = read(text)
    const places = [
      { at: place(a, 0, 1, 4), kind: NoteKind.Don },
      { at: place(a, 0, 2, 4), kind: NoteKind.Ka },
    ]
    expect(done(text, editing.edit(a, a.chart!.notes, places))).toBe(chart('0120,'))
  })

  test('a roll moves with its end, across measures too', () => {
    const text = chart('0050,\n0800,\n0000,')
    const a = read(text)
    const later = { at: place(a, 1, 2, 4), end: place(a, 2, 1, 4), kind: NoteKind.Roll }
    expect(done(text, editing.edit(a, a.chart!.notes, [later]))).toBe(chart('0000,\n0050,\n0800,'))
  })

  test('hand-holding is written as A or B, and only for big notes', () => {
    const text = chart('0000,')
    const a = read(text)
    const placed = done(
      text,
      editing.edit(
        a,
        [],
        [
          { at: place(a, 0, 0, 4), kind: NoteKind.BigDon, partner: true },
          { at: place(a, 0, 1, 4), kind: NoteKind.BigKa, partner: true },
          { at: place(a, 0, 2, 4), kind: NoteKind.Don, partner: true },
          { at: place(a, 0, 3, 4), kind: NoteKind.BigKa },
        ],
      ),
    )
    expect(placed).toBe(chart('AB14,'))
    expect(read(placed).chart!.notes.map((note) => note.partner)).toEqual([true, true, false, false])
  })

  test('nothing lands inside a roll placed with it, past its measure, or on a grid too fine to write', () => {
    const a = read(chart('0000,'))
    const inside = [
      { at: place(a, 0, 0, 4), end: place(a, 0, 3, 4), kind: NoteKind.Roll },
      { at: place(a, 0, 1, 4), kind: NoteKind.Don },
    ]
    expect(editing.edit(a, [], inside).ok).toBe(false)
    expect(editing.edit(a, [], [{ at: place(a, 0, 4, 4), kind: NoteKind.Don }]).ok).toBe(false)
    expect(editing.edit(a, [], [{ at: place(a, 0, 1, 385), kind: NoteKind.Don }]).ok).toBe(false)
  })

  test('a balloon placed or removed keeps the counts of the others', () => {
    const text = 'BPM:120\nCOURSE:Oni\nBALLOON:10,12\n#START\n7008,\n0000,\n7008,\n#END\n'
    const a = read(text)
    const added = done(text, editing.edit(a, [], [{ at: place(a, 1, 0, 4), end: place(a, 1, 3, 4), kind: NoteKind.Balloon }]))
    const hits = read(added).chart!.notes.map((note) => note.balloonHits)
    expect([hits[0], hits[2]]).toEqual([10, 12])
    const b = read(added)
    expect(done(added, editing.edit(b, [b.chart!.notes[1]], []))).toBe(text)
  })
})

describe('commands', () => {
  test('one goes on its own line before the slot', () => {
    const text = chart('1000,\n2000,')
    expect(done(text, editing.insertEvent(read(text), place(read(text), 1, 0, 4), 'tempo', '180'))).toBe(chart('1000,\n#BPMCHANGE 180\n2000,'))
    const spaced = chart('10 20,')
    expect(done(spaced, editing.insertEvent(read(spaced), place(read(spaced), 0, 2, 4), 'gogoStart', null))).toBe(chart('10 \n#GOGOSTART\n20,'))
  })

  test('one between slots splits the measure, and the notes stay where they were', () => {
    const text = chart('1020,')
    const after = done(text, editing.insertEvent(read(text), place(read(text), 0, 1, 8), 'scroll', '2'))
    expect(after).toBe(chart('1\n#SCROLL 2\n0002000,'))
    expect(read(after).chart!.notes.map((note) => note.time)).toEqual(read(text).chart!.notes.map((note) => note.time))
  })

  test('#MEASURE only goes at a measure start, and nothing goes past a measure', () => {
    const text = chart('1000,')
    const a = read(text)
    expect(editing.insertEvent(a, place(a, 0, 1, 4), 'measure', '3/4').ok).toBe(false)
    expect(editing.insertEvent(a, place(a, 0, 4, 4), 'gogoStart', null).ok).toBe(false)
    expect(done(text, editing.insertEvent(a, place(a, 0, 0, 4), 'measure', '3/4'))).toBe(chart('#MEASURE 3/4\n1000,'))
  })

  test('one is changed, removed and moved', () => {
    const text = chart('1000,\n#SCROLL 2\n2000,\n3000,')
    const a = read(text)
    const [scroll] = a.commands
    expect(done(text, editing.changeCommand(a, scroll, '3'))).toBe(chart('1000,\n#SCROLL 3\n2000,\n3000,'))
    expect(done(text, editing.removeCommand(a, scroll))).toBe(chart('1000,\n2000,\n3000,'))
    expect(done(text, editing.moveCommand(a, scroll, place(a, 2, 2, 4)))).toBe(chart('1000,\n2000,\n30\n#SCROLL 2\n00,'))
    // To where it already is: nothing.
    expect(editing.moveCommand(a, scroll, place(a, 1, 0, 4))).toEqual({ ok: true, edits: [] })
  })
})

describe('branches', () => {
  test('a new one is one measure written for every route, and taken out again it is the chart it was', () => {
    const text = chart('1000,\n#SCROLL 2\n2000,\n3000,')
    const a = read(text)
    const branched = done(text, editing.insertBranch(a, a.measures[1], 'p,60,85'))
    // The command before the measure stays before the branch.
    expect(branched).toBe(chart('1000,\n#SCROLL 2\n#BRANCHSTART p,60,85\n#N\n2000,\n#E\n2000,\n#M\n2000,\n#BRANCHEND\n3000,'))
    const b = read(branched)
    expect(done(branched, editing.removeBranch(b, b.branches[0], 0))).toBe(text)
  })

  test('one is made of a measure that shares its line, or has a command in it', () => {
    const text = crlf(chart('1,2,3,\n10\n#GOGOSTART\n20, // loud\n4,'))
    const a = read(text)
    expect(done(text, editing.insertBranch(a, a.measures[1], 'r,1,2'))).toBe(
      crlf(chart('1,\n#BRANCHSTART r,1,2\n#N\n2,\n#E\n2,\n#M\n2,\n#BRANCHEND\n3,\n10\n#GOGOSTART\n20, // loud\n4,')),
    )
    expect(done(text, editing.insertBranch(a, a.measures[3], 'r,1,2'))).toBe(
      crlf(chart('1,2,3,\n#BRANCHSTART r,1,2\n#N\n10\n#GOGOSTART\n20,\n#E\n10\n#GOGOSTART\n20,\n#M\n10\n#GOGOSTART\n20,\n#BRANCHEND\n // loud\n4,')),
    )
  })

  test('none is made inside another, or of a measure that is not ended', () => {
    const a = read(chart('1,\n#BRANCHSTART p,1,2\n#N\n1,\n#E\n2,\n#BRANCHEND\n1,'))
    expect(editing.insertBranch(a, a.measures[1], 'p,1,2').ok).toBe(false)
    expect(editing.insertBranch(a, a.measures[0], 'p,1,2').ok).toBe(true)
    const open = read(chart('1,\n2'))
    expect(editing.insertBranch(open, open.measures.at(-1)!, 'p,1,2').ok).toBe(false)
  })

  test('removing one keeps a route, with its own commands, as the common part', () => {
    const text = chart('1,\n#BRANCHSTART p,60,85\n#N\n1000,\n2000,\n#E\n1010,\n#SCROLL 2\n2020,\n\n#M\n1111,\n2222,\n#BRANCHEND\n#SCROLL 1\n3,')
    const a = read(text)
    const kept = ['1000,\n2000,', '1010,\n#SCROLL 2\n2020,\n', '1111,\n2222,']
    for (const route of ROUTES) expect(done(text, editing.removeBranch(a, a.branches[0], route))).toBe(chart(`1,\n${kept[route]}\n#SCROLL 1\n3,`))
  })

  test('only the one asked for is removed, and only for a route that is written', () => {
    // The first has no #BRANCHEND (the next #BRANCHSTART ends it) and no master route; the
    // second is ended by #END.
    const text = crlf(chart('1,\n#BRANCHSTART p,1,2\n#E\n2,\n#N\n1,\n#BRANCHSTART r,1,2\n#N\n3,\n#M\n4,'))
    const a = read(text)
    expect(done(text, editing.removeBranch(a, a.branches[0], 0))).toBe(crlf(chart('1,\n1,\n#BRANCHSTART r,1,2\n#N\n3,\n#M\n4,')))
    expect(done(text, editing.removeBranch(a, a.branches[1], 0))).toBe(crlf(chart('1,\n#BRANCHSTART p,1,2\n#E\n2,\n#N\n1,\n3,')))
    expect(editing.removeBranch(a, a.branches[0], 2).ok).toBe(false)
  })

  test('the counts of balloons stay with them', () => {
    const lists = 'BALLOON:10,11,12\nBALLOONEXP:20,21\nBALLOONMAS:30,31,32\n'
    const branch = (expert: string) => `#BRANCHSTART p,1,2\n#N\n7008,\n#E\n${expert},\n#M\n7008,\n#BRANCHEND\n`
    const text = `BPM:120\nCOURSE:Oni\n${lists}#START\n7008,\n${branch('1')}1,\n${branch('7008')}#END\n`
    const a = read(text)
    // The normal route's balloon is every route's now: it takes a place in each list, where the
    // removed routes' balloons (none in expert, one in master) were.
    const kept = done(text, editing.removeBranch(a, a.branches[0], 0))
    expect(kept).toContain('BALLOON:10,11,12\nBALLOONEXP:20,11,21\nBALLOONMAS:30,11,32\n')

    // One list, which only the normal route reads: the copies get lists of their own.
    const single = chart('7008,\n7008,\n7008,', 'BALLOON:10,11,12\n')
    const b = read(single)
    const branched = read(done(single, editing.insertBranch(b, b.measures[1], 'p,60,85')))
    expect(branched.chart!.notes.map((note) => note.balloonHits)).toEqual([10, 11, 11, 11, 12])
  })
})

describe('OFFSET', () => {
  const start = (text: string, block = 0) => Math.min(...read(text, block).measures.map((m) => m.time))
  const move = (text: string, time: number, block = 0) => done(text, editing.moveStart(read(text, block), time))

  test('puts the first measure at a time of the song, to the millisecond', () => {
    const text = chart('1020,', 'OFFSET:-1 // was -1\n')
    expect(move(text, 2.5)).toBe(chart('1020,', 'OFFSET:-2.5 // was -1\n'))
    expect(start(move(text, 2.5))).toBeCloseTo(2.5)
    expect(move(text, -0.25)).toBe(chart('1020,', 'OFFSET:0.25 // was -1\n'))
    expect(move(text, 1.23456)).toBe(chart('1020,', 'OFFSET:-1.235 // was -1\n'))
    expect(move(text, 0)).toBe(chart('1020,', 'OFFSET:0 // was -1\n'))
    expect(editing.moveStart(read(text), 1)).toEqual({ ok: true, edits: [] })
  })

  test('is written after BPM, or first, when there is none', () => {
    expect(move(chart('1020,'), 3)).toBe('BPM:120\nOFFSET:-3\nCOURSE:Oni\nLEVEL:5\n#START\n1020,\n#END\n')
    const bare = 'COURSE:Oni\r\n#START\r\n1,\r\n#END\r\n'
    expect(move(bare, 3)).toBe(`OFFSET:-3\r\n${bare}`)
    expect(editing.moveStart(read('TITLE:x\n'), 3).ok).toBe(false)
  })

  test('counts a delay before the first measure, and moves every course', () => {
    expect(start(move(chart('#DELAY 0.5\n1020,', 'OFFSET:-1\n'), 4))).toBeCloseTo(4)
    const both = move('BPM:120\nOFFSET:-1\nCOURSE:Oni\n#START\n1,\n#END\nCOURSE:Hard\n#START\n2,\n#END\n', 2, 1)
    expect([start(both, 0), start(both, 1)]).toEqual([2, 2])
  })
})

describe('a new difficulty', () => {
  // A tempo change half-way through the second measure, go-go time over the third and fourth, a
  // 3/4 measure, a delay, a scroll change, and a branch whose routes differ.
  const oni = `TITLE:Song
BPM:120
OFFSET:-1
BALLOON:5

COURSE:Oni
LEVEL:8

#START
1010201010102010, // intro
10102010
#BPMCHANGE 180
#SCROLL 2
10102010,
#GOGOSTART
1111,
#MEASURE 3/4
700008,
#GOGOEND
#MEASURE 4/4
#DELAY 0.5
#BRANCHSTART p,60,85
#N
1000,
2000,
#E
1010,
#GOGOSTART
2020,
#M
1111,
2222,
#BRANCHEND
#GOGOEND
3,
#END
`
  const from = (block: Partial<NewBlock>): NewBlock => ({ course: 'Hard', level: 6, from: -1, tempo: false, branches: false, gogo: false, ...block })
  function added(text: string, block: Partial<NewBlock>): string {
    const after = done(text, editing.insertBlock(read(text), from(block)))
    expect(after.startsWith(text)).toBe(true)
    return after.slice(text.length)
  }
  const body = (text: string) => text.slice(text.indexOf('#START'))
  const round = (time: number) => Math.round(time * 10000) / 10000
  const measures = (a: ChartAnalysis) => a.measures.map((m) => [m.branchId, m.route, round(m.time), round(m.endTime), m.length])

  test('is one the chart has not', () => {
    expect(tja.newBlockCourses(read(oni)).map((course) => course.id)).toEqual(['Easy', 'Normal', 'Hard', 'Edit'])
    expect(tja.newBlockCourses(read('TITLE:x\nBPM:120\n'))).toHaveLength(5)
    expect(editing.insertBlock(read(oni), from({ course: 'Oni' })).ok).toBe(false)
  })

  test('is written after the last, with four empty measures', () => {
    expect(added(oni, {})).toBe('\nCOURSE:Hard\nLEVEL:6\nBALLOON:\n\n#START\n,\n,\n,\n,\n#END\n')
    // A file that does not end its last line, with the other line ending.
    expect(added(crlf('BPM:120\nCOURSE:Oni\n#START\n1,\n#END'), { course: 'Easy', level: 3 })).toBe(
      crlf('\n\nCOURSE:Easy\nLEVEL:3\nBALLOON:\n\n#START\n,\n,\n,\n,\n#END\n'),
    )
    // No block yet, and a level the game has not.
    expect(added('TITLE:x\nBPM:120\n', { course: 'Oni', level: 99 })).toBe('\nCOURSE:Oni\nLEVEL:10\nBALLOON:\n\n#START\n,\n,\n,\n,\n#END\n')
  })

  test('takes over the measures of another, with nothing to play', () => {
    const text = added(oni, { from: 0, tempo: true, branches: true, gogo: true })
    expect(body(text)).toBe(
      '#START\n,\n0\n#BPMCHANGE 180\n0,\n#GOGOSTART\n,\n#MEASURE 3/4\n,\n#GOGOEND\n#MEASURE 4/4\n#DELAY 0.5\n' +
        '#BRANCHSTART p,60,85\n#N\n,\n,\n#E\n,\n#GOGOSTART\n,\n#M\n,\n,\n#BRANCHEND\n#GOGOEND\n,\n#END\n',
    )
    const hard = read(oni + text, 1)
    expect(hard.hasErrors).toBe(false)
    expect(hard.chart!.notes).toEqual([])
    expect(measures(hard)).toEqual(measures(read(oni)))
  })

  test('takes each kind over on its own; without the branches it is the normal route', () => {
    const easy = (block: Partial<NewBlock>) => body(added(oni, { course: 'Easy', from: 0, ...block }))
    expect(easy({ gogo: true })).toBe('#START\n,\n,\n#GOGOSTART\n,\n,\n#GOGOEND\n,\n,\n#GOGOEND\n,\n#END\n')
    expect(easy({ branches: true })).toBe('#START\n,\n,\n,\n,\n#BRANCHSTART p,60,85\n#N\n,\n,\n#E\n,\n,\n#M\n,\n,\n#BRANCHEND\n,\n#END\n')
    expect(easy({})).toBe(`#START\n${',\n'.repeat(7)}#END\n`)
    expect(easy({ tempo: true })).toBe('#START\n,\n0\n#BPMCHANGE 180\n0,\n,\n#MEASURE 3/4\n,\n#MEASURE 4/4\n#DELAY 0.5\n,\n,\n,\n#END\n')
  })

  test('is not started from a block with an error in it', () => {
    const broken = read('BPM:120\nCOURSE:Oni\n#START\n#BPMCHANGE fast\n1,\n#END\n')
    expect(broken.hasErrors).toBe(true)
    expect(editing.insertBlock(broken, from({ from: 0, tempo: true })).ok).toBe(false)
  })

  test('takes an imported chart, with its counts and tempo', () => {
    const text = done(oni, editing.insertBlock(read(oni), from({ imported: { bpm: 150, balloonHits: [3], body: ['7008,', '1000,'] } })))
    const hard = read(text, 1)
    expect(hard.hasErrors).toBe(false)
    expect(hard.measures[0].bpm).toBe(150)
    expect(hard.chart!.notes[0].balloonHits).toBe(3)
  })
})
