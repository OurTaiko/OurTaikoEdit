// The song's loudness for drawing: the largest absolute sample of every 64, all channels together,
// and of every 128, 256 … above them, so that a pixel of any zoom level looks at a few numbers. Made in
// pieces between which the page goes on; what is ready is drawn.

const BUCKET = 64
const LEVELS = 14
/** A piece is one bucket of the top level: 2^19 samples, a few milliseconds. */
const PIECE = BUCKET << (LEVELS - 1)

/** What is read of an AudioBuffer. */
export type Samples = Pick<AudioBuffer, 'length' | 'sampleRate' | 'numberOfChannels' | 'getChannelData'>

export class Peaks {
  readonly #levels: Float32Array[]
  readonly #rate: number
  readonly #samples: Samples
  #done = 0

  constructor(samples: Samples) {
    this.#samples = samples
    this.#rate = samples.sampleRate
    this.#levels = Array.from({ length: LEVELS }, (_, level) => new Float32Array(Math.ceil(samples.length / (BUCKET << level))))
  }

  get seconds(): number {
    return this.#samples.length / this.#rate
  }

  get ready(): boolean {
    return this.#done >= this.#samples.length
  }

  /** Reads the next piece. */
  step(): void {
    if (this.ready) return
    const from = this.#done
    const to = Math.min(from + PIECE, this.#samples.length)
    const base = this.#levels[0]
    for (let c = 0; c < this.#samples.numberOfChannels; c++) {
      const data = this.#samples.getChannelData(c)
      for (let i = from, bucket = from / BUCKET; i < to; bucket++) {
        const end = Math.min(i + BUCKET, to)
        let peak = base[bucket]
        for (; i < end; i++) {
          const value = data[i]
          if (value > peak) peak = value
          else if (-value > peak) peak = -value
        }
        base[bucket] = peak
      }
    }
    for (let level = 1; level < LEVELS; level++) {
      const below = this.#levels[level - 1]
      const here = this.#levels[level]
      const last = Math.ceil(to / (BUCKET << level))
      for (let i = from / (BUCKET << level); i < last; i++) here[i] = Math.max(below[2 * i], below[2 * i + 1] ?? 0)
    }
    this.#done = to
  }

  /** The loudest between two times, 0 outside the song and where it is not read yet. */
  peak(from: number, to: number): number {
    const a = Math.max(0, from * this.#rate)
    const b = to * this.#rate
    if (b <= a) return 0
    let level = 0
    while (level < LEVELS - 1 && BUCKET << (level + 1) <= b - a) level++
    const peaks = this.#levels[level]
    const size = BUCKET << level
    const last = Math.min(peaks.length - 1, Math.ceil(b / size) - 1)
    let most = 0
    for (let i = Math.floor(a / size); i <= last; i++) if (peaks[i] > most) most = peaks[i]
    return most
  }
}

const made = new WeakMap<Samples, Peaks>()

/** The song's peaks, which fill up; `changed` is called after every piece. The function returned stops it. */
export function readPeaks(song: Samples, changed: () => void): { peaks: Peaks; stop: () => void } {
  let peaks = made.get(song)
  if (!peaks) made.set(song, (peaks = new Peaks(song)))
  const reading = peaks
  let timer: ReturnType<typeof setTimeout> | undefined
  const next = () => {
    reading.step()
    changed()
    if (!reading.ready) timer = setTimeout(next, 0)
  }
  if (!reading.ready) timer = setTimeout(next, 0)
  return { peaks, stop: () => clearTimeout(timer) }
}
