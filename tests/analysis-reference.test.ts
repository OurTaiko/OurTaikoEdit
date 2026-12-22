// src/tja/analysis against TJAParser's editor API in C#, which is the reference: every answer about
// charts whole and broken. A few small charts' answers are kept here (analysis-golden.jsonl); many
// more are written by OurTaikoEdit's reference/editor (`sh reference/editor/run.sh`
// there, where this repository is its submodule). Without them that comparison is skipped.

import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test } from 'vitest'
import { TjaDocument } from '@/tja/analysis'
import { SCHEMA, differences, schemaSnapshot, snapshot, type ReferenceChart } from './analysis-snapshot'

const here = dirname(fileURLToPath(import.meta.url))
const many = process.env.EDITOR_REFERENCE ?? resolve(here, '../reference/out/editor/library.jsonl')
const missing = !existsSync(many)

function read(file: string): ReferenceChart[] {
  return readFileSync(file, 'utf8')
    .split('\n')
    .filter((line) => line.length > 0)
    .map((line) => JSON.parse(line) as ReferenceChart)
}

function compare(charts: readonly ReferenceChart[]): string[] {
  return charts.flatMap(({ name, text, answers }) => {
    if (name === SCHEMA && answers) return differences(name, answers, schemaSnapshot())
    const document = new TjaDocument(text)
    // Where the C# library fails there is nothing to compare: reading the chart must not fail here.
    if (!answers) return document.diagnostics().length > 0 ? [] : [`${name}: no diagnostic for what the C# library cannot read`]
    const got = snapshot(document, (answers.places ?? []).map(Number))
    return differences(name, answers, got)
  })
}

test('answers as the C# library does (the charts kept here)', () => {
  expect(compare(read(join(here, 'analysis-golden.jsonl')))).toEqual([])
})

test.skipIf(missing)(
  missing ? `answers as the C# library does (skipped: no ${many}; run OurTaikoEdit's reference/editor/run.sh)` : 'answers as the C# library does',
  () => {
    const charts = read(many)
    expect(charts.length, 'the reference is too small').toBeGreaterThan(300)
    const wrong = compare(charts)
    console.log(`${charts.length} charts: ${wrong.length} answers differ`)
    expect(wrong.slice(0, 20), `${wrong.length} answers differ`).toEqual([])
  },
  300000,
)
