// The choices of a video of the play, and what is said of one.

export const SIZES = [
  { width: 3840, height: 2160, name: '4K' },
  { width: 2560, height: 1440, name: '1440p' },
  { width: 1920, height: 1080, name: '1080p' },
  { width: 1600, height: 900, name: '900p' },
  { width: 1280, height: 720, name: '720p' },
  { width: 854, height: 480, name: '480p' },
] as const
export const RATES = [24, 25, 30, 50, 60, 120] as const
export const SIDE = { min: 64, max: 7680 }
export const FPS = { min: 1, max: 240 }

/** A file's name of a chart's title and course: without what a file system refuses. */
export function videoName(title: string, course: string, extension: string): string {
  const name = `${title} (${course})`
    // eslint-disable-next-line no-control-regex
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
  return `${name}${extension}`
}

/** Seconds as minutes and seconds: 2:05. */
export function minutes(seconds: number): string {
  const whole = Math.max(0, Math.round(seconds))
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`
}
