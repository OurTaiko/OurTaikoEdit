// Hearing the selected file and drawing it: one track decoded whole, played from anywhere.

import type { Ffmpeg, PickedFile } from '@/platform'
import { decodeArguments } from './formats'
import { inputName } from './session'

const RATE = 44100
const CHANNELS = 2
const BUCKETS = 4000

export type Track = {
  duration: number
  /** The loudest sample of each of equally long stretches, against the loudest of all: a quiet file still shows its shape. */
  peaks: Float32Array
  /** Interleaved. */
  samples: Float32Array<ArrayBuffer>
}

export function trackOf(bytes: Uint8Array): Track {
  // A copy where it must be: 32-bit floats start at a multiple of four bytes.
  const whole = bytes.byteOffset % 4 === 0 && bytes.buffer instanceof ArrayBuffer ? (bytes as Uint8Array<ArrayBuffer>) : bytes.slice()
  const samples = new Float32Array(whole.buffer, whole.byteOffset, whole.byteLength >> 2)
  const peaks = new Float32Array(Math.min(BUCKETS, Math.ceil(samples.length / CHANNELS)))
  let loudest = 0.01
  for (let i = 0; i < samples.length; i++) {
    const bucket = Math.floor((i / samples.length) * peaks.length)
    const level = Math.abs(samples[i])
    if (level > peaks[bucket]) peaks[bucket] = level
    if (level > loudest) loudest = level
  }
  return { duration: samples.length / CHANNELS / RATE, peaks: peaks.map((peak) => peak / loudest), samples }
}

export async function decodeTrack(ffmpeg: Ffmpeg, file: PickedFile, audioIndex: number, signal: AbortSignal): Promise<Track> {
  const output = 'preview.f32'
  const { outputs } = await ffmpeg.run({
    args: decodeArguments(inputName(file), audioIndex, RATE, CHANNELS, output),
    inputs: [{ name: inputName(file), file }],
    outputs: [output],
    // Stopping ffmpeg.wasm ends it for every file: it is let run on.
    signal: ffmpeg.kind === 'native' ? signal : undefined,
  })
  signal.throwIfAborted()
  return trackOf(outputs.get(output)!)
}

export interface Listening {
  /** Seconds into the file. */
  position(): number
  setVolume(volume: number): void
  stop(): void
}

/** Plays from `start` to `end`; `onEnd` when it gets there. Call it from a click. */
export function listen(track: Track, start: number, end: number, volume: number, onEnd: () => void): Listening {
  const context = new AudioContext({ sampleRate: RATE })
  const buffer = context.createBuffer(CHANNELS, Math.max(1, track.samples.length / CHANNELS), RATE)
  for (let channel = 0; channel < CHANNELS; channel++) {
    const data = buffer.getChannelData(channel)
    for (let i = 0; i < data.length; i++) data[i] = track.samples[i * CHANNELS + channel] ?? 0
  }
  const gain = context.createGain()
  gain.gain.value = volume
  gain.connect(context.destination)
  const source = context.createBufferSource()
  source.buffer = buffer
  source.connect(gain)
  const began = context.currentTime
  source.start(0, start, Math.max(0, end - start))
  source.onended = () => {
    stop()
    onEnd()
  }
  const stop = () => {
    source.onended = null
    if (context.state !== 'closed') void context.close()
  }
  return {
    position: () => Math.min(end, start + Math.max(0, context.currentTime - began - context.outputLatency)),
    setVolume: (value) => void (gain.gain.value = value),
    stop,
  }
}
