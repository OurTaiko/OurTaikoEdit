// What a file holds, read from what `ffmpeg -i <file>` says of it: ffmpeg.wasm has no ffprobe, and
// one way for both is enough.

export type AudioTrack = {
  codec: string
  /** This ffmpeg cannot decode it; `codec` is then its tag (apac). */
  unsupported: boolean
  /** Empty when it is not said. */
  language: string
  sampleRate: number | null
  /** 0 when it is not known. */
  channels: number
  layout: string
}
export type VideoTrack = { codec: string; width: number; height: number; fps: number | null }
/** `video` is the first picture track; cover art is not one. */
export type MediaInfo = { /** Seconds; null when it is not known. */ duration: number | null; audio: readonly AudioTrack[]; video: VideoTrack | null }

/** The first audio track this ffmpeg can decode; -1 when none can. */
export const firstUsableAudio = (info: MediaInfo): number => info.audio.findIndex((track) => !track.unsupported)

const LAYOUTS: Record<string, number> = {
  mono: 1,
  stereo: 2,
  '2.1': 3,
  '3.0': 3,
  quad: 4,
  '4.0': 4,
  '5.0': 5,
  '5.0(side)': 5,
  '5.1': 6,
  '5.1(side)': 6,
  '6.1': 7,
  '7.1': 8,
  '7.1(wide)': 8,
}
const channelsOf = (layout: string) => LAYOUTS[layout] ?? Number(/^(\d+) channels/.exec(layout)?.[1] ?? 0)

/** `hh:mm:ss.ff`, as ffmpeg writes a length or how far it is, in seconds. */
export function clockSeconds(text: string): number | null {
  const parts = /(\d+):(\d+):([\d.]+)/.exec(text)
  return parts ? Number(parts[1]) * 3600 + Number(parts[2]) * 60 + Number(parts[3]) : null
}

export function mediaInfo(log: string): MediaInfo {
  let duration: number | null = null
  const audio: AudioTrack[] = []
  let video: VideoTrack | null = null
  for (const line of log.split(/\r?\n/)) {
    // Only what is read: an output's streams come after this line.
    if (/^Output #0/.test(line)) break
    if (/^\s*Duration: \d/.test(line)) duration = clockSeconds(line)
    const stream = /^\s*Stream #0:\d+(?:\[[^\]]*\])?(?:\(([^)]*)\))?: (Video|Audio): (\w+)(.*)$/.exec(line)
    if (!stream) continue
    const [, language = '', type, codec, rest] = stream
    if (type === 'Audio') {
      const unsupported = codec === 'none'
      const rate = /(\d+) Hz/.exec(rest)
      const layout = /Hz, ([^,]+)/.exec(rest)?.[1].replace(/\s*\(default\).*$/, '').trim() ?? ''
      audio.push({
        codec: unsupported ? (/^\s*\((\w+) \//.exec(rest)?.[1].toLowerCase() ?? 'unknown') : codec,
        unsupported,
        language: language === 'und' ? '' : language,
        sampleRate: rate ? Number(rate[1]) : null,
        channels: channelsOf(layout),
        layout,
      })
    } else if (!video && !rest.includes('(attached pic)')) {
      const size = /\b(\d{2,5})x(\d{2,5})\b/.exec(rest)
      const fps = /([\d.]+) fps/.exec(rest)
      video = { codec, width: Number(size?.[1] ?? 0), height: Number(size?.[2] ?? 0), fps: fps ? Number(fps[1]) : null }
    }
  }
  return { duration, audio, video }
}
