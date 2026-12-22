// What a file can be converted to and ffmpeg's arguments for it (the old app's Core/Transcoding).
// A browser's ffmpeg is ffmpeg.wasm, whose libopus breaks on stereo and whose VP9 is too slow to
// use: Opus is ffmpeg's own encoder there, and WebM is VP8.

import type { Ffmpeg } from '@/platform'
import { firstUsableAudio, type AudioTrack, type MediaInfo } from './info'

export type Kind = Ffmpeg['kind']

export type Format = {
  id: string
  label: string
  extension: string
  isVideo: boolean
  /** The encoders it takes; the first is the default. */
  audioCodecs: readonly string[]
  /** The source codecs that can be copied into it as they are; `*`: any. */
  audioCopyFrom: readonly string[]
  videoCodecs: readonly string[]
  videoCopyFrom: readonly string[]
}

const audio = (id: string, label: string, extension: string, codec: string, copy: readonly string[]): Format => ({
  id,
  label,
  extension,
  isVideo: false,
  audioCodecs: [codec],
  audioCopyFrom: copy,
  videoCodecs: [],
  videoCopyFrom: [],
})
const video = (id: string, label: string, audioCodecs: string[], audioCopyFrom: string[], videoCodecs: string[], videoCopyFrom: string[]): Format => ({
  id,
  label,
  extension: id,
  isVideo: true,
  audioCodecs,
  audioCopyFrom,
  videoCodecs,
  videoCopyFrom,
})

function formatsOf(kind: Kind): readonly Format[] {
  const wasm = kind === 'wasm'
  const opus = wasm ? 'opus' : 'libopus'
  return [
    audio('mp3', 'MP3', 'mp3', 'libmp3lame', ['mp3']),
    audio('m4a', 'M4A (AAC)', 'm4a', 'aac', ['aac']),
    audio('opus', 'Opus', 'opus', opus, ['opus']),
    audio('ogg', 'OGG (Vorbis)', 'ogg', 'libvorbis', ['vorbis']),
    audio('flac', 'FLAC', 'flac', 'flac', ['flac']),
    audio('wav', 'WAV', 'wav', 'pcm', []),
    audio('alac', 'ALAC (m4a)', 'm4a', 'alac', ['alac']),
    video('mp4', 'MP4 (H.264)', ['aac', 'libmp3lame'], ['aac', 'mp3'], ['libx264'], ['h264', 'hevc']),
    wasm
      ? video('webm', 'WebM (VP8)', [opus, 'libvorbis'], ['opus', 'vorbis'], ['libvpx'], ['vp8', 'vp9'])
      : video('webm', 'WebM (VP9)', [opus, 'libvorbis'], ['opus', 'vorbis'], ['libvpx-vp9', 'libvpx'], ['vp8', 'vp9', 'av1']),
    video('mkv', 'MKV', ['aac', opus, 'flac', 'libmp3lame'], ['*'], ['libx264', wasm ? 'libvpx' : 'libvpx-vp9'], ['*']),
    video('mov', 'MOV', ['aac', 'alac'], ['aac', 'alac'], ['libx264'], ['h264', 'hevc', 'prores']),
  ]
}

const all: Record<Kind, readonly Format[]> = { wasm: formatsOf('wasm'), native: formatsOf('native') }

export const formats = (kind: Kind): readonly Format[] => all[kind]
/** Vorbis when there is none of that id: what the game plays. */
export const findFormat = (kind: Kind, id: string): Format => all[kind].find((format) => format.id === id) ?? all[kind].find((format) => format.id === 'ogg')!

// ---- The encoders' choices

const NAMES: Record<string, string> = {
  libmp3lame: 'MP3 (LAME)',
  aac: 'AAC',
  libopus: 'Opus',
  opus: 'Opus',
  libvorbis: 'Vorbis',
  flac: 'FLAC',
  pcm: 'PCM',
  alac: 'ALAC',
  libx264: 'H.264 (x264)',
  libvpx: 'VP8',
  'libvpx-vp9': 'VP9',
}
export const codecName = (codec: string): string => NAMES[codec] ?? codec.toUpperCase()

const OPUS_RATES = [32, 48, 64, 96, 128, 160, 192, 256]
const BITRATES: Record<string, readonly number[]> = {
  libmp3lame: [64, 96, 128, 160, 192, 224, 256, 320],
  aac: [64, 96, 128, 160, 192, 256, 320],
  libopus: OPUS_RATES,
  opus: OPUS_RATES,
  libvorbis: [64, 96, 128, 160, 192, 256, 320],
}
/** Constant bitrates in kbps; null when the encoder has none. */
export const bitrates = (codec: string): readonly number[] | null => BITRATES[codec] ?? null
export const defaultBitrate = (codec: string): number => (codec === 'libopus' || codec === 'opus' ? 128 : codec === 'libvorbis' ? 160 : 192)

export type Quality = { value: number; label: string }
const QUALITIES: Record<string, readonly Quality[]> = {
  libmp3lame: [245, 225, 190, 175, 165, 130, 115, 100].map((rate, value) => ({ value, label: `V${value} ≈${rate}k` })),
  libvorbis: [
    [10, 500],
    [8, 256],
    [6, 192],
    [5, 160],
    [4, 128],
    [3, 112],
    [2, 96],
  ].map(([value, rate]) => ({ value, label: `${value} ≈${rate}k` })),
}
/** Variable bitrate's qualities; null when the encoder has none. Where it has, they are the default. */
export const qualities = (codec: string): readonly Quality[] | null => QUALITIES[codec] ?? null
export const defaultQuality = (codec: string): number => (codec === 'libvorbis' ? 5 : 2)

export const defaultCrf = (codec: string): number => (codec === 'libvpx' ? 10 : codec === 'libvpx-vp9' ? 32 : 23)
export const maxCrf = (codec: string): number => (codec.startsWith('libvpx') ? 63 : 51)

export const PCM_DEPTHS = ['pcm_s16le', 'pcm_s24le', 'pcm_f32le'] as const
export const SAMPLE_RATES = [8000, 16000, 22050, 32000, 44100, 48000, 96000] as const
export const HEIGHTS = [2160, 1440, 1080, 720, 480, 360] as const
export const FRAME_RATES = [60, 30, 25, 24, 15] as const
export const PRESETS = ['ultrafast', 'superfast', 'veryfast', 'faster', 'fast', 'medium', 'slow', 'slower', 'veryslow'] as const
/** x264 in a browser is many times slower: a faster one to start from. */
export const defaultPreset = (kind: Kind): string => (kind === 'wasm' ? 'veryfast' : 'medium')

// ---- What is asked for

/**
 * The choices for every file of a conversion. Null: the default, or as the source has it.
 * A codec `auto` copies the source's track when the format takes it and nothing asks for it to
 * change, else encodes with the format's first encoder; `copy` always copies.
 */
export type Options = {
  format: string
  audioTrack: number
  audioCodec: string
  vbr: boolean | null
  bitrate: number | null
  quality: number | null
  flacLevel: number
  pcmDepth: string
  sampleRate: number | null
  channels: number | null
  volumeDb: number
  normalize: boolean
  fadeIn: number
  fadeOut: number
  keepMetadata: boolean
  videoCodec: string
  crf: number | null
  preset: string | null
  height: number | null
  fps: number | null
  /** More arguments, before the output, as a shell would split them. */
  extra: string
}

export const DEFAULTS: Options = {
  format: 'ogg',
  audioTrack: 0,
  audioCodec: 'auto',
  vbr: null,
  bitrate: null,
  quality: null,
  flacLevel: 5,
  pcmDepth: 'pcm_s16le',
  sampleRate: null,
  channels: null,
  volumeDb: 0,
  normalize: false,
  fadeIn: 0,
  fadeOut: 0,
  keepMetadata: true,
  videoCodec: 'auto',
  crf: null,
  preset: null,
  height: null,
  fps: null,
  extra: '',
}

/** The part of a file to convert, in seconds; `end` null: its end. */
export type Trim = { start: number; end: number | null }
export const WHOLE: Trim = { start: 0, end: null }
export const isWhole = (trim: Trim): boolean => trim.start <= 0 && trim.end === null

/** The encoder used when the track is encoded. */
export function audioEncoder(kind: Kind, options: Options): string {
  const { audioCodecs } = findFormat(kind, options.format)
  return audioCodecs.includes(options.audioCodec) ? options.audioCodec : audioCodecs[0]
}
/** Null for a format without a picture. */
export function videoEncoder(kind: Kind, options: Options): string | null {
  const { videoCodecs } = findFormat(kind, options.format)
  return videoCodecs.includes(options.videoCodec) ? options.videoCodec : (videoCodecs[0] ?? null)
}
export const isVbr = (codec: string, options: Options): boolean => qualities(codec) !== null && (bitrates(codec) === null || (options.vbr ?? true))

export type Decision = {
  /** Which audio track, and it: null when there is none ffmpeg can use. */
  audioIndex: number
  source: AudioTrack | null
  audioCopy: boolean
  videoCopy: boolean
}

const takes = (from: readonly string[], codec: string) => from.includes('*') || from.includes(codec)

export function decide(kind: Kind, info: MediaInfo, options: Options): Decision {
  const format = findFormat(kind, options.format)
  let audioIndex = Math.min(Math.max(options.audioTrack, 0), Math.max(0, info.audio.length - 1))
  if (info.audio[audioIndex]?.unsupported) audioIndex = Math.max(0, firstUsableAudio(info))
  const track = info.audio[audioIndex]
  const source = track && !track.unsupported ? track : null
  const changesAudio =
    options.volumeDb !== 0 || options.normalize || options.fadeIn > 0 || options.fadeOut > 0 || options.sampleRate !== null || options.channels !== null
  const changesVideo = options.height !== null || options.fps !== null
  return {
    audioIndex,
    source,
    audioCopy: options.audioCodec === 'copy' || (options.audioCodec === 'auto' && source !== null && !changesAudio && takes(format.audioCopyFrom, source.codec)),
    videoCopy:
      format.isVideo &&
      (options.videoCodec === 'copy' || (options.videoCodec === 'auto' && info.video !== null && !changesVideo && takes(format.videoCopyFrom, info.video.codec))),
  }
}

/** Milliseconds are enough. */
const n = (value: number) => String(Math.round(value * 1000) / 1000)

/** ffmpeg's arguments (without the program) to convert one file. */
export function convertArguments(kind: Kind, info: MediaInfo, options: Options, trim: Trim, input: string, output: string): string[] {
  const { audioIndex, source, audioCopy, videoCopy } = decide(kind, info, options)
  const format = findFormat(kind, options.format)
  const args = ['-hide_banner', '-nostdin', '-y']
  const start = Math.max(0, trim.start)
  if (start > 0) args.push('-ss', n(start))
  args.push('-i', input)
  if (trim.end !== null) args.push('-t', n(Math.max(0, trim.end - start)))

  if (format.isVideo) args.push('-map', '0:v:0?')
  if (source) args.push('-map', `0:a:${audioIndex}`)
  args.push('-map_metadata', options.keepMetadata ? '0' : '-1')

  if (format.isVideo) {
    if (videoCopy) args.push('-c:v', 'copy')
    else {
      const codec = videoEncoder(kind, options)!
      const crf = n(Math.min(Math.max(options.crf ?? defaultCrf(codec), 0), maxCrf(codec)))
      args.push('-c:v', codec, '-crf', crf)
      if (codec === 'libx264') args.push('-preset', options.preset ?? defaultPreset(kind), '-pix_fmt', 'yuv420p')
      else if (codec === 'libvpx') args.push('-b:v', '2M', '-deadline', kind === 'wasm' ? 'realtime' : 'good', '-cpu-used', kind === 'wasm' ? '8' : '4')
      else args.push('-b:v', '0', '-deadline', 'good', '-cpu-used', '4', '-row-mt', '1', '-pix_fmt', 'yuv420p')
      if (options.height !== null) args.push('-vf', `scale=-2:${options.height}`)
      if (options.fps !== null) args.push('-r', n(options.fps))
    }
    if (format.extension === 'mp4' || format.extension === 'mov') args.push('-movflags', '+faststart')
  }

  if (source && audioCopy) args.push('-c:a', 'copy')
  else if (source) {
    const codec = audioEncoder(kind, options)
    args.push('-c:a', codec === 'pcm' ? options.pcmDepth : codec)
    const rates = bitrates(codec)
    if (isVbr(codec, options)) {
      const known = qualities(codec)!.some(({ value }) => value === options.quality)
      args.push('-q:a', n(known ? options.quality! : defaultQuality(codec)))
    } else if (rates) args.push('-b:a', `${options.bitrate !== null && rates.includes(options.bitrate) ? options.bitrate : defaultBitrate(codec)}k`)
    if (codec === 'flac') args.push('-compression_level', n(Math.min(Math.max(options.flacLevel, 0), 12)))
    if (codec === 'libmp3lame' && !format.isVideo) args.push('-id3v2_version', '3')
    if (codec === 'opus') {
      // Opus is always 48 kHz. libopus resamples to it on its own; ffmpeg's own encoder,
      // experimental, must be told, and takes at most two channels.
      args.push('-strict', '-2', '-ar', '48000')
      const channels = options.channels ?? (source.channels > 2 ? 2 : null)
      if (channels !== null) args.push('-ac', n(Math.min(channels, 2)))
    } else {
      // loudnorm works at 192 kHz and leaves it so: back to the rate asked for, or the source's.
      const rate = codec === 'libopus' ? (options.normalize ? 48000 : null) : (options.sampleRate ?? (options.normalize ? (source.sampleRate ?? 48000) : null))
      if (rate !== null) args.push('-ar', n(rate))
      if (options.channels !== null) args.push('-ac', n(options.channels))
    }
    const filters: string[] = []
    if (options.volumeDb !== 0) filters.push(`volume=${n(options.volumeDb)}dB`)
    // After a seek loudnorm gives out all it held as one frame, more than FLAC can take in one: split
    // into frames of 4096 (the last one not padded). No aresample before that: FFmpeg 5.1, which is
    // what ffmpeg.wasm is, cannot join the two; `-ar` resamples after the filters.
    if (options.normalize) filters.push('loudnorm=I=-16:TP=-1.5:LRA=11', 'asetnsamples=n=4096:p=0')
    if (options.fadeIn > 0) filters.push(`afade=t=in:st=0:d=${n(options.fadeIn)}`)
    if (options.fadeOut > 0) {
      const total = (trim.end ?? info.duration ?? 0) - start
      if (total > options.fadeOut) filters.push(`afade=t=out:st=${n(total - options.fadeOut)}:d=${n(options.fadeOut)}`)
    }
    if (filters.length > 0) args.push('-af', filters.join(','))
  }
  args.push(...splitArguments(options.extra), output)
  return args
}

/** One audio track as interleaved 32-bit float samples, to hear and to draw. */
export const decodeArguments = (input: string, audioIndex: number, rate: number, channels: number, output: string): string[] =>
  ['-hide_banner', '-nostdin', '-y', '-i', input, '-map', `0:a:${audioIndex}`, '-vn', '-ac', n(channels), '-ar', n(rate), '-f', 'f32le', '-c:a', 'pcm_f32le', output]

const quote = (word: string) => (/^[A-Za-z0-9._\-:/=+,@%]+$/.test(word) ? word : `"${word.replace(/[\\"$`]/g, '\\$&')}"`)

/** The arguments as one line to read, and to paste into a shell. */
export const commandLine = (args: readonly string[]): string => ['ffmpeg', ...args.map(quote)].join(' ')

/** Split as a shell would: spaces separate, quotes group, backslash escapes. */
export function splitArguments(text: string): string[] {
  const words: string[] = []
  let word: string | null = null
  let quoted = ''
  for (let i = 0; i < text.length; i++) {
    const char = text[i]
    const escapes = char === '\\' && i + 1 < text.length
    if (quoted) {
      if (char === quoted) quoted = ''
      else word += escapes && quoted === '"' ? text[++i] : char
    } else if (char === '"' || char === "'") {
      quoted = char
      word ??= ''
    } else if (escapes) word = (word ?? '') + text[++i]
    else if (/\s/.test(char)) {
      if (word !== null) words.push(word)
      word = null
    } else word = (word ?? '') + char
  }
  if (word !== null) words.push(word)
  return words
}

/** The input's name with the format's extension; one that is the input's, or `taken`, gets a number. */
export function outputName(input: string, format: Format, taken: ReadonlySet<string>): string {
  const file = input.slice(input.lastIndexOf('/') + 1)
  const stem = file.replace(/(?<=.)\.[^.]*$/, '')
  // As Windows and macOS compare names.
  const used = (name: string) => [file, ...taken].some((other) => other.toLowerCase() === name.toLowerCase())
  let name = `${stem}.${format.extension}`
  for (let i = 2; used(name); i++) name = `${stem} (${i}).${format.extension}`
  return name
}
