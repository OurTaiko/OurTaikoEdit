import { clockSeconds } from './info'

/** What ffmpeg said last, which is where it says what went wrong. */
export function lastLines(log: readonly string[]): string {
  const said = log.map((line) => line.trim()).filter((line) => line !== '' && line !== 'Aborted()')
  return said.length === 0 ? 'ffmpeg failed.' : said.slice(-3).join('\n')
}

/** How far a line of ffmpeg's log says it is, in seconds of output; null when it does not. */
export function progressOf(line: string): number | null {
  const time = /\btime=(\d+:\d+:[\d.]+)/.exec(line)
  return time ? clockSeconds(time[1]) : null
}
