import { describe, expect, it } from 'vitest'
import { gridTime } from '@/model/grid'
import { commandLabel, layoutLabels, shortLabel } from '@/timeline/commands'
import { bpmAt, makeContent, notesBetween } from '@/timeline/content'
import { commandsAt, noteAt, notesInBox, tailAt } from '@/timeline/hit'
import { Peaks, type Samples } from '@/timeline/peaks'
import {
  HEADER,
  LANE,
  TICK,
  commandsTop,
  edgeSpeed,
  follow,
  nextStep,
  pan,
  rowCenter,
  snap,
  span,
  stepTime,
  timeOf,
  xOf,
  zoneAt,
  zoomAbout,
  type View,
} from '@/timeline/view'
import { makeAnalysis } from './timeline-chart'

const view: View = { start: 0, scale: 100, width: HEADER + 1000, height: 300, rows: 1 }
// At 120 BPM: 2 seconds a measure of 4/4.
const plain = makeAnalysis([{ notes: '1020' }, { notes: '5008', length: 0.75 }, { notes: '' }, { notes: '30000000' }])
const content = makeContent(plain, 16, 0)
const { grid } = content.shown

describe('the view', () => {
  it('zooms about the pointer', () => {
    const x = 500
    const zoomed = zoomAbout(view, x, 3)
    expect(timeOf(zoomed, x)).toBeCloseTo(timeOf(view, x), 9)
    expect(zoomAbout(view, x, 1e9).scale).toBe(2400)
  })
  it('follows by pages while playing and comes back when the playhead jumps', () => {
    expect(follow(view, 8, true)).toBe(view)
    expect(follow(view, 9, true).start).toBeCloseTo(8)
    expect(follow(view, 9, false)).toBe(view)
    expect(follow(view, -1, false).start).toBeCloseTo(-4)
  })
  it('does not scroll the chart out of sight, nor jump back when it is', () => {
    const far = pan(view, 1e6, 0, 20)
    expect(far.start).toBeCloseTo(20 - span(view) * 0.1)
    expect(pan({ ...view, start: 50 }, 100, 0, 20).start).toBe(50)
    expect(pan(view, -1e6, 0, 20).start).toBeCloseTo(-span(view) * 0.9)
  })
  it('knows its parts', () => {
    expect(zoneAt(view, 10, 100).kind).toBe('header')
    expect(zoneAt(view, 200, 5).kind).toBe('ruler')
    expect(zoneAt({ ...view, rows: 3 }, 200, rowCenter({ ...view, rows: 3 }, 2))).toEqual({ kind: 'row', row: 2 })
    expect(zoneAt(view, 200, 299).kind).toBe('commands')
  })
  it('scrolls at the edges only', () => {
    expect(edgeSpeed(view, 400)).toBe(0)
    expect(edgeSpeed(view, HEADER)).toBeLessThan(0)
    expect(edgeSpeed(view, view.width + 50)).toBeGreaterThan(edgeSpeed(view, view.width - 5))
  })
})

describe('the grid under the pointer', () => {
  it('goes to the next measure past the last step, and stays inside the chart', () => {
    expect(snap(grid, 0.13)).toMatchObject({ step: 1, steps: 16 })
    const next = snap(grid, 1.99)
    expect(next?.measure.index).toBe(1)
    expect(next).toMatchObject({ step: 0, steps: 12 })
    expect(snap(grid, -5)).toMatchObject({ step: 0 })
    expect(snap(grid, 99)).toMatchObject({ step: 15 })
  })
  it('does not cross what a branch leaves out of the route', () => {
    // Only the normal route is written in the branch: the others have nothing from 2 to 4 seconds.
    const gap = makeContent(makeAnalysis([{ notes: '1000' }, { notes: '1000', branch: 0, route: 0 }, { notes: '1000' }]), 4, 1)
    expect(snap(gap.shown.grid, 1.99)).toMatchObject({ measure: { index: 0 }, step: 3 })
    expect(snap(gap.rows[0].grid, 1.99)).toMatchObject({ measure: { index: 1 }, step: 0 })
  })
  it('gives a click the shortest roll', () => {
    const last = snap(grid, 1.875)!
    expect(gridTime(nextStep(grid, last)!)).toBeCloseTo(2)
    expect(nextStep(grid, snap(grid, 99)!)).toBeNull()
  })
  it('walks the grid lines across measures and off the chart', () => {
    expect(stepTime(grid, 0, 1, 120)).toBeCloseTo(0.125)
    expect(stepTime(grid, 0.13, 1, 120)).toBeCloseTo(0.25)
    expect(stepTime(grid, 0.13, -1, 120)).toBeCloseTo(0.125)
    expect(stepTime(grid, 1.875, 1, 120)).toBeCloseTo(2)
    expect(stepTime(grid, 2, -1, 120)).toBeCloseTo(1.875)
    expect(stepTime(grid, 0, -1, 120)).toBeCloseTo(-0.125)
    expect(stepTime(grid, -0.05, 1, 120)).toBeCloseTo(0)
    // There and back over the whole chart: every line once.
    let at = 0
    for (let i = 0; i < 60; i++) at = stepTime(grid, at, 1, 120)
    expect(at).toBeCloseTo(7.5)
    for (let i = 0; i < 60; i++) at = stepTime(grid, at, -1, 120)
    expect(at).toBeCloseTo(0)
  })
})

describe('what is under the pointer', () => {
  const row = content.shown
  it('is a note near its head, or a roll anywhere on it', () => {
    expect(noteAt(view, row, xOf(view, 0) + 6)?.kind).toBe(1)
    expect(noteAt(view, row, xOf(view, 0.5))).toBeNull()
    expect(noteAt(view, row, xOf(view, 2.6))?.kind).toBe(5)
    expect(tailAt(view, row, xOf(view, 3.125) + 5)?.kind).toBe(5)
    expect(tailAt(view, row, xOf(view, 2))).toBeNull()
  })
  it('finds a roll that began long before the view', () => {
    expect(notesBetween(row, 3, 3.1).map((n) => n.kind)).toEqual([5])
    expect(notesBetween(row, 3.2, 4)).toEqual([])
  })
  it('takes the notes of the rows whose middle a box crosses, once each', () => {
    const branched = makeContent(
      makeAnalysis([
        { notes: '1' },
        { notes: '11', branch: 0, route: 0 },
        { notes: '22', branch: 0, route: 1, at: 2 },
        { notes: '3333', branch: 0, route: 2, at: 2 },
      ]),
      16,
      0,
    )
    const three = { ...view, rows: 3 }
    const all = notesInBox(three, branched, { from: -1, to: 9, top: 0, bottom: 300 })
    expect(all).toHaveLength(9)
    const middle = rowCenter(three, 1)
    expect(notesInBox(three, branched, { from: 1, to: 9, top: middle - 2, bottom: middle + 2 }).map((n) => n.kind)).toEqual([2, 2])
  })
  it('is one command by its label, all of a moment by their tick', () => {
    const analysis = makeAnalysis([
      {
        notes: '1000',
        commands: [
          [0, '#SCROLL', '2'],
          [0, '#GOGOSTART', ''],
          [2, '#SCROLL', '1'],
        ],
      },
    ])
    const here = makeContent(analysis, 16, 0)
    const labels = [{ command: here.commands[1], text: 'GO▸', x: xOf(view, 0), width: 24, lane: 2 }]
    const top = commandsTop(view)
    expect(commandsAt(view, here, labels, xOf(view, 0) + 15, top + TICK + 2.5 * LANE)).toEqual([here.commands[1]])
    expect(commandsAt(view, here, labels, xOf(view, 0) + 3, top + 4)).toHaveLength(2)
    expect(commandsAt(view, here, labels, xOf(view, 0.5), top + 4)).toEqual([])
  })
})

describe('the commands row', () => {
  const widthOf = (text: string) => text.length * 6
  const item = (name: string, value: string, x: number) => ({
    command: { name, value } as never,
    text: commandLabel({ name, value }),
    short: shortLabel({ name, value }),
    x,
  })
  it('never lets one label cover another', () => {
    const items = Array.from({ length: 200 }, (_, i) => item(['#SCROLL', '#BPMCHANGE', '#GOGOSTART', '#LYRIC'][i % 4], '1.234567', i * 7))
    for (const lanes of [1, 2, 3]) {
      const placed = layoutLabels(items, lanes, widthOf)
      expect(placed.length).toBeGreaterThan(10)
      for (let lane = 0; lane < lanes; lane++) {
        const line = placed.filter((l) => l.lane === lane)
        for (let i = 1; i < line.length; i++) expect(line[i].x).toBeGreaterThan(line[i - 1].x + line[i - 1].width)
      }
    }
  })
  it('stacks what happens at one moment and shortens where it is dense', () => {
    const stacked = layoutLabels([item('#BPMCHANGE', '180', 0), item('#SCROLL', '2', 0), item('#GOGOSTART', '', 0)], 3, widthOf)
    expect(stacked.map((l) => l.lane)).toEqual([0, 1, 2])
    const dense = layoutLabels([item('#SCROLL', '1.234567', 0), item('#SCROLL', '1.3', 45)], 3, widthOf)
    expect(dense.map((l) => l.text)).toEqual(['×1.23', '×1.3'])
  })
})

it('reads the tempo of the shown route', () => {
  const analysis = makeAnalysis([{ notes: '1000', commands: [[2, '#BPMCHANGE', '180']] }])
  const here = makeContent(analysis, 16, 0)
  expect(bpmAt(here, 0.9)).toBe(120)
  expect(bpmAt(here, 1)).toBe(180)
})

describe('the waveform', () => {
  const rate = 48000
  const make = (data: Float32Array[]): Samples => ({
    length: data[0].length,
    sampleRate: rate,
    numberOfChannels: data.length,
    getChannelData: (c) => data[c] as Float32Array<ArrayBuffer>,
  })
  it('finds a peak of either sign and channel at every zoom, and nowhere else', () => {
    const left = new Float32Array(rate * 25)
    const right = new Float32Array(rate * 25)
    right[rate * 20] = -0.75
    left[left.length - 1] = 0.5
    const peaks = new Peaks(make([left, right]))
    let pieces = 0
    while (!peaks.ready) {
      peaks.step()
      pieces++
    }
    expect(pieces).toBe(3)
    for (const width of [0.0005, 0.01, 0.3, 5]) {
      expect(peaks.peak(20 - width / 2, 20 + width / 2)).toBe(0.75)
      expect(peaks.peak(10 - width / 2, 10 + width / 2)).toBe(0)
    }
    expect(peaks.peak(24.9, 40)).toBe(0.5)
    expect(peaks.peak(-3, -1)).toBe(0)
    expect(peaks.peak(30, 31)).toBe(0)
  })
})
