// Charts made by hand for the timeline's tests: each measure as its characters, all routes' slots
// at even times. Only what the timeline reads.

import { defaultChart, isLong, type ChartBranch } from 'tjaparser'
import type { BranchRoute, ChartAnalysis, ChartBranchMark, ChartCommand, ChartNote, ChartSlot, MeasureView, NoteKind, SourceSpan } from '@/model/types'

export type Written = {
  notes: string
  length?: number
  bpm?: number
  branch?: number
  route?: BranchRoute
  commands?: [slot: number, name: string, value: string][]
  at?: number
}

const kinds: Record<string, NoteKind> = { 1: 1, 2: 2, 3: 3, 4: 4, 5: 5, 6: 6, 7: 7, 9: 9, C: 12, F: 15, G: 16 }

export function makeAnalysis(written: readonly Written[]): ChartAnalysis {
  const chart = defaultChart()
  const measures: MeasureView[] = []
  const commands: ChartCommand[] = []
  const branches: ChartBranchMark[] = []
  const tails = new Map<ChartNote, SourceSpan>()
  const heads = new Map<ChartNote, SourceSpan>()
  let time = 0
  let played = 0
  let bpm = 120
  let open: ChartNote | null = null
  written.forEach((w, index) => {
    bpm = w.bpm ?? bpm
    const branchId = w.branch ?? -1
    const route = w.route ?? 0
    const previous = measures.at(-1)
    // The routes of a branch run side by side.
    if (w.at !== undefined) time = w.at
    else if (previous) time = previous.endTime
    const length = w.length ?? 1
    const seconds = (length * 240) / bpm
    const slots: ChartSlot[] = [...w.notes].map((token, i) => {
      const at = time + (seconds * i) / w.notes.length
      const source = { line: index + 1, column: i + 1, length: 1 }
      const kind = kinds[token]
      if (token === '8' && open) {
        open.endTime = at
        tails.set(open, source)
        open = null
      }
      if (kind === undefined) return { source, token, time: at, note: null }
      const note = { kind, time: at, endTime: at, bpm, branchId, route } as ChartNote
      heads.set(note, source)
      if (isLong(note)) open = note
      chart.notes.push(note)
      return { source, token, time: at, note }
    })
    for (const [slot, name, value] of w.commands ?? [])
      commands.push({
        name,
        value,
        source: { line: index + 1, column: slot + 1, length: 0 },
        time: time + (seconds * slot) / Math.max(1, w.notes.length),
        branchId,
        route,
      })
    if (branchId >= 0 && !chart.branches[branchId]) {
      const start: ChartCommand = { name: '#BRANCHSTART', value: 'p,50,80', source: { line: index + 1, column: 1, length: 1 }, time, branchId: -1, route: 0 }
      chart.branches[branchId] = { id: branchId, time, routes: [0, 1, 2] } as ChartBranch
      branches.push({ id: branchId, start, time, endTime: time + seconds, decisionTime: time - 1 })
    }
    if (w.at === undefined) played++
    measures.push({ index, playedIndex: played - 1, branchId, route, time, endTime: time + seconds, bpm, length, slots, comma: null })
    chart.duration = Math.max(chart.duration, time + seconds)
  })
  chart.notes.sort((a, b) => a.time - b.time)
  chart.tempos = commands
    .filter((c) => c.name === '#BPMCHANGE')
    .map((c) => ({ time: c.time, bpm: Number(c.value), beat: 0, resumeTime: c.time, branchId: c.branchId, route: c.route }))
  chart.gogos = commands
    .filter((c) => c.name.startsWith('#GOGO'))
    .map((c) => ({ time: c.time, on: c.name === '#GOGOSTART', branchId: c.branchId, route: c.route }))
  return {
    text: '',
    blocks: [],
    block: 0,
    chart,
    hasErrors: false,
    measures,
    diagnostics: [],
    title: '',
    audio: null,
    lyrics: [],
    movie: null,
    picture: null,
    scenePreset: null,
    sourceOf: (note) => heads.get(note) ?? null,
    tailOf: (note) => tails.get(note) ?? null,
    commands: commands.sort((a, b) => a.time - b.time),
    branches,
    startLine: 1,
    endLine: written.length,
  }
}
