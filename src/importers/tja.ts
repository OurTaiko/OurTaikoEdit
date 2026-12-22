// A decoded chart image as TJA.

import { t } from '@/i18n'
import type { ChartAnalysis } from '@/model/types'
import { timeSignature, type DecodedChart } from './chart-image'
import { DecodeError } from './errors'

/** The lines between #START and #END. */
export function blockBody(chart: DecodedChart): string[] {
  const lines: string[] = []
  let signature = '4/4'
  for (const measure of chart.measures) {
    if (measure.unread !== undefined) lines.push(`// ${t('ChartImageBlankComment', measure.number, measure.unread)}`)
    const next = timeSignature(measure.beats)
    if (next !== signature) lines.push(`#MEASURE ${(signature = next)}`)
    // A command inside the measure splits its notes over lines, the command between them.
    let written = 0
    for (const command of [...measure.commands].sort((a, b) => a.noteIndex - b.noteIndex)) {
      if (command.noteIndex > written) {
        lines.push(measure.notes.slice(written, command.noteIndex))
        written = command.noteIndex
      }
      lines.push(command.text)
    }
    lines.push(`${measure.notes.slice(written)},`)
  }
  return lines
}

/** A whole chart of one block: `body` is what blockBody made. */
export function tjaOf(chart: Pick<DecodedChart, 'bpm' | 'balloonHits'>, title: string, audioFile: string | null, body: readonly string[]): string {
  return [
    `TITLE:${title}`,
    'SUBTITLE:--',
    `BPM:${chart.bpm}`,
    `WAVE:${audioFile ?? ''}`,
    'OFFSET:0',
    'DEMOSTART:0',
    '',
    'COURSE:Oni',
    'LEVEL:0',
    `BALLOON:${chart.balloonHits.map((hits) => hits ?? '').join(',')}`,
    '',
    '#START',
    ...body,
    '#END',
    '',
  ].join('\n')
}

/** No errors, and every measure the characters that were decoded. */
export function verifyRoundTrip(chart: DecodedChart, analysis: ChartAnalysis): void {
  const error = analysis.diagnostics.find((each) => each.severity === 'error')
  if (!analysis.chart || analysis.hasErrors || error) throw new DecodeError('ChartImageRoundTripErrors', error?.message ?? '—')
  if (analysis.measures.length !== chart.measures.length)
    throw new DecodeError('ChartImageRoundTrip', Math.min(analysis.measures.length, chart.measures.length) + 1)
  chart.measures.forEach((measure, i) => {
    const read = analysis.measures[i].slots.map((slot) => slot.token).join('')
    if (measure.unread === undefined && measure.notes !== read) throw new DecodeError('ChartImageRoundTrip', measure.number)
  })
}

/** What was left for the person to fill in: measures written empty, balloons without a count. */
export function problems(chart: DecodedChart): string | null {
  const parts: string[] = []
  const blank = chart.measures.flatMap((measure) => (measure.unread === undefined ? [] : [{ number: measure.number, why: measure.unread }]))
  if (blank.length > 0)
    parts.push([t('ChartImageBlankMeasures', blank.map((each) => each.number).join(', ')), ...blank.map((each) => t('ChartImageBlankComment', each.number, each.why))].join('\n'))
  const uncounted = chart.balloonHits.filter((hits) => hits === null).length
  if (uncounted > 0) parts.push(t('ChartImageBalloonCount', uncounted))
  return parts.length > 0 ? parts.join('\n\n') : null
}

/** What was read, the measures drawn too small to be sure of, and what an image does not say. */
export function countReport(chart: DecodedChart): string {
  const notes = chart.measures.map((measure) => measure.notes).join('')
  const tight = chart.measures.filter((measure) => (measure.beats * chart.pixelsPerBeat) / measure.notes.length < 4).map((measure) => measure.number)
  return [
    t('ChartImageReport', chart.measures.length, notes.match(/[1-4]/g)?.length ?? 0, notes.match(/[5-7]/g)?.length ?? 0),
    tight.length > 0 ? t('ChartImageTight', tight.join(', ')) : null,
    problems(chart),
    t('ChartImageMissing'),
  ]
    .filter((part) => part !== null)
    .join('\n\n')
}
