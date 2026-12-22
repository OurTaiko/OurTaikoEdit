import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { drumKey, drumZone } from '@/play/drum'
import { readoutAt } from '@/lane/readout'
import { minutes, videoName } from '@/lane/video'
import { createTja } from '@/tja'
import type { ChartAnalysis } from '@/model/types'

const tja = createTja()
const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8')

describe('what is written beside the lane', () => {
  const changing = tja.analyze('BPM:120\nCOURSE:Oni\nLEVEL:1\n#START\n1010,\n#BPMCHANGE 240\n1111,\n0000,\n#END\n', 0)
  const noted = (chart: ChartAnalysis) => (time: number) => readoutAt(chart, 0, time)

  it('is of the measure under the playhead', () => {
    const at = noted(changing)
    expect(at(-1)).toEqual({ bpm: 120, measure: 1, passed: 0, total: 6 })
    expect(at(1.99)).toEqual({ bpm: 120, measure: 1, passed: 2, total: 6 })
    // On the bar line itself, its first note is passed.
    expect(at(2)).toEqual({ bpm: 240, measure: 2, passed: 3, total: 6 })
    expect(at(99)).toEqual({ bpm: 240, measure: 3, passed: 6, total: 6 })
  })

  it('counts the notes and the measures of the route only', () => {
    const branches = tja.analyze(fixture('BranchTraining.tja'), 0)
    const ends = ([0, 1, 2] as const).map((route) => readoutAt(branches, route, 1e4))
    expect(ends.map(({ total }) => total)).toEqual([7, 11, 19])
    expect(ends.every(({ passed, total }) => passed === total)).toBe(true)
    expect(new Set(ends.map(({ measure }) => measure)).size).toBe(1)
  })

  it('is nothing much without a chart', () => {
    expect(readoutAt(tja.analyze('TITLE:x\n', 0), 0, 3)).toEqual({ bpm: 0, measure: 1, passed: 0, total: 0 })
  })
})

describe('the drum', () => {
  it('is ka, don, don, ka from left to right, touched or typed', () => {
    const across = [0.1, 0.3, 0.6, 0.9].map((x) => drumZone(x).press)
    expect(across).toEqual(['KeyD', 'KeyF', 'KeyJ', 'KeyK'].map(drumKey))
    expect(across.map(({ ka }) => ka)).toEqual([true, false, false, true])
    expect(drumKey('KeyA')).toBeNull()
  })

  it('has no gap at the edges', () => {
    expect([-0.01, 0, 0.5, 1, 1.01].map((x) => drumZone(x).zone)).toEqual([0, 0, 2, 3, 3])
  })
})

describe('a video', () => {
  it('has a name any file system takes', () => {
    expect(videoName('What? A/B: "C"', 'Oni', '.mp4')).toBe('What A B C (Oni).mp4')
    expect(videoName('..hidden', 'Oni', '.mp4')).toBe('hidden (Oni).mp4')
    expect(videoName('夏祭り', 'Edit', '.webm')).toBe('夏祭り (Edit).webm')
  })

  it('has its length in minutes', () => {
    expect([0, 9.6, 59.7, 125].map(minutes)).toEqual(['0:00', '0:10', '1:00', '2:05'])
  })
})
