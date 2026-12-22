// Draws chart images as TJAAnalyzer's renderer lays them out (the smoothing of edges left out),
// so that the importer is tested without anybody's chart: `drawChart` is the decoder backwards.

import { deflateSync } from 'node:zlib'
import type { DecodedChart, DecodedCommand, DecodedMeasure } from '@/importers/chart-image'

export type Picture = { width: number; height: number; rgba: Uint8Array }
export type Drawn = Pick<DecodedChart, 'bpm' | 'balloonHits'> & { measures: readonly Omit<DecodedMeasure, 'number'>[] }

const FIRST_LINE = 23
const PADDING = 24
const LANE_STEP = 64
const FIRST_LANE = 80
const SMALL = { top: 10, ring: 9, rows: [[0, 2], [-2, 3], [-3, 4], [-4, 5], [-4, 6], [-5, 6], [-5, 6], [-5, 6], [-4, 5], [-3, 4], [-2, 3], [-1, 2]] }
const BIG = {
  top: 8,
  ring: 12,
  rows: [[0, 2], [-3, 4], [-4, 5], [-5, 6], [-6, 7], [-6, 7], [-7, 8], [-7, 8], [-7, 8], [-7, 8], [-6, 7], [-6, 7], [-5, 6], [-4, 5], [-3, 4], [-1, 2]],
}
type Disc = typeof SMALL
const FILL: Record<string, number> = { 1: 0xff4242, 2: 0x43c8ff, 3: 0xff4343, 4: 0x43c8ff, 5: 0xffef43, 6: 0xffef43, 7: 0xffbf43 }
/** Where a long note's band stops on the centre line, from its end's position; a balloon's band starts past its head. */
const BAND_END: Record<string, number> = { 5: 1, 6: 4, 7: 1 }
const BALLOON_BAND = 13

const FONT: Record<string, string> = {
  0: '####/#..#/#..#/#..#/####',
  1: '.#./##./.#./.#./###',
  2: '####/...#/####/#.../####',
  3: '####/...#/.###/...#/####',
  4: '..#./#.#./#.#./####/..#.',
  5: '####/#.../####/...#/####',
  6: '###./#.../####/#..#/####',
  7: '####/#..#/...#/...#/...#',
  8: '####/#..#/####/#..#/####',
  9: '####/#..#/####/...#/.###',
  '.': '././././#',
  B: '###./#..#/###./#..#/###.',
  P: '###./#..#/###./#.../#...',
  M: '#...#/##.##/#.#.#/#...#/#...#',
  H: '#..#/#..#/####/#..#/#..#',
  S: '.###/#.../.##./...#/###.',
}

/** `lanes`: how many measures each row has. `edit` paints over the picture before it is handed back. */
export function drawChart(chart: Drawn, lanes: readonly number[], pixelsPerBeat = 48): Picture {
  const widths = chart.measures.map((measure) => measure.beats * pixelsPerBeat)
  const starts = lanes.map((_, i) => lanes.slice(0, i).reduce((a, b) => a + b, 0))
  const laneWidths = lanes.map((count, i) => widths.slice(starts[i], starts[i] + count).reduce((a, b) => a + b, 0))
  const width = FIRST_LINE + Math.max(...laneWidths) + PADDING + 1
  const height = FIRST_LANE + LANE_STEP * lanes.length
  const rgba = new Uint8Array(width * height * 4).fill(255)
  const set = (x: number, y: number, colour: number) => {
    if (x < 0 || y < 0 || x >= width || y >= height) return
    rgba.set([colour >> 16, (colour >> 8) & 255, colour & 255], (y * width + x) * 4)
  }
  const fill = (x0: number, y0: number, x1: number, y1: number, colour: number) => {
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) set(x, y, colour)
  }
  const write = (x: number, y: number, text: string, colour: number) => {
    for (const char of text) {
      const rows = FONT[char].split('/')
      rows.forEach((row, dy) => [...row].forEach((dot, dx) => dot === '#' && set(x + dx, y + dy, colour)))
      x += rows[0].length + 1
    }
  }
  fill(0, 0, width - 1, height - 1, 0xcccccc)

  // Where every position of every measure is: its lane and column.
  const place = (measure: number, index: number) => {
    const lane = starts.findLastIndex((start) => start <= measure)
    const x = FIRST_LINE + widths.slice(starts[lane], measure).reduce((a, b) => a + b, 0)
    return { lane, x: x + Math.round((index * widths[measure]) / Math.max(1, chart.measures[measure].notes.length)) }
  }
  const top = (lane: number) => FIRST_LANE + LANE_STEP * lane

  type Thing = { char: string; measure: number; index: number; end?: { measure: number; index: number }; hits?: number | null }
  const things: Thing[] = []
  const hits = [...chart.balloonHits]
  let gogo = false
  let line = true
  const lines: { lane: number; x: number; number: number; drawn: boolean }[] = []
  chart.measures.forEach((measure, m) => {
    // Commands in the order they are written; go-go is painted up to the next change.
    const at = (index: number) => measure.commands.filter((command) => command.noteIndex === index).map((command) => command.text)
    for (const text of at(0)) if (text.startsWith('#BARLINE')) line = text === '#BARLINEON'
    const { lane, x } = place(m, 0)
    lines.push({ lane, x, number: m + 1, drawn: line })
    const y = top(lane)
    let from = x
    for (let i = 0; i <= measure.notes.length; i++) {
      const to = i === measure.notes.length ? x + widths[m] : place(m, i).x
      const changes = i === measure.notes.length ? [] : at(i).filter((text) => text.startsWith('#GOGO'))
      if (gogo && (changes.length > 0 || i === measure.notes.length)) fill(from === FIRST_LINE ? 0 : from, y - 18, to - 1, y - 1, 0xffc0c0)
      if (changes.length > 0) {
        from = to
        gogo = changes.at(-1) === '#GOGOSTART'
      }
    }
    for (const [i, char] of [...measure.notes].entries()) {
      if (char === '8') {
        const open = things.findLast((thing) => thing.char >= '5')
        if (open) open.end = { measure: m, index: i }
      } else if (char !== '0') things.push({ char, measure: m, index: i, hits: char === '7' ? hits.shift() : undefined })
    }
  })

  lanes.forEach((_, lane) => {
    const y = top(lane)
    const right = FIRST_LINE + laneWidths[lane]
    fill(0, y, right + PADDING, y + 31, 0x808080)
    fill(0, y, right + PADDING, y + 1, 0)
    fill(0, y + 30, right + PADDING, y + 31, 0)
    for (let x = FIRST_LINE + pixelsPerBeat; x < right; x += pixelsPerBeat) fill(x, y + 2, x + 1, y + 29, 0xbfbfbf)
  })
  // A row's first line is always drawn: the importer places the row by it.
  const drawLine = (lane: number, x: number) => fill(x, top(lane) - 18, x + 1, top(lane) + 31, 0xffffff)
  for (const each of lines) if (each.drawn || each.x === FIRST_LINE) drawLine(each.lane, each.x)
  lanes.forEach((_, lane) => drawLine(lane, FIRST_LINE + laneWidths[lane]))

  const discAt = (lane: number, position: number, disc: Disc, colour: number) => {
    const y = top(lane)
    for (let dy = -disc.ring; dy < disc.ring; dy++)
      for (let dx = -disc.ring; dx < disc.ring; dx++) if ((dx + 0.5) ** 2 + (dy + 0.5) ** 2 < disc.ring ** 2) set(position + 1 + dx, y + 16 + dy, 0xf0f0f0)
    disc.rows.forEach(([left, right], i) => fill(position + left, y + disc.top + i, position + right, y + disc.top + i, colour))
  }
  // From the last to the first: what is played earlier lies on top.
  for (const thing of things.reverse()) {
    const from = place(thing.measure, thing.index)
    const disc = '346'.includes(thing.char) ? BIG : SMALL
    const colour = FILL[thing.char]
    if (thing.char < '5') {
      discAt(from.lane, from.x, disc, colour)
      continue
    }
    if (!thing.end) continue
    const to = place(thing.end.measure, thing.end.index)
    const reach = Math.max(...disc.rows.map((row) => row[1]))
    const endDisc = to.x + BAND_END[thing.char] - reach
    for (let lane = from.lane; lane <= to.lane; lane++) {
      const left = lane === from.lane ? from.x : FIRST_LINE + 1
      const right = lane === to.lane ? endDisc : FIRST_LINE + laneWidths[lane] - 1
      if (lane === to.lane) discAt(lane, right, disc, colour)
      if (lane === from.lane) discAt(lane, left, disc, colour)
      const y = top(lane)
      fill(left, y + 16 - disc.ring, right, y + 15 + disc.ring, 0xf0f0f0)
      fill(left, y + disc.top, right, y + disc.top + disc.rows.length - 1, colour)
      // The discs again over the band's square ends.
      disc.rows.forEach(([l, r], i) => {
        const row = y + disc.top + i
        if (lane === from.lane) fill(left + l, row, left, row, colour)
        if (lane === to.lane) fill(right, row, right + r, row, colour)
      })
      if (lane === from.lane && thing.char === '7') {
        fill(left - 9, y + 7, left + BALLOON_BAND - 1, y + 24, 0xf0c060)
        if (thing.hits != null) write(left - 3, y + 13, String(thing.hits), 0)
      }
    }
  }
  for (const { lane, x, number } of lines) write(x + 3, top(lane) - 6, String(number), 0)
  write(FIRST_LINE + 2, FIRST_LANE - 12, `BPM${chart.bpm}`, 0x0000ff)
  chart.measures.forEach((measure, m) => {
    for (const command of measure.commands) {
      const { lane, x } = place(m, command.noteIndex)
      const value = command.text.split(' ')[1]
      if (command.text.startsWith('#BPMCHANGE')) write(x + 2, top(lane) - 12, `BPM${value}`, 0x0000ff)
      if (command.text.startsWith('#SCROLL')) write(x + 2, top(lane) - 18, `HS${value}`, 0xff0000)
    }
  })
  return { width, height, rgba }
}

/** A PNG of one filter type per row in turn, so that every filter is read. `rows` are the packed bytes of each row. */
export function encodePng(width: number, height: number, colourType: number, depth: number, rows: readonly Uint8Array[], palette?: Uint8Array): Uint8Array {
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[colourType] ?? 0
  const bpp = Math.max(1, (channels * depth) >> 3)
  const stride = Math.ceil((width * channels * depth) / 8)
  const raw = new Uint8Array((stride + 1) * height)
  for (let y = 0; y < height; y++) {
    const filter = y % 5
    raw[y * (stride + 1)] = filter
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? rows[y][i - bpp] : 0
      const b = y > 0 ? rows[y - 1][i] : 0
      const c = y > 0 && i >= bpp ? rows[y - 1][i - bpp] : 0
      const p = a + b - c
      const [pa, pb, pc] = [Math.abs(p - a), Math.abs(p - b), Math.abs(p - c)]
      const paeth = pa <= pb && pa <= pc ? a : pb <= pc ? b : c
      raw[y * (stride + 1) + 1 + i] = rows[y][i] - [0, a, b, (a + b) >> 1, paeth][filter]
    }
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header[8] = depth
  header[9] = colourType
  const data = deflateSync(raw)
  // The checksums are left empty: the reader does not look at them.
  const chunk = (type: string, body: Uint8Array) => {
    const length = Buffer.alloc(4)
    length.writeUInt32BE(body.length)
    return Buffer.concat([length, Buffer.from(type, 'ascii'), body, Buffer.alloc(4)])
  }
  return new Uint8Array(
    Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      chunk('IHDR', header),
      ...(palette ? [chunk('PLTE', palette)] : []),
      // In two pieces, as large images are.
      chunk('IDAT', data.subarray(0, data.length >> 1)),
      chunk('IDAT', data.subarray(data.length >> 1)),
      chunk('IEND', new Uint8Array()),
    ]),
  )
}

export function pictureToPng({ width, height, rgba }: Picture): Uint8Array {
  return encodePng(
    width,
    height,
    6,
    8,
    Array.from({ length: height }, (_, y) => rgba.subarray(y * width * 4, (y + 1) * width * 4)),
  )
}

/** Random charts in the decoder's own form (the same for the same seed), some of them drawn too dense to read. */
export function randomChart(seed: number): { chart: Drawn; lanes: number[] } {
  let state = seed * 2654435761 + 1
  const next = (below: number) => {
    state = (Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) + 0x9e3779b9) | 0
    return ((state >>> 8) % 1_000_003) % below
  }
  const measures: (Omit<DecodedMeasure, 'number' | 'commands'> & { commands: DecodedCommand[] })[] = []
  const balloonHits: number[] = []
  let open = ''
  // Pixels since the last thing drawn, and what it was.
  let since = 100
  let before = 0
  let last = '0'
  let gogo = false
  let scroll = 1
  const count = 8 + next(14)
  for (let m = 0; m < count; m++) {
    const beats = [4, 4, 4, 3, 2, 4.5, 6][next(7)]
    const divisions = [4, 8, 12, 16, 24, 32, 48][next(seed % 3 === 0 ? 7 : 4)]
    const step = (beats * 48) / divisions
    const notes = Array.from({ length: divisions }, (_, i) => {
      since += before
      before = step
      const put = (char: string) => {
        since = 0
        last = char
        return char
      }
      // A band of its own needs room for its ends (and a balloon for its head).
      if (open) {
        // Not where a row's edge would leave only its last pixels, on either side.
        const away = i * step >= 24 && i * step <= beats * 48 - 24
        if (!(away && since > (open === '7' ? 30 : 24) && (m === count - 1 || next(3) === 0))) return '0'
        open = ''
        return put('8')
      }
      // Under the ring of a big note, of a long note's end, a note close by would not show at all.
      if (next(5) < 3 || since < ('348'.includes(last) ? 12 : 5)) return '0'
      const char = next(12) === 0 && m < count - 1 && i * step <= beats * 48 - 24 ? '567'[next(3)] : '112212341212'[next(12)]
      if (char < '5') return put(char)
      if (since < (char === '7' ? 24 : 12)) return '0'
      if (char === '7') {
        balloonHits.push(1 + next(120))
      }
      open = char
      return put(char)
    }).join('')
    const commands: DecodedCommand[] = []
    if (next(6) === 0) {
      scroll = scroll === 1 ? 1.32 : 1
      commands.push({ noteIndex: 0, text: `#SCROLL ${scroll}` })
    }
    if (m > 0 && next(8) === 0) commands.push({ noteIndex: 0, text: `#BPMCHANGE ${100 + m}.5` })
    if (next(5) === 0) {
      gogo = !gogo
      commands.push({ noteIndex: next(2) * (divisions / 2), text: gogo ? '#GOGOSTART' : '#GOGOEND' })
    }
    measures.push({ beats, notes, commands })
  }
  const lanes: number[] = []
  for (let left = count; left > 0; left -= lanes[lanes.length - 1]) lanes.push(left < 6 ? left : 2 + next(3))
  // The line of a measure inside a row, sometimes not drawn: of one whose number starts as
  // another's does, which is what places it.
  let first = 0
  for (const lane of lanes) {
    if (lane > 2 && first >= 9 && first < 17 && next(2) === 0) {
      measures[first + 1].commands = [...measures[first + 1].commands, { noteIndex: 0, text: '#BARLINEOFF' }]
      measures[first + 2].commands = [...measures[first + 2].commands, { noteIndex: 0, text: '#BARLINEON' }]
    }
    first += lane
  }
  return { chart: { bpm: 120 + (seed % 7), measures, balloonHits }, lanes }
}
