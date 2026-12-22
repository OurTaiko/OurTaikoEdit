// Reads a rendered chart image back into measures of note characters and commands.
//
// The image is exact: every colour and every pixel position is the renderer's, so nothing here
// is a threshold on how alike two colours are. What is read:
//
// - The layout: lanes (their black borders), measure lines, the beat lines that give the scale,
//   measure numbers and the BPM and HS labels in a 5-pixel bitmap font, go-go time as a pink band.
// - What is on a lane, from its shapes. A note is a disc of its colour, small or big, inside a
//   ring; a drumroll is a small or a big disc at its start, another at its end, and the band
//   between them; a balloon is its numbered head and a band. They are drawn from the last to
//   the first, so that what is played earlier lies on top: the right side of everything shows,
//   and the left side may be under the ring of what comes before. So everything is found by its
//   right end on the lane's centre line, and a note is the size whose whole shape, less what the
//   things before it hide, is what the pixels show. A drumroll starts where its rows that
//   nothing hides say it does.
// - Each measure then gets the coarsest equally spaced positions whose rounded pixel offsets hold
//   everything drawn in it.
//
// Whatever cannot be told is refused with a reason rather than put in the nearest place.
//
// The port of the old app's ChartImage mod (C#). The layout, the labels and the grid follow
// TJAAnalyzer's offline-analysis/chart-image-decoder.ts (MIT, © 2026 jackq); see PROVENANCE.md.

import { t } from '@/i18n'
import { DecodeError } from './errors'
import { glyph, GLYPH_HEIGHT } from './font'
import type { Pixels } from './png'

/** A command written before `notes[noteIndex]` of its measure (rests count). */
export type DecodedCommand = { noteIndex: number; text: string }

/**
 * One measure of the image as the characters of a chart's measure: `number` is its label in the
 * image (from 1), `beats` its length in quarter notes, `notes` its characters in time order with
 * rests and the ends of long notes. A measure that could not be read is written empty, with
 * `unread` saying why; its `beats` are then the measure before's.
 */
export type DecodedMeasure = { number: number; beats: number; notes: string; commands: readonly DecodedCommand[]; unread?: string }

export type DecodedChart = { bpm: number; measures: readonly DecodedMeasure[]; balloonHits: readonly (number | null)[]; pixelsPerBeat: number }

const BORDER = 0x000000
const WHITE = 0xffffff
const BEAT_LINE = 0xbfbfbf
const GOGO = 0xffc0c0
const DRUMROLL_FILL = [0xffef43]
const BALLOON_FILL = [0xffbf43]
const DON_FILL = [0xff4242, 0xff4343]
const KA_FILL = [0x43c8ff]

/** Where the bands of labels are, from the lane's top. */
const BAND_SCROLL = -18
const BAND_BPM = -12
const BAND_MEASURE_NUMBER = -6
/** A label starts this many pixels right of the position it is for. */
const LABEL_INSET = 2
/** The widest gap between two glyphs of one label. */
const LABEL_GLYPH_GAP = 6
/** How far right of a measure line its number is looked for. */
const MEASURE_NUMBER_SCAN_WIDTH = 30
/** How many pixels wide a measure line is. */
const LINE_WIDTH = 2
/** The band of a drumroll or balloon is at least this long on the centre line. */
const MIN_BODY_RUN = 9
/** Positions closer than this many pixels are not told apart. */
const MIN_SUBDIVISION_PIXELS = 2

type LongKind = 'drumroll' | 'drumrollBig' | 'balloon'
type Lane = { index: number; yMin: number; xMin: number; xMax: number }

/**
 * A disc of flat colour as the renderer draws it: `top` is its first row from the lane's top,
 * `rows` the columns of each row that have the colour itself (the edge is smoothed and so is left
 * out), counted from the disc's position: the left of its two middle columns. `ring` is how far
 * from the centre the ring around it hides what lies under it.
 */
type Disc = { rows: readonly (readonly [number, number])[]; top: number; ring: number; reach: number }

function disc(rows: readonly (readonly [number, number])[], top: number, ring: number): Disc {
  return { rows, top, ring, reach: Math.max(...rows.map((row) => row[1])) }
}

const SMALL = disc(
  [
    [0, 2],
    [-2, 3],
    [-3, 4],
    [-4, 5],
    [-4, 6],
    [-5, 6],
    [-5, 6],
    [-5, 6],
    [-4, 5],
    [-3, 4],
    [-2, 3],
    [-1, 2],
  ],
  10,
  9,
)
const BIG = disc(
  [
    [0, 2],
    [-3, 4],
    [-4, 5],
    [-5, 6],
    [-6, 7],
    [-6, 7],
    [-7, 8],
    [-7, 8],
    [-7, 8],
    [-7, 8],
    [-6, 7],
    [-6, 7],
    [-5, 6],
    [-4, 5],
    [-3, 4],
    [-1, 2],
  ],
  8,
  12,
)

/** Discs are centred on this row boundary of the lane, and half a column right of their position. */
const CENTRE_ROW = 16
/** The smoothed edge of a ring: a pixel this far outside it is certainly not under it. */
const RING_EDGE = 0.75

/** What hides the things after it: the ring of a note, or of a long note's end. */
type Cover = { x: number; radius: number }

const coverOf = (shape: Disc, position: number): Cover => ({ x: position + 1, radius: shape.ring })

/** Whether none of the covers reaches the pixel. */
function clear(lane: Lane, x: number, y: number, covers: readonly Cover[]): boolean {
  const dy = y + 0.5 - (lane.yMin + CENTRE_ROW)
  return covers.every((cover) => {
    const dx = x + 0.5 - cover.x
    const limit = cover.radius + RING_EDGE
    return dx * dx + dy * dy >= limit * limit
  })
}

type ShortNote = { char: string; big: boolean; x: number }

/**
 * One drawn band of a drumroll or balloon. A band that reaches a lane's edge is only part of a
 * long note: the rest is on the next lane, and the pieces are put together again. The start is
 * read from the piece that has it and the end from the piece that finishes the note.
 */
type LongNote = {
  kind: LongKind
  /** The band on the lane's centre line. */
  xMin: number
  xMax: number
  /** The band reaches the left edge: it continues a note from the lane above. */
  continuesLeft: boolean
  /** The band reaches the right edge: it goes on into the lane below. */
  continuesRight: boolean
  /** Where the note starts, when the pixels say so. */
  startX: number | null
  /** If the pixels leave more than one possible start, the grid places it within this range. */
  startMin: number
  startMax: number
  hitCount: number | null
}

const discOf = (note: LongNote): Disc => (note.kind === 'drumrollBig' ? BIG : SMALL)
const headX = (note: LongNote): number => note.startX ?? note.startMax
/** The band ends in a disc whose right end is the band's. */
const endCover = (note: LongNote): Cover => coverOf(discOf(note), note.xMax - discOf(note).reach)

type Label = { isBpm: boolean; value: number; x: number }
type Span = { xMin: number; xMax: number }

type RawMeasure = {
  number: number
  lane: Lane
  xMin: number
  /** Null for the last of a lane, until the lanes' padding is known. */
  xMax: number | null
  /** Whether its line is drawn; one that is not is under #BARLINEOFF. */
  lineDrawn: boolean
  shortNotes: ShortNote[]
  longNotes: LongNote[]
  labels: Label[]
  gogoSpans: Span[]
  /** Where drumrolls and balloons end, in pixels from xMin. */
  longNoteEndOffsets: number[]
}

type RawLane = {
  lane: Lane
  measureLineXs: number[]
  /** The lines placed from a measure number, not drawn: those measures are under #BARLINEOFF. */
  undrawnLineXs: Set<number>
  measureNumbers: (number | null)[]
  firstMeasureNumber: number
  trailingPadding: number
  shortNotes: ShortNote[]
  longNotes: LongNote[]
  labels: Label[]
  gogoSpans: Span[]
}

/** Sorted values in runs: a new run where the step is more than `maxGap`. */
function cluster(values: Iterable<number>, maxGap: number): number[][] {
  const groups: number[][] = []
  for (const value of values) {
    const last = groups.at(-1)
    if (last && value - last[last.length - 1] <= maxGap) last.push(value)
    else groups.push([value])
  }
  return groups
}

const runStarts = (values: Iterable<number>): number[] => cluster(values, 1).map((run) => run[0])

function* columnsOf(xMin: number, xMax: number, has: (x: number) => boolean): Generator<number> {
  for (let x = xMin; x <= xMax; x++) if (has(x)) yield x
}

function findLanes(pixels: Pixels): Lane[] {
  const borderYs: number[] = []
  for (let y = 0; y < pixels.height; y++) {
    let black = 0
    for (let x = 0; x < pixels.width; x++) if (pixels.is(x, y, BORDER)) black++
    if (black > pixels.width / 4) borderYs.push(y)
  }
  const laneBorderYs = runStarts(borderYs)
  const lanes: Lane[] = []
  for (let i = 0; i + 1 < laneBorderYs.length; i += 2) {
    const yMin = laneBorderYs[i]
    const columns = [...columnsOf(0, pixels.width - 1, (x) => pixels.is(x, yMin, BORDER))]
    lanes.push({ index: lanes.length, yMin, xMin: columns[0], xMax: columns[columns.length - 1] })
  }
  if (lanes.length === 0) throw new DecodeError('ChartImageNoLanes')
  return lanes
}

/** Measure lines are drawn above the lane too, where no note covers them. */
function findMeasureLines(pixels: Pixels, lane: Lane): number[] {
  return runStarts(
    columnsOf(lane.xMin, lane.xMax, (x) => {
      let white = 0
      for (let y = lane.yMin - 8; y < lane.yMin; y++) if (pixels.is(x, y, WHITE)) white++
      return white >= 6
    }),
  )
}

// A measure under #BARLINEOFF has no line drawn but is still numbered. A number with no line
// before it stands for one, as far before its first digit as the drawn lines' numbers starting
// with that digit are, over the whole image (digits differ in how far in from the left they start).
function measureLabels(pixels: Pixels, lane: Lane): { x: number; first: string }[] {
  const runs = readGlyphRuns(lane.yMin + BAND_MEASURE_NUMBER, lane.xMin, lane.xMax, (x, y) => pixels.isDark(x, y))
  return cluster(
    runs.map((run) => run.xMin),
    LABEL_GLYPH_GAP,
  ).flatMap((group) => {
    const run = runs.find((each) => each.xMin === group[0])
    const first = run && glyph(run.rows)
    return first ? [{ x: group[0], first }] : []
  })
}

const lineBefore = (lineXs: readonly number[], x: number): number | undefined => lineXs.findLast((line) => line < x && x - line <= MEASURE_NUMBER_SCAN_WIDTH)

function measureLabelGaps(pixels: Pixels, lanes: readonly Lane[]): Map<string, number> {
  const counts = new Map<string, Map<number, number>>()
  for (const lane of lanes) {
    const lineXs = findMeasureLines(pixels, lane)
    for (const { x, first } of measureLabels(pixels, lane)) {
      const line = lineBefore(lineXs, x)
      if (line === undefined) continue
      const gaps = counts.get(first) ?? new Map<number, number>()
      counts.set(first, gaps.set(x - line, (gaps.get(x - line) ?? 0) + 1))
    }
  }
  return new Map([...counts].map(([first, gaps]) => [first, mostCommon(gaps)]))
}

/** The key counted most often, the first of those that tie. */
function mostCommon(counts: ReadonlyMap<number, number>): number {
  return [...counts].reduce((best, each) => (each[1] > best[1] ? each : best))[0]
}

function addUndrawnMeasureLines(pixels: Pixels, lane: Lane, lineXs: number[], gaps: ReadonlyMap<string, number>): number[] {
  if (lineXs.length === 0) return lineXs
  const added = measureLabels(pixels, lane).flatMap(({ x, first }) => {
    const gap = gaps.get(first)
    return gap !== undefined && lineBefore(lineXs, x) === undefined && x - gap > lineXs[0] ? [x - gap] : []
  })
  return added.length === 0 ? lineXs : [...new Set([...lineXs, ...added])].sort((a, b) => a - b)
}

type GlyphRun = { xMin: number; xMax: number; rows: string[] }

function readGlyphRuns(yTop: number, xFrom: number, xTo: number, matches: (x: number, y: number) => boolean): GlyphRun[] {
  const rows = Array.from({ length: GLYPH_HEIGHT }, (_, r) => yTop + r)
  return cluster(
    columnsOf(xFrom, xTo, (x) => rows.some((y) => matches(x, y))),
    1,
  ).map((group) => ({ xMin: group[0], xMax: group[group.length - 1], rows: rows.map((y) => group.map((x) => (matches(x, y) ? '#' : '.')).join('')) }))
}

function readText(runs: readonly GlyphRun[], lane: Lane): string {
  return runs
    .map((run) => {
      const char = glyph(run.rows)
      if (char === null) throw new DecodeError('ChartImageGlyph', lane.index + 1, run.xMin)
      return char
    })
    .join('')
}

function wholeNumber(text: string): number | null {
  if (!/^\d+$/.test(text)) return null
  const value = Number(text)
  return value <= 0x7fffffff ? value : null
}

function readMeasureNumber(pixels: Pixels, lane: Lane, tick: number): number | null {
  const runs = readGlyphRuns(lane.yMin + BAND_MEASURE_NUMBER, tick + 1, tick + MEASURE_NUMBER_SCAN_WIDTH, (x, y) => pixels.isDark(x, y))
  if (runs.length === 0) return null
  const text = readText(runs, lane)
  const value = wholeNumber(text)
  if (value === null) throw new DecodeError('ChartImageMeasureNumber', lane.index + 1, text)
  return value
}

function readLabels(pixels: Pixels, lane: Lane): Label[] {
  const labels: Label[] = []
  const bands = [
    { isBpm: false, y: lane.yMin + BAND_SCROLL, prefix: 'HS', test: (x: number, y: number) => pixels.isRedText(x, y) },
    { isBpm: true, y: lane.yMin + BAND_BPM, prefix: 'BPM', test: (x: number, y: number) => pixels.isBlueText(x, y) },
  ]
  for (const { isBpm, y, prefix, test } of bands) {
    const runs = readGlyphRuns(y, lane.xMin, lane.xMax, test)
    let cursor = 0
    for (const group of cluster(
      runs.map((run) => run.xMin),
      LABEL_GLYPH_GAP + 4,
    )) {
      const glyphs = runs.slice(cursor, cursor + group.length)
      cursor += group.length
      const text = readText(glyphs, lane)
      const written = text.startsWith(prefix) ? text.slice(prefix.length) : ''
      // Two labels drawn over each other read as neither.
      if (!/^(\d+\.?\d*|\.\d+)$/.test(written)) throw new DecodeError('ChartImageLabel', lane.index + 1, glyphs[0].xMin, text)
      labels.push({ isBpm, value: Number(written), x: glyphs[0].xMin - LABEL_INSET })
    }
  }
  return labels
}

/** Go-go time is a pink band in the strip above the lane. */
function findGogoSpans(pixels: Pixels, lane: Lane): Span[] {
  const columns = columnsOf(lane.xMin, lane.xMax, (x) => {
    for (let y = lane.yMin + BAND_SCROLL; y < lane.yMin; y++) if (pixels.is(x, y, GOGO)) return true
    return false
  })
  // Measure lines are drawn over the band: their width is bridged.
  return cluster(columns, 3).map((group) => ({ xMin: group[0], xMax: group[group.length - 1] }))
}

type ColourRun = Span & { colours: readonly number[] }

function scanRuns(pixels: Pixels, y: number, xMin: number, xMax: number, colours: readonly number[]): ColourRun[] {
  return cluster(
    columnsOf(xMin, xMax, (x) => pixels.isAny(x, y, colours)),
    1,
  ).map((group) => ({ xMin: group[0], xMax: group[group.length - 1], colours }))
}

function fillHeight(pixels: Pixels, lane: Lane, x: number, colours: readonly number[]): number {
  let count = 0
  for (let y = lane.yMin + 2; y < lane.yMin + 30; y++) if (pixels.isAny(x, y, colours)) count++
  return count
}

/**
 * Whether the pixels are a note of this size at this position: every pixel of its disc that
 * nothing before it hides has its colour, and no such pixel next to the disc has (there the note's
 * own ring is). At least one pixel of it has to show.
 */
function isNote(pixels: Pixels, lane: Lane, shape: Disc, position: number, colours: readonly number[], covers: readonly Cover[]): boolean {
  let shown = 0
  for (let i = -1; i <= shape.rows.length; i++) {
    const y = lane.yMin + shape.top + i
    // The rows over and under the disc are looked at across the disc's first and last row.
    const inDisc = i >= 0 && i < shape.rows.length
    let [left, right] = shape.rows[Math.min(Math.max(i, 0), shape.rows.length - 1)]
    // The top of a big note can have one extra pixel on the left.
    const extra = position + left - 1
    if (shape === BIG && i === 0 && clear(lane, extra, y, covers) && pixels.isAny(extra, y, colours)) left--
    const margin = inDisc ? 1 : 0
    for (let x = position + left - margin; x <= position + right + margin; x++) {
      if (!clear(lane, x, y, covers)) continue
      const inside = inDisc && x >= position + left && x <= position + right
      if (pixels.isAny(x, y, colours) !== inside) return false
      if (inside) shown++
    }
  }
  return shown > 0
}

/**
 * The notes of a lane, from the first to the last. Each stretch of a note colour on the centre
 * line ends at a note's right end, which nothing hides, so the note is at one of two places, as a
 * small one or a big one; it is the one whose shape the pixels show, given the notes before it and
 * the ends of the long notes.
 */
function findShortNotes(pixels: Pixels, lane: Lane, longNotes: readonly LongNote[]): ShortNote[] {
  const y = lane.yMin + CENTRE_ROW - 1
  const runs = [DON_FILL, KA_FILL].flatMap((colours) => scanRuns(pixels, y, lane.xMin, lane.xMax, colours)).sort((a, b) => a.xMax - b.xMax)
  const notes: ShortNote[] = []
  const covers: Cover[] = []
  const ends = longNotes.filter((note) => !note.continuesRight).sort((a, b) => a.xMax - b.xMax)
  let ended = 0
  for (const run of runs) {
    while (ended < ends.length && ends[ended].xMax < run.xMax) covers.push(endCover(ends[ended++]))
    const small = isNote(pixels, lane, SMALL, run.xMax - SMALL.reach, run.colours, covers)
    const big = isNote(pixels, lane, BIG, run.xMax - BIG.reach, run.colours, covers)
    // Both: so little of it shows that either would look like this. Neither: not a note.
    if (small === big) throw new DecodeError(small ? 'ChartImageNoteClipped' : 'ChartImageNoteShape', lane.index + 1, run.xMax)
    const shape = small ? SMALL : BIG
    const x = run.xMax - shape.reach
    notes.push({ char: run.colours === DON_FILL ? (big ? '3' : '1') : big ? '4' : '2', big, x })
    covers.push(coverOf(shape, x))
  }
  return notes
}

/**
 * The bands of the long notes of a lane, on its centre line: where each is, whether it is cut by
 * the lane's edges, and its kind (a big drumroll's band is taller).
 */
function findLongNotes(pixels: Pixels, lane: Lane, xContentMin: number, xContentMax: number): LongNote[] {
  const y = lane.yMin + CENTRE_ROW - 1
  const results: LongNote[] = []
  for (const colours of [DRUMROLL_FILL, BALLOON_FILL])
    for (const run of scanRuns(pixels, y, lane.xMin, lane.xMax, colours)) {
      if (run.xMax - run.xMin + 1 < MIN_BODY_RUN) continue
      const bodyHeight = fillHeight(pixels, lane, Math.round((run.xMin + run.xMax) / 2), colours)
      results.push({
        kind: colours === BALLOON_FILL ? 'balloon' : bodyHeight > SMALL.rows.length + 2 ? 'drumrollBig' : 'drumroll',
        xMin: run.xMin,
        xMax: run.xMax,
        continuesLeft: run.xMin >= xContentMin && run.xMin <= xContentMin + 1,
        continuesRight: run.xMax >= xContentMax - 1,
        startX: null,
        startMin: 0,
        startMax: 0,
        hitCount: null,
      })
    }
  return results.sort((a, b) => a.xMin - b.xMin)
}

/**
 * Where the long notes of a lane start. A balloon's band starts a fixed way after its numbered
 * head. A drumroll starts with a disc like a note's: in each of its rows the colour begins where
 * the disc does, unless the ring of something before it hides that. So every row whose first pixel
 * has nothing reaching the pixel before it constrains the start; the other rows only give an upper
 * bound. The grid resolves any remaining ambiguity.
 */
function findLongNoteStarts(pixels: Pixels, lane: Lane, longNotes: readonly LongNote[], notes: readonly ShortNote[]): void {
  for (const note of longNotes) {
    if (note.continuesLeft) continue
    if (note.kind === 'balloon') {
      note.startX = note.xMin + INSETS.balloon.start
      note.hitCount = readBalloonHitCount(pixels, lane, note.xMin)
      continue
    }
    const before = notes.filter((each) => each.x < note.xMin)
    const covers = [
      ...before.map((each) => coverOf(each.big ? BIG : SMALL, each.x)),
      ...longNotes.filter((each) => !each.continuesRight && each.xMax < note.xMin).map(endCover),
    ]
    const shape = discOf(note)
    const middle = Math.floor((note.xMin + note.xMax) / 2)
    let min = -Infinity
    let max = Infinity
    for (let i = 0; i < shape.rows.length; i++) {
      const y = lane.yMin + shape.top + i
      let x = middle
      if (!pixels.isAny(x, y, DRUMROLL_FILL)) continue
      while (pixels.isAny(x - 1, y, DRUMROLL_FILL)) x--
      const first = x - shape.rows[i][0]
      // The top row of a big roll has two rasterizations, one pixel apart.
      max = Math.min(max, note.kind === 'drumrollBig' && i === 0 ? first + 1 : first)
      if (clear(lane, x - 1, y, covers)) min = Math.max(min, first)
    }
    if (max === Infinity || min > max) throw new DecodeError('ChartImageHeadShape', lane.index + 1, note.xMin)
    note.startX = min === max ? min : null
    note.startMin = Math.max(min, ...before.map((each) => each.x + 1))
    note.startMax = max
  }
}

/**
 * The number on a balloon's head, or null when it does not read: the balloon is still written,
 * with its place in BALLOON: left empty for the chart's own warning to point at.
 */
function readBalloonHitCount(pixels: Pixels, lane: Lane, xBodyStart: number): number | null {
  const digits = readGlyphRuns(lane.yMin + 13, Math.max(lane.xMin, xBodyStart - 30), xBodyStart, (x, y) => pixels.isDark(x, y)).filter((run) => run.xMax - run.xMin >= 2)
  const hits = wholeNumber(digits.map((run) => glyph(run.rows) ?? '?').join(''))
  return hits !== null && hits > 0 ? hits : null
}

function readLane(pixels: Pixels, lane: Lane, previousTrailingPadding: number, labelGaps: ReadonlyMap<string, number>): RawLane {
  const drawnXs = findMeasureLines(pixels, lane)
  const lineXs = addUndrawnMeasureLines(pixels, lane, drawnXs, labelGaps)
  if (lineXs.length === 0) throw new DecodeError('ChartImageNoMeasureLines', lane.index + 1)
  const trailingPadding = lane.xMax - lineXs[lineXs.length - 1]
  const numbers = lineXs.map((x) => readMeasureNumber(pixels, lane, x))
  const first = numbers[0]
  if (first === null) throw new DecodeError('ChartImageMeasureUnlabelled', lane.index + 1)
  numbers.forEach((value, i) => {
    if (value !== null && value !== first + i) throw new DecodeError('ChartImageMeasureLabel', lane.index + 1, first + i, value)
  })
  // The bands of the long notes first: their ends hide the notes after them. Then the notes, and
  // with the notes, what hides the long notes' starts.
  const longNotes = findLongNotes(pixels, lane, lineXs[0], lane.xMax - Math.min(previousTrailingPadding, trailingPadding))
  const shortNotes = findShortNotes(pixels, lane, longNotes)
  findLongNoteStarts(pixels, lane, longNotes, shortNotes)
  return {
    lane,
    measureLineXs: lineXs,
    undrawnLineXs: new Set(lineXs.filter((x) => !drawnXs.includes(x))),
    measureNumbers: numbers,
    firstMeasureNumber: first,
    trailingPadding,
    shortNotes,
    longNotes,
    labels: readLabels(pixels, lane),
    gogoSpans: findGogoSpans(pixels, lane),
  }
}

/** Checks the body coming in from the lane above against this lane's, and gives the body that goes on below. */
function validateLongNoteContinuation(rawLane: RawLane, continued: LongNote | null): LongNote | null {
  const incoming = rawLane.longNotes.filter((note) => note.continuesLeft)
  const outgoing = rawLane.longNotes.filter((note) => note.continuesRight)
  if (incoming.length > 1 || outgoing.length > 1 || incoming[0]?.kind !== continued?.kind) throw new DecodeError('ChartImageWrap', rawLane.lane.index + 1)
  return outgoing[0] ?? null
}

/** Ends are filed under the measure they are drawn in, which can be on a later lane than the head. */
function collectLongNoteEnds(rawLane: RawLane, endOffsetsByMeasure: Map<number, number[]>): void {
  for (const note of rawLane.longNotes) {
    if (note.continuesRight) continue
    const xEnd = note.xMax + INSETS[note.kind].end
    const index = rawLane.measureLineXs.findLastIndex((x) => x <= xEnd)
    if (index < 0) throw new DecodeError('ChartImageWrap', rawLane.lane.index + 1)
    const number = rawLane.firstMeasureNumber + index
    const ends = endOffsetsByMeasure.get(number) ?? []
    ends.push(xEnd - rawLane.measureLineXs[index])
    endOffsetsByMeasure.set(number, ends)
  }
}

function splitLaneMeasures(rawLane: RawLane): RawMeasure[] {
  return rawLane.measureLineXs.flatMap((xMin, i) => {
    const number = rawLane.measureNumbers[i]
    if (number === null) return []
    const xMax = rawLane.measureLineXs[i + 1] ?? null
    const xEnd = xMax ?? rawLane.lane.xMax
    const within = (x: number) => x >= xMin && x < xEnd
    return [
      {
        number,
        lane: rawLane.lane,
        xMin,
        xMax,
        lineDrawn: !rawLane.undrawnLineXs.has(xMin),
        shortNotes: rawLane.shortNotes.filter((note) => within(note.x)),
        // Only the piece with the head starts a note in this measure.
        longNotes: rawLane.longNotes.filter((note) => !note.continuesLeft && within(headX(note))),
        labels: rawLane.labels.filter((label) => within(label.x)),
        gogoSpans: rawLane.gogoSpans
          // A band that starts with the measure shows only from past the line, which is drawn over it.
          .map((span) => ({ xMin: span.xMin <= xMin + LINE_WIDTH ? xMin : span.xMin, xMax: Math.min(span.xMax, xEnd - 1) }))
          .filter((span) => span.xMin <= span.xMax),
        longNoteEndOffsets: [],
      },
    ]
  })
}

/**
 * Every lane leaves the same room after its last measure line. Only the last lane differs: its
 * last measure has no closing line to leave room after.
 */
function validateLanePaddings(paddings: readonly number[]): number {
  const padding = Math.min(...paddings)
  if (paddings.slice(0, -1).some((each) => each !== padding)) throw new DecodeError('ChartImageLayout')
  return padding
}

function collectMeasures(pixels: Pixels, lanes: readonly Lane[]): RawMeasure[] {
  const paddings: number[] = []
  const measures: RawMeasure[] = []
  const endOffsetsByMeasure = new Map<number, number[]>()
  let continued: LongNote | null = null
  const labelGaps = measureLabelGaps(pixels, lanes)
  for (const lane of lanes) {
    const rawLane = readLane(pixels, lane, Math.min(...paddings), labelGaps)
    paddings.push(rawLane.trailingPadding)
    continued = validateLongNoteContinuation(rawLane, continued)
    collectLongNoteEnds(rawLane, endOffsetsByMeasure)
    measures.push(...splitLaneMeasures(rawLane))
  }
  if (continued) throw new DecodeError('ChartImageWrap', lanes.length)
  const padding = validateLanePaddings(paddings)

  for (const measure of measures) {
    measure.xMax ??= measure.lane.xMax - padding
    measure.longNoteEndOffsets = endOffsetsByMeasure.get(measure.number) ?? []
  }
  // An end filed under a measure that is not there goes with it; the measure is written empty
  // (decode), and the chart warns about the roll left open.
  measures.sort((a, b) => a.number - b.number)
  if (measures.some((measure, i) => i > 0 && measure.number === measures[i - 1].number)) throw new DecodeError('ChartImageLayout')
  if (measures.length > 0 && measures[0].number < 1) throw new DecodeError('ChartImageLayout')
  return measures
}

/** Beat lines are the brightest lines drawn inside the lane. */
function findPixelsPerBeat(pixels: Pixels, lanes: readonly Lane[]): number {
  const counts = new Map<number, number>()
  for (const lane of lanes) {
    const lines = runStarts(columnsOf(lane.xMin, lane.xMax, (x) => pixels.is(x, lane.yMin + 15, BEAT_LINE)))
    for (let i = 1; i < lines.length; i++) counts.set(lines[i] - lines[i - 1], (counts.get(lines[i] - lines[i - 1]) ?? 0) + 1)
  }
  if (counts.size === 0) throw new DecodeError('ChartImageNoBeatLines')
  return mostCommon(counts)
}

export function subdivisionOffsets(width: number, subdivisions: number): number[] {
  return Array.from({ length: subdivisions }, (_, i) => Math.round((i * width) / subdivisions))
}

export type SubdivisionFit = { subdivisions: number; noteIndexByPixelOffset: ReadonlyMap<number, number> }

/**
 * The coarsest grid that, rounded the way the renderer rounds, has every offset on it; null when
 * none down to MIN_SUBDIVISION_PIXELS has.
 */
export function fitSubdivisions(offsets: readonly number[], width: number): SubdivisionFit | null {
  for (let subdivisions = 1; width / subdivisions >= MIN_SUBDIVISION_PIXELS; subdivisions++) {
    const noteIndexByPixelOffset = new Map(subdivisionOffsets(width, subdivisions).map((offset, i) => [offset, i]))
    if (offsets.every((offset) => noteIndexByPixelOffset.has(offset))) return { subdivisions, noteIndexByPixelOffset }
  }
  return null
}

// Pixels between a band's ends on the centre line and the positions a long note stands for: where
// a balloon starts, counted from the band after its numbered head, and where each kind ends.
// (Where a drumroll starts is read from its shape.) Each is checked against the fitted grid, so a
// change in the renderer is a refusal, not notes quietly moved.
const INSETS = {
  drumroll: { end: -1 },
  drumrollBig: { end: -4 },
  balloon: { start: -13, end: -1 },
} as const satisfies Record<LongKind, { start?: number; end: number }>

const LONG_CHARS: Record<LongKind, string> = { drumroll: '5', drumrollBig: '6', balloon: '7' }

function beatsOf(width: number, pixelsPerBeat: number, number: number): number {
  const halves = (width / pixelsPerBeat) * 2
  if (Math.abs(halves - Math.round(halves)) > 1e-9) throw new DecodeError('ChartImageMeasureWidth', number, width)
  return Math.round(halves) / 2
}

/** A count of quarter notes as a time signature, reduced no further than quarters. */
export function timeSignature(beats: number): string {
  let numerator = Math.round(beats * 2)
  let denominator = 8
  while (denominator > 4 && numerator % 2 === 0) {
    numerator /= 2
    denominator /= 2
  }
  return `${numerator}/${denominator}`
}

/** The pink band as changes from the state so far. */
function gogoTransitions(measure: RawMeasure, xMax: number, wasOn: boolean): { offset: number; on: boolean }[] {
  const transitions: { offset: number; on: boolean }[] = []
  let on = wasOn
  let cursor = measure.xMin
  for (const span of [...measure.gogoSpans].sort((a, b) => a.xMin - b.xMin)) {
    if (on && span.xMin > cursor) {
      transitions.push({ offset: cursor - measure.xMin, on: false })
      on = false
    }
    if (!on) {
      transitions.push({ offset: span.xMin - measure.xMin, on: true })
      on = true
    }
    cursor = span.xMax + 1
  }
  if (on && cursor < xMax) transitions.push({ offset: cursor - measure.xMin, on: false })
  return transitions
}

type ChartState = {
  bpm: number | null
  initialBpm: number | null
  scroll: number
  gogoOn: boolean
  barlineOn: boolean
  balloonHits: readonly (number | null)[]
}

/** The measure, and the state after it (`state` itself is left alone, so a measure that fails changes nothing). */
function assembleMeasure(measure: RawMeasure, pixelsPerBeat: number, state: ChartState): { measure: DecodedMeasure; state: ChartState } {
  const next = { ...state, balloonHits: [...state.balloonHits] }
  const xMax = measure.xMax ?? measure.lane.xMax
  const width = xMax - measure.xMin
  const beats = beatsOf(width, pixelsPerBeat, measure.number)
  const gogoChanges = gogoTransitions(measure, xMax, state.gogoOn)

  const offsets = [
    ...measure.shortNotes.map((note) => note.x - measure.xMin),
    ...measure.longNotes.flatMap((note) => (note.startX === null ? [] : [note.startX - measure.xMin])),
    ...measure.longNoteEndOffsets,
    ...measure.labels.map((label) => label.x - measure.xMin),
    ...gogoChanges.map((change) => change.offset),
  ].filter((offset) => offset >= 0 && offset < width)
  const fit = fitSubdivisions(offsets, width)
  if (!fit) throw new DecodeError('ChartImageNoGrid', measure.number)

  const placed: { offset: number; text: string; isCommand: boolean }[] = []
  for (const note of measure.shortNotes) placed.push({ offset: note.x - measure.xMin, text: note.char, isCommand: false })
  for (const note of measure.longNotes) {
    let start = note.startX === null ? null : note.startX - measure.xMin
    if (start === null) {
      const candidates = [...fit.noteIndexByPixelOffset.keys()].filter((offset) => measure.xMin + offset >= note.startMin && measure.xMin + offset <= note.startMax)
      if (candidates.length !== 1) throw new DecodeError('ChartImageHeadCovered', measure.lane.index + 1, note.xMin)
      start = candidates[0]
    }
    placed.push({ offset: start, text: LONG_CHARS[note.kind], isCommand: false })
    if (note.kind === 'balloon') next.balloonHits.push(note.hitCount)
  }
  for (const end of measure.longNoteEndOffsets) placed.push({ offset: end, text: '8', isCommand: false })
  const command = (offset: number, text: string) => placed.push({ offset, text, isCommand: true })
  for (const label of measure.labels) {
    const at = label.x - measure.xMin
    if (label.isBpm) {
      if (next.bpm === null) next.bpm = next.initialBpm = label.value
      else if (label.value !== next.bpm) {
        command(at, `#BPMCHANGE ${label.value}`)
        next.bpm = label.value
      }
    } else if (label.value !== next.scroll) {
      command(at, `#SCROLL ${label.value}`)
      next.scroll = label.value
    }
  }
  if (measure.lineDrawn !== next.barlineOn) {
    command(0, measure.lineDrawn ? '#BARLINEON' : '#BARLINEOFF')
    next.barlineOn = measure.lineDrawn
  }
  for (const { offset, on } of gogoChanges) {
    command(offset, on ? '#GOGOSTART' : '#GOGOEND')
    next.gogoOn = on
  }

  const notes = Array<string>(fit.subdivisions).fill('0')
  const commands: DecodedCommand[] = []
  for (const { offset, text, isCommand } of placed) {
    if (offset < 0 || offset >= width) continue
    const index = fit.noteIndexByPixelOffset.get(offset)
    if (index === undefined) throw new DecodeError('ChartImageNoGrid', measure.number)
    if (isCommand) commands.push({ noteIndex: index, text })
    else if (notes[index] !== '0') throw new DecodeError('ChartImageTwoNotes', measure.number)
    else notes[index] = text
  }
  return { measure: { number: measure.number, beats, notes: notes.join(''), commands }, state: next }
}

/**
 * Every drumroll and balloon opens and closes once, and every balloon has its count. A tail can be
 * past its own measure, so this also catches an end filed under the wrong one.
 */
export function verifyLongNotes(measures: readonly DecodedMeasure[], balloonHits: readonly (number | null)[]): void {
  let open = false
  let openedIn = 0
  let balloons = 0
  // Around a measure written empty, a roll's head or end may be gone: from there to the next
  // roll's head nothing is checked, and the chart warns about what is left.
  let unsure = false
  for (const measure of measures) {
    if (measure.unread !== undefined) {
      open = false
      unsure = true
      continue
    }
    for (const note of measure.notes) {
      if (note === '5' || note === '6' || note === '7') {
        if (open && !unsure) throw new DecodeError('ChartImageLongOpen', openedIn)
        unsure = false
        open = true
        openedIn = measure.number
        if (note === '7') balloons++
      } else if (note === '8') {
        if (!open && !unsure) throw new DecodeError('ChartImageLongEnd', measure.number)
        open = false
      }
    }
  }
  if (open && !unsure) throw new DecodeError('ChartImageLongOpen', openedIn)
  if (balloons !== balloonHits.length) throw new DecodeError('ChartImageBalloons', balloons, balloonHits.length)
}

export function decodeChartImage(pixels: Pixels): DecodedChart {
  const lanes = findLanes(pixels)
  const pixelsPerBeat = findPixelsPerBeat(pixels, lanes)
  const raw = new Map(collectMeasures(pixels, lanes).map((measure) => [measure.number, measure]))
  let state: ChartState = { bpm: null, initialBpm: null, scroll: 1, gogoOn: false, barlineOn: true, balloonHits: [] }
  const measures: DecodedMeasure[] = []
  const last = Math.max(0, ...raw.keys())
  for (let number = 1; number <= last; number++) {
    const blank = (unread: string) => measures.push({ number, beats: measures.at(-1)?.beats ?? 4, notes: '', commands: [], unread })
    const measure = raw.get(number)
    if (!measure) {
      blank(t('ChartImageMeasureNotFound'))
      continue
    }
    try {
      const assembled = assembleMeasure(measure, pixelsPerBeat, state)
      measures.push(assembled.measure)
      state = assembled.state
    } catch (error) {
      if (!(error instanceof DecodeError)) throw error
      blank(error.message)
    }
  }
  if (state.initialBpm === null) throw new DecodeError('ChartImageNoBpm')
  verifyLongNotes(measures, state.balloonHits)
  return { bpm: state.initialBpm, measures, balloonHits: state.balloonHits, pixelsPerBeat }
}
