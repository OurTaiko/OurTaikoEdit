// What a command's value may be, so far as a dialog can tell before the chart is read again.

import type { ChartEventKind } from '@/model/types'

export const EVENT_COMMANDS: Record<ChartEventKind, string> = {
  tempo: '#BPMCHANGE',
  scroll: '#SCROLL',
  measure: '#MEASURE',
  gogoStart: '#GOGOSTART',
  gogoEnd: '#GOGOEND',
  barlineOff: '#BARLINEOFF',
  barlineOn: '#BARLINEON',
  delay: '#DELAY',
}

const number = String.raw`[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?`
const real = new RegExp(`^${number}$`)
const complex = new RegExp(`^(?:${number}|(?:${number}|[+-]?)i|${number}(?:[+-](?:\\d+\\.?\\d*|\\.\\d+)?)i)$`)
const fraction = new RegExp(`^(${number})\\s*/\\s*(${number})$`)

/** The key of what is wrong with it, or null. Commands not known here only need some value. */
export function valueProblem(command: string, value: string): string | null {
  const text = value.trim()
  if (text === '') return 'CommandNeedsValue'
  switch (command.toUpperCase()) {
    case '#BPMCHANGE':
      return real.test(text) && Number(text) > 0 ? null : 'NeedsTempo'
    case '#SCROLL':
      return complex.test(text.replace(/\s/g, '')) ? null : 'NeedsScroll'
    case '#MEASURE': {
      const parts = fraction.exec(text)
      return parts && Number(parts[1]) > 0 && Number(parts[2]) > 0 ? null : 'NeedsMeasure'
    }
    case '#DELAY':
      return real.test(text) ? null : 'NeedsSeconds'
    default:
      return null
  }
}

/** What to ask for, by the command. */
export const prompts: Record<string, string> = { '#BPMCHANGE': 'PromptTempo', '#SCROLL': 'PromptScroll', '#MEASURE': 'PromptMeasure', '#DELAY': 'PromptDelay' }
