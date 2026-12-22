import { t } from '@/i18n'
import type { ChartLanguage, ImportedBlock } from '@/model/types'
import { createTja } from '@/tja'
import { decodeChartImage } from './chart-image'
import { DecodeError } from './errors'
import { readPng } from './png'
import { blockBody, countReport, problems, tjaOf, verifyRoundTrip } from './tja'

export { DecodeError }

/** `block.report` is what was left to fill in by hand; `report` is that and what was read, for a new project. */
export type ImportedChart = { course: string; level: number; title: string | null; block: ImportedBlock; report: string }

/**
 * The chart of a picture of a chart sheet: the pixel-exact PNG that TJAAnalyzer draws. Rejects,
 * with the reason in the interface's language, when it cannot be read. An image has no title a
 * program can read, no course or level and no audio timing: those are the usual defaults.
 */
export async function importChartImage(png: Uint8Array, language?: ChartLanguage): Promise<ImportedChart> {
  try {
    const chart = decodeChartImage(await readPng(png))
    const body = blockBody(chart)
    // Read back before it is handed over: this catches a writer's mistake, such as a command
    // splitting a measure in the wrong place.
    verifyRoundTrip(chart, (language ?? createTja()).analyze(tjaOf(chart, '', null, body), 0))
    return {
      course: 'Oni',
      level: 0,
      title: null,
      block: { bpm: chart.bpm, balloonHits: chart.balloonHits, body, report: problems(chart) },
      report: countReport(chart),
    }
  } catch (error) {
    if (error instanceof DecodeError) throw new Error(`${t('ChartImageFailed', error.message)}\n${t('ChartImageHint')}`, { cause: error })
    throw error
  }
}
