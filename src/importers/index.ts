import type { ImportedBlock } from '@/model/types'

export type ImportedChart = { course: string; level: number; title: string | null; block: ImportedBlock }

/** The chart of a picture of a chart sheet (the old ChartImage mod). Rejects when it cannot be read. */
export async function importChartImage(_png: Uint8Array): Promise<ImportedChart> {
  throw new Error('not written yet')
}
