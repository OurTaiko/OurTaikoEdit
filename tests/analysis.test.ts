// What a comparison with the C# library's answers (analysis-reference.test.ts) does not show: that
// a document's analyses carried over an edit are those of a fresh reading, and that the reading
// for an editor agrees with the one for play.

import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test } from 'vitest'
import { write } from 'tjaparser/canonical'
import { TjaError, parse } from 'tjaparser/parser'
import { TjaDiagnosticKind, TjaDocument, analyze, type TjaAnalysis } from '@/tja/analysis'
import type { ReferenceChart } from './analysis-snapshot'

const here = dirname(fileURLToPath(import.meta.url))
const golden = readFileSync(join(here, 'analysis-golden.jsonl'), 'utf8')
  .split('\n')
  .filter((line) => line.length > 0)
  .map((line) => (JSON.parse(line) as ReferenceChart).text)
  .filter((text) => text.length > 0)
const cases = readdirSync(join(here, '../external/TJAParser-TypeScript/tests/cases')).map((name) => readFileSync(join(here, '../external/TJAParser-TypeScript/tests/cases', name), 'utf8'))

/** A small seeded generator (mulberry32): the same edits every run. */
function random(seed: number): (below: number) => number {
  let state = seed
  return (below) => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * below)
  }
}

const COURSES = ['Easy', 'Normal', 'Hard', 'Oni', 'Edit']

/** Five difficulties of a few measures, with rolls, balloons, a branch and commands. */
function fiveCourses(seed: number): string {
  const r = random(seed)
  const body = (): string =>
    Array.from({ length: 8 }, (_, m) => {
      const notes = Array.from({ length: 16 }, () => '0001223'[r(7)]).join('')
      const extra = ['', '#SCROLL 1.5\n', '#BPMCHANGE 150\n', '#SCROLL x\n', '7008,\n', '500000,\n000008,\n'][r(6)]
      return m === 5 ? `#BRANCHSTART p,50,80\n#N\n${notes},\n#E\n1,\n#M\n70080000,\n#BRANCHEND\n` : `${extra}${notes},\n`
    }).join('')
  return `TITLE:Five\nBPM:120\nOFFSET:-1\n` + COURSES.map((course, i) => `COURSE:${course}\nLEVEL:${i + 3}\nBALLOON:5,6,7\n#START\n${body()}#END\n`).join('')
}

/** Everything an analysis says. */
function dump(a: TjaAnalysis): unknown {
  const c = a.chart
  const span = (item: object): string => String(a.sourceMap.spanOf(item))
  return {
    text: a.text,
    spans: [String(a.startSpan), String(a.endSpan)],
    diagnostics: a.diagnostics.map(String),
    chart: c && write(c),
    warnings: c?.warnings,
    measures: a.measures.map((m) => ({ ...m, span: String(m.span), bar: c?.bars.indexOf(m.bar) })),
    notes: c?.notes.map((n) => {
      const at = a.sourceMap.spanOf(n)
      return [String(at), String(a.sourceMap.tailSpanOf(n)), at && a.sourceMap.noteAt(at.start)?.note === n]
    }),
    items: c && [c.bars, c.tempos, c.gogos, c.sections, c.judgeMoves, c.laneAlphas, c.branches].map((items) => items.map(span)),
  }
}

const SNIPPETS = ['\n', '1,\n', '#SCROLL 2\n', '#END\n', 'COURSE:Oni\n', 'BALLOON:3\n', '/*', '*/', 'LEVEL:5\n', ' ', '#START\n', '7', '8', '\r', '//']

test('an edited document reads as a fresh one', () => {
  const r = random(5)
  let reused = 0
  for (const start of [...golden, ...cases, ...Array.from({ length: 12 }, (_, i) => fiveCourses(i))]) {
    let document = new TjaDocument(start)
    for (let version = 1; version <= 25; version++) {
      const text = document.text
      const at = r(text.length + 1)
      // Mostly a typed character, sometimes a line or a deletion.
      const typed = r(10)
      if (typed < 6) document = document.withChange(at, 0, '1208,'[r(5)])
      else if (typed < 8) document = document.withChange(at, 0, SNIPPETS[r(SNIPPETS.length)])
      else document = document.withChange(at, Math.min(text.length - at, 1 + r(5)), '')
      for (const { course, side } of [...document.distinctBlocks, { course: 'Oni', side: 'single' }]) {
        // Only some blocks are asked for: the others' analyses wait for a later version.
        if (r(3) === 0) continue
        expect(dump(document.analyze(course, side))).toEqual(dump(analyze(document.text, course, side)))
      }
      reused += document.reused
    }
  }
  expect(reused).toBeGreaterThan(300)
}, 60000)

test('typing in a block reads that block again and moves the others', () => {
  const r = random(1)
  let document = new TjaDocument(fiveCourses(99))
  document.diagnostics()
  for (let i = 0; i < 20; i++) {
    const measures = document.analyze(COURSES[r(5)]).measures
    document = document.withChange(measures[r(measures.length)].span.start, 0, '1')
    const found = document.diagnostics()
    expect([document.reused, document.fresh]).toEqual([4, 1])
    expect(found.map(String)).toEqual(new TjaDocument(document.text).diagnostics().map(String))
  }
})

test('a header before the blocks, or a comment opened, has them all read again', () => {
  const document = new TjaDocument(fiveCourses(3))
  document.diagnostics()
  for (const text of ['OFFSET:1\n', '/*']) {
    const next = document.withChange(0, 0, text)
    for (const course of COURSES) next.analyze(course)
    expect(next.reused).toBe(0)
  }
})

test('reads what play reads, or says what play fails on', () => {
  const r = random(8)
  const texts = [...golden, ...cases, ...Array.from({ length: 6 }, (_, i) => fiveCourses(40 + i))]
  let failed = 0
  for (const start of texts) {
    for (let edit = 0; edit < 12; edit++) {
      const at = r(start.length + 1)
      const text = edit === 0 ? start : start.slice(0, at) + SNIPPETS[r(SNIPPETS.length)] + start.slice(at + r(4))
      for (const { course, side } of new TjaDocument(text).distinctBlocks) {
        const analysis = analyze(text, course, side)
        const errors = analysis.diagnostics.filter((d) => d.severity === 'error').map((d) => d.message)
        try {
          const chart = parse(text, course, side)
          expect(errors).toEqual([])
          expect(analysis.chart && write(analysis.chart)).toBe(write(chart))
          expect(analysis.chart?.warnings).toEqual(chart.warnings)
        } catch (error) {
          if (!(error instanceof TjaError)) throw error
          failed++
          expect(errors).toContain(error.message)
        }
      }
    }
  }
  expect(failed).toBeGreaterThan(10)
})

test('says in Chinese that LEVEL is missing', () => {
  const missing = new TjaDocument('BPM:120\nCOURSE:Oni\n#START\n1,\n#END\n').diagnostics().find((d) => d.kind === TjaDiagnosticKind.LevelOutOfRange)
  expect(missing?.messageIn('zh-tw')).toBe('缺少 LEVEL。')
})
