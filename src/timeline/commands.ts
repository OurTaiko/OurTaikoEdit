// The commands row: what each command is called there, and where the labels go so that none covers
// another.

import type { ChartCommand } from '@/model/types'

const LONGEST = 18
const cut = (text: string, length: number) => (text.length > length ? text.slice(0, length - 1) + '…' : text)

/** Values for tempo, speed, signature and delay; short marks for the rest. */
export function commandLabel(command: Pick<ChartCommand, 'name' | 'value'>): string {
  const { name, value } = command
  switch (name) {
    case '#BPMCHANGE':
    case '#MEASURE':
      return cut(value, LONGEST)
    case '#SCROLL':
      return cut('×' + value, LONGEST)
    case '#DELAY':
      return cut('+' + value + 's', LONGEST).replace('+-', '−')
    case '#GOGOSTART':
      return 'GO▸'
    case '#GOGOEND':
      return '◂GO'
    case '#BARLINEOFF':
      return '|off'
    case '#BARLINEON':
      return '|on'
    default:
      return cut((name.toLowerCase() + ' ' + value).trim(), LONGEST)
  }
}

/** A shorter label for where the whole one does not fit; the same when there is none. */
export function shortLabel(command: Pick<ChartCommand, 'name' | 'value'>): string {
  const { name, value } = command
  const number = Number(value)
  const short = value !== '' && Number.isFinite(number) ? String(Number(number.toPrecision(3))) : cut(value, 5)
  switch (name) {
    case '#BPMCHANGE':
    case '#SCROLL':
    case '#DELAY':
    case '#MEASURE':
      return commandLabel({ name, value: short })
    case '#GOGOSTART':
    case '#GOGOEND':
      return 'GO'
    case '#BARLINEOFF':
    case '#BARLINEON':
      return '|'
    default:
      return cut(name.toLowerCase(), 5)
  }
}

/** Each kind keeps to its own line where there are three: tempo and signature, speed, the rest. */
function preferred(name: string): number {
  return name === '#BPMCHANGE' || name === '#MEASURE' ? 0 : name === '#SCROLL' ? 1 : 2
}

/** `command` null is the chart's starting tempo. */
export type PlacedLabel = { command: ChartCommand | null; text: string; x: number; width: number; lane: number }

const GAP = 6

/**
 * Labels for commands given left to right. One goes on its kind's line, else on another that is
 * free, else shortened, else it is left out: its tick stays, and the pointer over it says all.
 */
export function layoutLabels(
  items: readonly { command: ChartCommand | null; text: string; short: string; x: number }[],
  lanes: number,
  widthOf: (text: string) => number,
): PlacedLabel[] {
  const right = Array.from({ length: lanes }, () => -Infinity)
  const out: PlacedLabel[] = []
  // A shortened label only where the next command would have covered the whole one.
  for (let i = 0; i < items.length; i++) {
    const { command, text, short, x } = items[i]
    const first = Math.min(preferred(command?.name ?? '#BPMCHANGE'), lanes - 1)
    const order = [first, ...Array.from({ length: lanes }, (_, lane) => lane).filter((lane) => lane !== first)]
    const lane = order.find((l) => x >= right[l] + GAP)
    if (lane === undefined) continue
    let label = text
    let width = widthOf(text)
    if (short !== text) {
      // The next one of the same line: when it would find no room behind this label.
      const next = items.slice(i + 1, i + 9).find((n) => n.x > x + 0.5 && Math.min(preferred(n.command?.name ?? ''), lanes - 1) === lane)
      if (next && next.x < x + width + GAP) {
        label = short
        width = widthOf(short)
      }
    }
    right[lane] = x + width
    out.push({ command, text: label, x, width, lane })
  }
  return out
}
