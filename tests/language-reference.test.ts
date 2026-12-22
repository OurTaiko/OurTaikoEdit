// src/tja/language.ts against the old app's TjaLanguage in C#. A few small charts' answers are
// kept here (language-golden.jsonl); many more are written by reference/editor
// (`sh reference/editor/run.sh`). Without them that comparison is skipped.

import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test } from 'vitest'
import type { MessageLanguage } from '@/model/types'
import { createTja } from '@/tja'
import { differences, type ReferenceChart } from '../external/OTView/tests/editor-snapshot'
import { languageSnapshot } from './language-snapshot'

const here = dirname(fileURLToPath(import.meta.url))
const many = resolve(here, '../reference/out/editor/language.jsonl')
const missing = !existsSync(many)

function compare(file: string): { charts: number; wrong: string[] } {
  const lines = readFileSync(file, 'utf8')
    .split('\n')
    .filter((line) => line.length > 0)
  const wrong = lines.flatMap((line) => {
    const { name, text, answers } = JSON.parse(line) as ReferenceChart
    const tja = createTja()
    // Where the C# fails there is nothing to compare: `analyze` never throws here.
    if (!answers) return tja.analyze(text, 0).hasErrors ? [] : [`${name}: no error for what the C# library cannot read`]
    tja.messageLanguage = answers.language[0] as MessageLanguage
    const places = (answers.places ?? []).map((place) => place.split('\t').map(Number) as [number, number])
    return differences(name, answers, languageSnapshot(tja, text, places))
  })
  return { charts: lines.length, wrong }
}

test('answers as the old app does (the charts kept here)', () => {
  expect(compare(join(here, 'language-golden.jsonl')).wrong).toEqual([])
})

test.skipIf(missing)(
  missing ? `answers as the old app does (skipped: no ${many}; run reference/editor/run.sh)` : 'answers as the old app does',
  () => {
    const { charts, wrong } = compare(many)
    expect(charts, 'the reference is too small').toBeGreaterThan(300)
    expect(wrong.slice(0, 20), `${wrong.length} answers of ${charts} charts differ`).toEqual([])
  },
  300000,
)
