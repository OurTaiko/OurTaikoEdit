// The measure grid, the places in the text and what plays when (the old app's TimelineEditTests and
// PlaybackIndexTests).

import type { TaikoChart } from 'otview/chart'
import { expect, test } from 'vitest'
import { MeasureGrid, findCommand, gridAt, gridTime, placeOf, routeWrittenAt, timeAt, timeWrittenAt } from '@/model/grid'
import { RoutePlaybackIndex, playbackIndex } from '@/model/playback'
import type { BranchRoute, ChartAnalysis, MeasureView, SourceSpan } from '@/model/types'
import { createTja } from '@/tja'
import { chart } from './editing-chart'

const tja = createTja()
const read = (body: string) => tja.analyze(chart(body), 0)

test('beats count on across measures of any length', () => {
  const a = read('1000,\n#MEASURE 3/4\n100,\n1,')
  const grid = new MeasureGrid(a, 0, 16)
  expect(a.chart!.notes.map((note) => grid.beatOf(note))).toEqual([0, 4, 7])
  expect(grid.at(5.5)).toMatchObject({ measure: { index: 1 }, step: 6, steps: 12 })
  expect(grid.at(-1)).toBeNull()
  expect(grid.at(100)).toBeNull()
})

test('a time snaps to the grid lines, the last one being the next measure', () => {
  const [first] = read('1020,\n0000,').measures
  expect(gridAt(first, 0.27, 16, 0)).toMatchObject({ step: 2, steps: 16 })
  expect(gridTime(gridAt(first, 0.27, 16, 0))).toBeCloseTo(0.25)
  expect(timeAt(first, 0.5)).toBeCloseTo(1)
})

test('the slots of a measure with a tempo change in it are where they play', () => {
  const [measure] = read('1\n#BPMCHANGE 240\n00\n#DELAY 0.5\n1,').measures
  expect(measure.slots.map((slot) => Math.round(slot.time * 1000) / 1000)).toEqual([0, 0.5, 0.75, 1.5])
  expect(timeAt(measure, 0.25)).toBeCloseTo(0.5)
  expect(timeAt(measure, 0.75)).toBeCloseTo(1.5)
})

test('a note is found at its place, a long one at its end too', () => {
  const a = read('5008,\n0100,')
  const [roll, don] = a.chart!.notes
  expect(placeOf(a, roll)).toMatchObject({ measure: { index: 0 }, slot: 0 })
  expect(placeOf(a, roll, true)).toMatchObject({ measure: { index: 0 }, slot: 3, fraction: 0.75 })
  expect(placeOf(a, don)).toMatchObject({ measure: { index: 1 }, fraction: 0.25 })
  expect(placeOf(read('1,'), don)).toBeNull()
})

test('a line knows the route it is written in', () => {
  // The body starts on line 5.
  const a = read('10,\n#BRANCHSTART p,1,2\n#N\n1,\n#E\n#SCROLL 2\n\n2,\n// a comment\n2,\n#BRANCHEND\n#SCROLL 1\n1,')
  const common = { branchId: -1, route: 0 }
  const expert = { branchId: 0, route: 1 }
  const expected = new Map<number, unknown>([
    [5, common],
    // A branch's markers are between routes: no route of their own.
    [6, null],
    [7, null],
    [8, { branchId: 0, route: 0 }],
    [9, null],
    // A command, an empty line and a comment inside a route are that route's.
    [10, expert],
    [11, expert],
    [12, expert],
    [13, expert],
    [14, expert],
    [15, null],
    [16, common],
    [17, common],
    // Outside the chart.
    [2, null],
    [40, null],
  ])
  for (const [line, route] of expected) expect(routeWrittenAt(a, line), `line ${line}`).toEqual(route)
})

test('a measure with nothing written is a place at its comma', () => {
  const a = read('10,\n#BRANCHSTART p,1,2\n#N\n1,\n#E\n,\n#BRANCHEND\n1,')
  expect(timeWrittenAt(a, 4, 1)).toBeNull()
  expect(timeWrittenAt(a, 5, 2)).toBe(1)
  expect(timeWrittenAt(a, 8, 1)).toBe(2)
  // The expert route's measure is only its comma: its own start, not the note before it.
  expect(timeWrittenAt(a, 10, 1)).toBe(2)
  expect(timeWrittenAt(a, 12, 1)).toBe(4)
})

test('a command is found again in a later analysis of the same text', () => {
  const body = '1,\n#SCROLL 2\n1,\n#SCROLL 2\n1,'
  const found = findCommand(read(body), read(body).commands[1])
  expect(found?.source.line).toBe(8)
  expect(findCommand(read('1,'), read(body).commands[1])).toBeNull()
})

const span = (line: number, column: number): SourceSpan => ({ line, column, length: 1 })

test('what plays at a time follows measures in written order, and routes a branch does not have', () => {
  const common = { index: 0, playedIndex: 0, branchId: -1, route: 0, time: 0, endTime: 0, bpm: 120, length: 1, slots: [], comma: null } as const
  const measure = (at: Partial<MeasureView>): MeasureView => ({ ...common, ...at })
  const analysis = {
    // The master route plays the expert's notes here.
    chart: { branches: [{ routes: [0, 1, 1] }], notes: [] } as unknown as TaikoChart,
    measures: [
      measure({ time: -1, comma: span(4, 1) }),
      measure({
        branchId: 0,
        route: 1,
        slots: [
          { source: span(6, 1), token: '1', time: 0, note: null },
          { source: span(6, 2), token: '2', time: 0, note: null },
        ],
      }),
    ],
  } as unknown as ChartAnalysis
  const index = new RoutePlaybackIndex(analysis, 2)
  expect(index.sourceAt(1)).toEqual(span(6, 2))
  expect(index.sourceAt(0)).toEqual(span(6, 2))
  expect(index.sourceAt(-0.0000005)).toEqual(span(4, 1))
  expect(index.sourceAt(-1.0000005)).toBeNull()
  expect(new RoutePlaybackIndex(analysis, 0).sourceAt(1)).toEqual(span(4, 1))
})

test('notes passed are counted on the route shown, rolls not among them', () => {
  const a = read('1010,\n#BRANCHSTART p,1,2\n#N\n1000,\n#E\n1111,\n#M\n2222,\n#BRANCHEND\n5008,')
  const at = (route: BranchRoute, time: number) => playbackIndex(a, route).hitsAt(time)
  expect(at(0, 1.5)).toEqual({ passed: 2, total: 3 })
  expect(at(1, 100)).toEqual({ passed: 6, total: 6 })
  expect(at(1, -1)).toEqual({ passed: 0, total: 6 })
})
