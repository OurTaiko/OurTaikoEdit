// The importer against the old app's (C#, compiled from its checkout by reference/chart-image) on
// the same pictures. Needs the .NET SDK and that checkout:
//   OLD_APP=/path/to/OurTaikoEdit npx vitest run tests/importers-reference.test.ts

import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { expect, test } from 'vitest'
import { decodeChartImage, type DecodedChart } from '@/importers/chart-image'
import { DecodeError } from '@/importers/errors'
import { readPng } from '@/importers/png'
import { drawChart, pictureToPng, randomChart } from './chart-image-picture'

const oldApp = process.env.OLD_APP
type Reference = { file: string; error?: string } & Partial<Omit<DecodedChart, 'measures'>> & { measures?: (DecodedChart['measures'][number] & { unread: string | null })[] }

test.skipIf(!oldApp)(
  'pictures are read as the old app reads them',
  async () => {
    const folder = 'reference/out/generated'
    mkdirSync(folder, { recursive: true })
    const files = Array.from({ length: 200 }, (_, seed) => {
      const { chart, lanes } = randomChart(seed)
      // The old app puts a go-go time that starts on a measure line two pixels late (it shows only
      // from past the line); here it starts with the measure. Those are left out.
      const measures = chart.measures.map((measure) => ({ ...measure, commands: measure.commands.filter((each) => each.noteIndex > 0 || each.text !== '#GOGOSTART') }))
      const file = join(folder, `${String(seed).padStart(3, '0')}.png`)
      writeFileSync(file, pictureToPng(drawChart({ ...chart, measures }, lanes)))
      return file
    })
    const fixtures = join(oldApp ?? '', 'tests/OurTaikoEdit.Tests/Fixtures')
    files.push(join(fixtures, 'wrapped_drumrolls.png'), join(fixtures, 'covered_drumroll_starts.png'))
    const said = execFileSync('dotnet', ['run', '--project', 'reference/chart-image', '-c', 'Release', `-p:OldApp=${oldApp}/`, '--', ...files], { encoding: 'utf8', maxBuffer: 1 << 28 })
    const references = said
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as Reference)
    expect(references).toHaveLength(files.length)
    let read = 0
    for (const [i, reference] of references.entries()) {
      expect(reference.file).toBe(basename(files[i]))
      let got: unknown
      try {
        const chart = decodeChartImage(await readPng(readFileSync(files[i])))
        read++
        got = { ...chart, measures: chart.measures.map((measure) => ({ ...measure, unread: measure.unread !== undefined })) }
      } catch (error) {
        if (!(error instanceof DecodeError)) throw error
        got = error.key
      }
      const { file, error, measures, ...rest } = reference
      const want = error?.replace(/\(.*/, '') ?? { ...rest, measures: measures?.map((measure) => ({ ...measure, unread: measure.unread !== null })) }
      expect(got, file).toEqual(want)
    }
    expect(read).toBeGreaterThan(150)
  },
  300_000,
)
