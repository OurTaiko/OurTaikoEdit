// Reads a PNG's pixels exactly as stored: the decoder compares colours for equality, so no
// colour management, scaling or smoothing may come between the file and the numbers (which is why
// this is not a canvas). Every colour type and bit depth of the format; not interlaced files.
// Transparency is ignored.

import { DecodeError } from './errors'

/** An image as 0xRRGGBB numbers, row by row. Asking outside it matches nothing. */
export class Pixels {
  readonly width: number
  readonly height: number
  readonly #rgb: Int32Array

  constructor(width: number, height: number, rgb: Int32Array) {
    this.width = width
    this.height = height
    this.#rgb = rgb
  }

  static fromRgba(width: number, height: number, rgba: ArrayLike<number>): Pixels {
    const rgb = new Int32Array(width * height)
    for (let i = 0; i < rgb.length; i++) rgb[i] = (rgba[i * 4] << 16) | (rgba[i * 4 + 1] << 8) | rgba[i * 4 + 2]
    return new Pixels(width, height, rgb)
  }

  /** -1 outside the image. */
  at(x: number, y: number): number {
    return x >= 0 && y >= 0 && x < this.width && y < this.height ? this.#rgb[y * this.width + x] : -1
  }

  is(x: number, y: number, colour: number): boolean {
    return this.at(x, y) === colour
  }

  isAny(x: number, y: number, colours: readonly number[]): boolean {
    return colours.includes(this.at(x, y))
  }

  isDark(x: number, y: number): boolean {
    const c = this.at(x, y)
    return c >= 0 && c >> 16 < 80 && ((c >> 8) & 255) < 80 && (c & 255) < 80
  }

  isRedText(x: number, y: number): boolean {
    const c = this.at(x, y)
    return c >= 0 && c >> 16 > 140 && ((c >> 8) & 255) < 110 && (c & 255) < 110
  }

  isBlueText(x: number, y: number): boolean {
    const c = this.at(x, y)
    return c >= 0 && (c & 255) > 140 && c >> 16 < 110 && ((c >> 8) & 255) < 110
  }
}

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }
/** Far past any chart image; keeps a broken header from asking for the moon. */
const MAX_PIXELS = 64_000_000

export function isPng(file: Uint8Array): boolean {
  return file.length >= 8 && SIGNATURE.every((byte, i) => file[i] === byte)
}

/** Rejects with a DecodeError for a file that is not a PNG this can read. */
export async function readPng(file: Uint8Array): Promise<Pixels> {
  if (!isPng(file)) throw new DecodeError('ChartImageNotPng')
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength)
  let header: { width: number; height: number; depth: number; colourType: number; interlace: number } | null = null
  let palette: Uint8Array | null = null
  const data: Uint8Array[] = []
  for (let at = 8, ended = false; at + 12 <= file.length && !ended; ) {
    const length = view.getUint32(at)
    const type = String.fromCharCode(...file.subarray(at + 4, at + 8))
    const body = at + 8
    if (body + length + 4 > file.length) throw new DecodeError('ChartImageBadPng')
    if (type === 'IHDR') {
      if (length < 13) throw new DecodeError('ChartImageBadPng')
      header = { width: view.getUint32(body), height: view.getUint32(body + 4), depth: file[body + 8], colourType: file[body + 9], interlace: file[body + 12] }
    } else if (type === 'PLTE') palette = file.subarray(body, body + length)
    else if (type === 'IDAT') data.push(file.subarray(body, body + length))
    else if (type === 'IEND') ended = true
    at = body + length + 4
  }
  if (!header) throw new DecodeError('ChartImageBadPng')
  const { width, height, depth, colourType, interlace } = header
  const channels = CHANNELS[colourType] ?? 0
  const depths = colourType === 0 ? [1, 2, 4, 8, 16] : colourType === 3 ? [1, 2, 4, 8] : [8, 16]
  if (channels === 0 || !depths.includes(depth) || width === 0 || height === 0 || width * height > MAX_PIXELS || (colourType === 3 && !palette))
    throw new DecodeError('ChartImageBadPng')
  if (interlace !== 0) throw new DecodeError('ChartImageInterlaced')

  const bitsPerPixel = channels * depth
  const stride = Math.ceil((width * bitsPerPixel) / 8)
  const raw = await inflate(data, (stride + 1) * height)
  const rows = unfilter(raw, stride, height, Math.max(1, bitsPerPixel >> 3))

  const rgb = new Int32Array(width * height)
  const step = depth === 16 ? 2 : 1
  for (let y = 0; y < height; y++) {
    const row = y * stride
    for (let x = 0; x < width; x++) {
      const to = y * width + x
      if (colourType === 2 || colourType === 6) {
        const p = row + x * channels * step
        rgb[to] = (rows[p] << 16) | (rows[p + step] << 8) | rows[p + 2 * step]
      } else if (colourType === 3) {
        const index = sample(rows, row, x, depth) * 3
        if (!palette || index + 2 >= palette.length) throw new DecodeError('ChartImageBadPng')
        rgb[to] = (palette[index] << 16) | (palette[index + 1] << 8) | palette[index + 2]
      } else {
        // Grey, with or without alpha: a sample of fewer than 8 bits is spread over the byte.
        const grey = depth >= 8 ? rows[row + x * channels * step] : Math.floor((sample(rows, row, x, depth) * 255) / ((1 << depth) - 1))
        rgb[to] = (grey << 16) | (grey << 8) | grey
      }
    }
  }
  return new Pixels(width, height, rgb)
}

/** The first `length` bytes of the zlib stream; what follows them is not looked at. */
async function inflate(data: readonly Uint8Array[], length: number): Promise<Uint8Array> {
  const out = new Uint8Array(length)
  const reader = new Blob([...data] as BlobPart[]).stream().pipeThrough(new DecompressionStream('deflate')).getReader()
  let have = 0
  try {
    while (have < length) {
      const { done, value } = await reader.read()
      if (done) break
      out.set(value.subarray(0, length - have), have)
      have += value.length
    }
  } catch {
    // A damaged stream: refused below.
    have = 0
  }
  if (have < length) throw new DecodeError('ChartImageBadPng')
  await reader.cancel()
  return out
}

/**
 * Each row is stored as a filter type and the row's bytes as differences from their neighbours
 * (to the left, above, and above left).
 */
function unfilter(raw: Uint8Array, stride: number, height: number, bytesPerPixel: number): Uint8Array {
  const rows = new Uint8Array(stride * height)
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]
    if (filter > 4) throw new DecodeError('ChartImageBadPng')
    const source = y * (stride + 1) + 1
    const row = y * stride
    const above = row - stride
    for (let i = 0; i < stride; i++) {
      const a = i >= bytesPerPixel ? rows[row + i - bytesPerPixel] : 0
      const b = y > 0 ? rows[above + i] : 0
      const c = y > 0 && i >= bytesPerPixel ? rows[above + i - bytesPerPixel] : 0
      const predicted = filter === 0 ? 0 : filter === 1 ? a : filter === 2 ? b : filter === 3 ? (a + b) >> 1 : paeth(a, b, c)
      rows[row + i] = raw[source + i] + predicted
    }
  }
  return rows
}

/** A sample of 1, 2, 4 or 8 bits, packed from the high bits of each byte. */
function sample(rows: Uint8Array, row: number, x: number, depth: number): number {
  if (depth === 8) return rows[row + x]
  const bit = x * depth
  return (rows[row + (bit >> 3)] >> (8 - depth - (bit % 8))) & ((1 << depth) - 1)
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c
  const pa = Math.abs(p - a)
  const pb = Math.abs(p - b)
  const pc = Math.abs(p - c)
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c
}
