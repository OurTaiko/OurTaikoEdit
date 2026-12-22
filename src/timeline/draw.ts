// The timeline's two canvases. `drawChart` paints everything that stands still while the playhead
// moves; `drawLive` what follows the pointer. The playhead itself is an element of its own.
// Lines are filled rectangles on whole device pixels, so they are crisp at any pixel ratio.

import { fractionAt, gridSteps, isLongKind, timeAt } from '@/model/grid'
import type { ChartCommand, ChartNote, GridPosition, NoteKind } from '@/model/types'
import { palette } from '@/ui/palette'
import type { T } from '@/i18n'
import { clock } from '@/store/editor'
import { colours, commandColour, drawnBig, noteFill } from './colours'
import { commandLabel, layoutLabels, shortLabel, type PlacedLabel } from './commands'
import { bpmAt, firstFrom, notesBetween, type Content } from './content'
import { routeName, short } from './format'
import { BIG, type Flag } from './hit'
import type { Peaks } from './peaks'
import {
  GOGO,
  HEADER,
  LANE,
  RULER,
  TICK,
  barsOnly,
  commandLanes,
  commandsHeight,
  commandsTop,
  endTime,
  noteRadius,
  rowCenter,
  rowHeight,
  rowTop,
  xOf,
  type View,
} from './view'

export type Context = CanvasRenderingContext2D

const alpha = (hex: string, opacity: number) =>
  `${hex}${Math.round(opacity * 255)
    .toString(16)
    .padStart(2, '0')}`

const rowFill = [palette.sunken, '#1a1514']
const routeTint = ['rgb(243 233 220 / 0.07)', 'rgb(79 180 230 / 0.12)', 'rgb(240 108 192 / 0.12)']
const measureLine = alpha(palette.text, 0.62)
const beatLine = alpha(palette.text, 0.24)
const stepLine = alpha(palette.text, 0.1)
const wave = alpha(palette.ka, 0.24)
const gogoRow = 'rgb(255 120 40 / 0.09)'
const gogoBand = 'rgb(255 120 40 / 0.55)'
const branchLine = alpha(palette.branch, 0.85)
const boxFill = alpha(palette.ka, 0.14)
const ring = palette.ka

let family = 'sans-serif'
const widths = new Map<string, number>()
/** The page's font, for the canvases; measured again when it has loaded. */
export function setFont(name: string): void {
  family = name
  widths.clear()
}
const font = (size: number, weight = 400) => `${weight} ${size}px ${family}`

function widthOf(ctx: Context, text: string, size: number, weight = 400): number {
  const key = `${weight} ${size} ${text}`
  let width = widths.get(key)
  if (width === undefined) {
    ctx.font = font(size, weight)
    width = ctx.measureText(text).width
    if (widths.size > 4000) widths.clear()
    widths.set(key, width)
  }
  return width
}

function write(ctx: Context, text: string, x: number, y: number, size: number, colour: string, weight = 400): void {
  ctx.font = font(size, weight)
  ctx.fillStyle = colour
  ctx.fillText(text, x, y)
}

/** Whole device pixels. */
class Pixels {
  readonly #ratio: number
  constructor(ratio: number) {
    this.#ratio = ratio
  }
  at(value: number): number {
    return Math.round(value * this.#ratio) / this.#ratio
  }
  vertical(ctx: Context, x: number, top: number, bottom: number, width: number, colour: string): void {
    const thick = Math.max(1, Math.round(width * this.#ratio)) / this.#ratio
    ctx.fillStyle = colour
    ctx.fillRect(this.at(x - thick / 2), this.at(top), thick, this.at(bottom) - this.at(top))
  }
  horizontal(ctx: Context, y: number, left: number, right: number, colour: string): void {
    const thick = Math.max(1, Math.round(this.#ratio)) / this.#ratio
    ctx.fillStyle = colour
    ctx.fillRect(left, this.at(y) - thick, right - left, thick)
  }
}

function prepare(canvas: HTMLCanvasElement, view: View, ratio: number): Context {
  const width = Math.round(view.width * ratio)
  const height = Math.round(view.height * ratio)
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width
    canvas.height = height
  }
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('This browser gives no 2D canvas.')
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
  ctx.textBaseline = 'middle'
  return ctx
}

// ---- Notes

function circle(ctx: Context, x: number, y: number, r: number): void {
  ctx.beginPath()
  ctx.arc(x, y, r, 0, Math.PI * 2)
}

/** A note's circle with its markings. */
function head(ctx: Context, kind: NoteKind, x: number, y: number, r: number): void {
  if (kind === 15) {
    circle(ctx, x, y, r)
    ctx.fillStyle = noteFill(kind)
    ctx.fill()
    ctx.setLineDash([3, 3])
    ctx.lineWidth = 1.5
    ctx.strokeStyle = colours.adlibRim
    ctx.stroke()
    ctx.setLineDash([])
    return
  }
  // The rim and the outline grow thinner with the note, so that its colour stays the most of it.
  const line = Math.min(1, r / 11)
  circle(ctx, x, y, r + 2 * line)
  ctx.fillStyle = colours.outline
  ctx.fill()
  circle(ctx, x, y, r + line)
  ctx.fillStyle = colours.rim
  ctx.fill()
  circle(ctx, x, y, r - line)
  ctx.fillStyle = noteFill(kind)
  ctx.fill()
  if (kind === 12) {
    const d = r * 0.45
    ctx.beginPath()
    ctx.moveTo(x - d, y - d)
    ctx.lineTo(x + d, y + d)
    ctx.moveTo(x - d, y + d)
    ctx.lineTo(x + d, y - d)
    ctx.lineWidth = 2.5
    ctx.strokeStyle = colours.don
    ctx.stroke()
  } else if (kind === 9) {
    circle(ctx, x, y, r * 0.55)
    ctx.lineWidth = 1.5
    ctx.strokeStyle = colours.rim
    ctx.stroke()
  }
}

type Sprite = { canvas: HTMLCanvasElement; size: number }
const sprites = new Map<string, Sprite>()

/** The circle drawn once per kind, size and pixel ratio: a thousand of them are a thousand copies. */
function sprite(kind: NoteKind, r: number, ratio: number): Sprite {
  const key = `${kind} ${r.toFixed(2)} ${ratio}`
  let made = sprites.get(key)
  if (!made) {
    const pixels = Math.ceil((r + 4) * 2 * ratio)
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = pixels
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('This browser gives no 2D canvas.')
    ctx.scale(ratio, ratio)
    const size = pixels / ratio
    head(ctx, kind, size / 2, size / 2, r)
    made = { canvas, size }
    if (sprites.size > 200) sprites.clear()
    sprites.set(key, made)
  }
  return made
}

function drawNote(ctx: Context, kind: NoteKind, x: number, tail: number, y: number, base: number, ratio: number, opacity = 1, selected = false): void {
  const r = drawnBig(kind) ? base * BIG : base
  ctx.globalAlpha = opacity
  if (isLongKind(kind) && tail > x) {
    const half = r * 0.7
    ctx.beginPath()
    ctx.roundRect(x, y - half, Math.max(tail - x, 1), half * 2, half)
    ctx.fillStyle = noteFill(kind)
    ctx.fill()
    ctx.lineWidth = 1.5
    ctx.strokeStyle = colours.outline
    ctx.stroke()
    if (selected) {
      ctx.beginPath()
      ctx.roundRect(x - 2, y - half - 2, tail - x + 4, half * 2 + 4, half + 2)
      ctx.lineWidth = 2.5
      ctx.strokeStyle = ring
      ctx.stroke()
    }
  }
  const { canvas, size } = sprite(kind, r, ratio)
  ctx.drawImage(canvas, Math.round((x - size / 2) * ratio) / ratio, Math.round((y - size / 2) * ratio) / ratio, size, size)
  if (selected) {
    // On a dark ring of its own, so that it stands out from a ka's blue too.
    circle(ctx, x, y, r + 4)
    ctx.lineWidth = 5
    ctx.strokeStyle = colours.outline
    ctx.stroke()
    ctx.lineWidth = 2.5
    ctx.strokeStyle = ring
    ctx.stroke()
  }
  ctx.globalAlpha = 1
}

/** A note far zoomed out: a bar of its colour, taller for a big one, on a line for a long one's body. */
function drawBar(ctx: Context, pixels: Pixels, kind: NoteKind, x: number, tail: number, y: number, opacity: number, selected: boolean): void {
  const half = drawnBig(kind) ? 11 : 7.5
  ctx.globalAlpha = opacity
  if (isLongKind(kind) && tail > x) {
    ctx.fillStyle = noteFill(kind)
    ctx.fillRect(x, y - half * 0.6, tail - x, half * 1.2)
  }
  if (selected) {
    pixels.vertical(ctx, x, y - half - 6, y - half - 2, 4, ring)
    pixels.vertical(ctx, x, y + half + 2, y + half + 6, 4, ring)
  }
  pixels.vertical(ctx, x, y - half, y + half, 2, noteFill(kind))
  ctx.globalAlpha = 1
}

// ---- The chart

export type Chart = {
  view: View
  ratio: number
  content: Content
  peaks: Peaks | null
  selected: ReadonlySet<ChartNote>
  /** The selection is being moved: it stays as a shadow where it was. */
  moving: boolean
  t: T
}

/** Where the labels and flags came to be, for the pointer. */
export type Marks = { labels: readonly PlacedLabel[]; flags: readonly Flag[] }

export function drawChart(canvas: HTMLCanvasElement, chart: Chart): Marks {
  const { view, ratio, content, selected, moving, t } = chart
  const ctx = prepare(canvas, view, ratio)
  const pixels = new Pixels(ratio)
  const from = view.start
  const to = endTime(view)
  const height = rowHeight(view)
  const right = view.width

  ctx.fillStyle = palette.sunken
  ctx.fillRect(0, 0, view.width, view.height)
  content.rows.forEach((_, i) => {
    ctx.fillStyle = rowFill[i % 2]
    ctx.fillRect(HEADER, rowTop(view, i), right - HEADER, height)
  })
  if (chart.peaks) drawWave(ctx, view, ratio, chart.peaks)

  content.rows.forEach((row, i) => {
    const top = rowTop(view, i)
    const box = (a: number, b: number, colour: string) => {
      const left = Math.max(HEADER, xOf(view, a))
      ctx.fillStyle = colour
      ctx.fillRect(left, top, Math.max(0, Math.min(right, xOf(view, b)) - left), height)
    }
    for (const [a, b] of row.gogos) if (b > from && a < to) box(a, b, gogoRow)
    const { division } = content
    const beats = division % 4 === 0
    const perBeat = Math.max(1, division / 4)
    for (const measure of row.measures) {
      if (measure.endTime < from || measure.time > to) continue
      if (measure.branchId >= 0) box(measure.time, measure.endTime, routeTint[measure.route])
      const steps = gridSteps(measure, division)
      const spacing = (xOf(view, measure.endTime) - xOf(view, measure.time)) / steps
      const beatSpacing = spacing * perBeat
      // Only the lines in view: a long measure zoomed in has thousands beside it.
      const first = Math.max(0, Math.floor(fractionAt(measure, from) * steps) - 1)
      const last = Math.min(steps - 1, Math.ceil(fractionAt(measure, to) * steps) + 1)
      for (let k = last; k >= first; k--) {
        const beat = beats && k % perBeat === 0
        if (k > 0 && (beat ? beatSpacing : spacing) < 5) continue
        const x = xOf(view, timeAt(measure, k / steps))
        if (x < HEADER || x > right) continue
        if (k === 0) pixels.vertical(ctx, x, top, top + height, 1.2, measureLine)
        else pixels.vertical(ctx, x, top, top + height, 1, beat ? beatLine : stepLine)
      }
    }
    pixels.horizontal(ctx, top + height, 0, right, palette.line)
  })

  drawBranchLines(ctx, view, pixels, content, from, to)

  const r = noteRadius(view)
  const reach = (r * BIG + 6) / view.scale
  content.rows.forEach((row, i) => {
    const y = rowCenter(view, i)
    const notes = notesBetween(row, from - reach, to + reach)
    // The game's stacking: an earlier note over a later one.
    for (let n = notes.length - 1; n >= 0; n--) {
      const note = notes[n]
      const picked = selected.has(note)
      // The far ends of a very long body are out of sight; a canvas draws huge shapes badly.
      const x = Math.max(xOf(view, note.time), -4000)
      const tail = Math.min(xOf(view, note.endTime), right + 4000)
      const opacity = moving && picked ? 0.35 : 1
      if (barsOnly(view)) drawBar(ctx, pixels, note.kind, x, tail, y, opacity, picked)
      else drawNote(ctx, note.kind, x, tail, y, r, ratio, opacity, picked)
    }
  })

  if (content.shown.measures.length === 0) write(ctx, t('TimelineNoMeasures'), HEADER + 16, rowCenter(view, 0), 12, palette.muted)

  const flags = drawFlags(ctx, view, content, t, from, to)
  drawRuler(ctx, view, pixels, content, from, to)
  const labels = drawCommands(ctx, view, pixels, content, from, to)
  drawHeaders(ctx, view, pixels, content, t)
  return { labels, flags }
}

/** The song's loudness behind the rows, mirrored about their middle. */
function drawWave(ctx: Context, view: View, ratio: number, peaks: Peaks): void {
  const height = commandsTop(view) - RULER
  const middle = RULER + height / 2
  const pixel = 1 / ratio
  const seconds = pixel / view.scale
  const first = Math.max(0, Math.floor((xOf(view, 0) - HEADER) * ratio))
  const last = Math.min((view.width - HEADER) * ratio, (xOf(view, peaks.seconds) - HEADER) * ratio)
  ctx.beginPath()
  for (let i = first; i < last; i++) {
    const at = view.start + i * seconds
    const size = peaks.peak(at, at + seconds) * height * 0.45
    if (size >= 0.5) ctx.rect(HEADER + i * pixel, middle - size, pixel, size * 2)
  }
  ctx.fillStyle = wave
  ctx.fill()
}

/** Where a branch starts, a line down the rows, and where its condition is judged, a dashed one when that is earlier. */
function drawBranchLines(ctx: Context, view: View, pixels: Pixels, content: Content, from: number, to: number): void {
  const bottom = rowTop(view, view.rows)
  for (const branch of content.analysis.branches) {
    if (branch.decisionTime < branch.time - 1e-6 && branch.decisionTime >= from && branch.decisionTime <= to)
      for (let y = RULER; y < bottom; y += 9) pixels.vertical(ctx, xOf(view, branch.decisionTime), y, Math.min(y + 4.5, bottom), 1.5, branchLine)
    if (branch.time >= from && branch.time <= to) pixels.vertical(ctx, xOf(view, branch.time), RULER, bottom, 1.5, branchLine)
  }
}

const FLAG = 16
/**
 * The condition as written at a branch's start, and "judged" a level lower, so that the two never
 * cover each other. A flag that would cover the one before it is left out; its line stays.
 */
function drawFlags(ctx: Context, view: View, content: Content, t: T, from: number, to: number): Flag[] {
  const flags: Flag[] = []
  const covered = [-Infinity, -Infinity]
  for (const branch of content.analysis.branches)
    for (const judged of [false, true]) {
      const time = judged ? branch.decisionTime : branch.time
      const x = xOf(view, time)
      const level = judged ? 1 : 0
      if (time < from || time > to || x < covered[level] + 4) continue
      const text = judged ? t('JudgeMark') : t('BranchMark', branch.start.value).trim()
      const flag: Flag = { x, y: RULER + 3 + level * (FLAG + 2), width: widthOf(ctx, text, 11, 500) + 10, height: FLAG, branch, judged, text }
      ctx.beginPath()
      ctx.roundRect(judged ? x + 0.5 : x, judged ? flag.y + 0.5 : flag.y, judged ? flag.width - 1 : flag.width, judged ? FLAG - 1 : FLAG, 3)
      ctx.fillStyle = judged ? alpha(palette.sunken, 0.88) : palette.branch
      ctx.fill()
      if (judged) {
        ctx.lineWidth = 1
        ctx.strokeStyle = palette.branch
        ctx.stroke()
      }
      write(ctx, text, x + 5, flag.y + FLAG / 2 + 0.5, 11, judged ? palette.branch : palette.sunken, 500)
      flags.push(flag)
      covered[level] = x + flag.width
    }
  return flags
}

const RULER_STEPS = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120]

function drawRuler(ctx: Context, view: View, pixels: Pixels, content: Content, from: number, to: number): void {
  ctx.fillStyle = palette.panel
  ctx.fillRect(0, 0, view.width, RULER)
  const every = RULER_STEPS.find((step) => step * view.scale >= 56) ?? 300
  for (let i = Math.ceil(from / every); i * every <= to; i++) {
    const seconds = i * every
    const x = xOf(view, seconds)
    pixels.vertical(ctx, x, RULER - 6, RULER, 1, palette.lineStrong)
    const whole = clock(seconds)
    write(
      ctx,
      (seconds < 0 ? '-' : '') +
        whole
          .replace('-', '')
          .replace(/^0(\d)/, '$1')
          .slice(0, every < 1 ? -2 : -4),
      x + 3,
      RULER - 6,
      9.5,
      palette.faint,
    )
  }
  let covered = -Infinity
  const { measures } = content.shown
  for (let i = firstFrom(measures, from); i < measures.length && measures[i].time <= to; i++) {
    const x = xOf(view, measures[i].time)
    if (x < covered) continue
    const number = String(measures[i].playedIndex + 1)
    pixels.vertical(ctx, x, 3, 13, 1.2, measureLine)
    write(ctx, number, x + 4, 8.5, 11, palette.text, 600)
    covered = x + Math.max(22, widthOf(ctx, number, 11, 600) + 9)
  }
  pixels.horizontal(ctx, RULER, 0, view.width, palette.line)
}

function drawCommands(ctx: Context, view: View, pixels: Pixels, content: Content, from: number, to: number): PlacedLabel[] {
  const top = commandsTop(view)
  const lanes = commandLanes(view)
  ctx.fillStyle = palette.panel
  ctx.fillRect(0, top, view.width, commandsHeight(view))
  for (const [a, b] of content.shown.gogos) {
    if (b < from || a > to) continue
    const left = Math.max(HEADER, xOf(view, a))
    ctx.fillStyle = gogoBand
    ctx.fillRect(left, view.height - GOGO, Math.max(1, Math.min(view.width, xOf(view, b)) - left), GOGO)
  }
  const items: { command: ChartCommand | null; text: string; short: string; x: number }[] = []
  const { chart } = content.analysis
  const first = content.shown.measures[0]
  // The tempo the chart starts with, unless it is changed there and then.
  if (chart && first && first.time >= from - 1 && !content.commands.some((c) => c.name === '#BPMCHANGE' && Math.abs(c.time - first.time) < 1e-6)) {
    const text = short(chart.bpm)
    items.push({ command: null, text, short: text, x: xOf(view, first.time) })
  }
  const { commands } = content
  let guide = -Infinity
  // A little before the view: a label that starts left of it is still read in part.
  for (let i = firstFrom(commands, from - 120 / view.scale); i < commands.length && commands[i].time <= to; i++) {
    const command = commands[i]
    const x = xOf(view, command.time)
    if (x >= HEADER) {
      const colour = commandColour(command.name)
      if (x > guide + 5) {
        pixels.vertical(ctx, x, top + 1, view.height - GOGO, 1, alpha(palette.text, 0.1))
        guide = x
      }
      pixels.vertical(ctx, x, top + 1, top + TICK, 1.5, colour)
    }
    items.push({ command, text: commandLabel(command), short: shortLabel(command), x })
  }
  const labels = layoutLabels(items, lanes, (text) => widthOf(ctx, text, 11) + 4)
  for (const { command, text, x, lane } of labels)
    write(ctx, text, x + 4, top + TICK + lane * LANE + LANE / 2, 11, command ? commandColour(command.name) : palette.muted)
  pixels.horizontal(ctx, top, 0, view.width, palette.line)
  return labels
}

/** The rows' names, over everything that scrolled under them. */
function drawHeaders(ctx: Context, view: View, pixels: Pixels, content: Content, t: T): void {
  ctx.fillStyle = palette.panel
  ctx.fillRect(0, 0, HEADER, view.height)
  content.rows.forEach((row, i) => {
    const y = rowCenter(view, i)
    if (content.branching) {
      circle(ctx, 15, y, 3)
      ctx.fillStyle = palette.routes[row.route]
      ctx.fill()
      write(ctx, routeName(t, row.route), 24, y, 12, row.route === content.route ? palette.text : palette.muted, row.route === content.route ? 600 : 400)
    } else write(ctx, t('Notes'), 12, y, 12, palette.text)
    pixels.horizontal(ctx, rowTop(view, i) + rowHeight(view), 0, HEADER, palette.line)
  })
  write(ctx, t('Commands'), 12, commandsTop(view) + (commandsHeight(view) - GOGO) / 2 + 1, 11.5, palette.muted)
  pixels.horizontal(ctx, RULER, 0, HEADER, palette.line)
  pixels.horizontal(ctx, commandsTop(view), 0, HEADER, palette.line)
  pixels.vertical(ctx, HEADER - 0.5, 0, view.height, 1, palette.line)
}

// ---- What follows the pointer

export type GhostNote = { kind: NoteKind; from: number; to: number; row: number; opacity: number; selected: boolean }
export type Live = {
  view: View
  ratio: number
  notes: readonly GhostNote[]
  /** In the timeline's pixels. */
  box: { x: number; y: number; width: number; height: number } | null
  /** Where a dragged command would go. */
  command: { command: ChartCommand; time: number } | null
  /** What the pointer is on: its lines at the ruler, or over the commands. */
  tip: { x: number; lines: readonly { text: string; colour?: string }[]; at: 'ruler' | 'commands' } | null
}

export function drawLive(canvas: HTMLCanvasElement, live: Live): void {
  const { view, ratio } = live
  const ctx = prepare(canvas, view, ratio)
  const pixels = new Pixels(ratio)
  ctx.clearRect(0, 0, view.width, view.height)
  ctx.save()
  ctx.beginPath()
  ctx.rect(HEADER, 0, view.width - HEADER, view.height)
  ctx.clip()
  const r = noteRadius(view)
  for (const { kind, from, to, row, opacity, selected } of live.notes) {
    if (barsOnly(view)) drawBar(ctx, pixels, kind, xOf(view, from), xOf(view, to), rowCenter(view, row), opacity, selected)
    else drawNote(ctx, kind, xOf(view, from), xOf(view, to), rowCenter(view, row), r, ratio, opacity, selected)
  }
  if (live.box) {
    const { x, y, width, height } = live.box
    ctx.fillStyle = boxFill
    ctx.fillRect(x, y, width, height)
    ctx.lineWidth = 1
    ctx.strokeStyle = palette.ka
    ctx.strokeRect(pixels.at(x) + 0.5, pixels.at(y) + 0.5, width, height)
  }
  if (live.command) {
    const { command, time } = live.command
    const colour = commandColour(command.name)
    pixels.vertical(ctx, xOf(view, time), RULER, view.height, 2, colour)
    chip(ctx, view, xOf(view, time), commandsTop(view) - 22, [{ text: `${command.name} ${command.value}`.trim(), colour }])
  }
  if (live.tip) {
    const { x, lines, at } = live.tip
    if (at === 'ruler') {
      pixels.vertical(ctx, x, 0, RULER, 1, palette.muted)
      chip(ctx, view, x, 4, lines)
    } else chip(ctx, view, x, commandsTop(view) - 6 - lines.length * 16, lines)
  }
  ctx.restore()
}

/** Lines on a small card right of x, or left of it at the end of the view. */
function chip(ctx: Context, view: View, x: number, y: number, lines: readonly { text: string; colour?: string }[]): void {
  const width = Math.max(...lines.map((l) => widthOf(ctx, l.text, 11))) + 14
  const height = lines.length * 16 + 4
  const left = x + 6 + width > view.width ? Math.max(HEADER, x - 6 - width) : x + 6
  ctx.beginPath()
  ctx.roundRect(left, y, width, height, 4)
  ctx.fillStyle = palette.raised
  ctx.fill()
  ctx.lineWidth = 1
  ctx.strokeStyle = palette.lineStrong
  ctx.stroke()
  lines.forEach((line, i) => write(ctx, line.text, left + 7, y + 10.5 + i * 16, 11, line.colour ?? palette.text))
}

/** "Measure 12 · beat 3.25 · 00:14.250 · 160 BPM" */
export function placeText(t: T, content: Content, at: { grid?: GridPosition | null; time: number }): string {
  const parts: string[] = []
  const grid = at.grid
  if (grid) {
    const inside = at.time >= grid.measure.time - 1e-6 && at.time <= grid.measure.endTime + 1e-6
    if (inside) parts.push(t('LaneMeasure', grid.measure.playedIndex + 1), t('TimelineBeat', short((grid.step / grid.steps) * grid.measure.length * 4 + 1)))
  }
  parts.push(clock(at.time), `${short(bpmAt(content, at.time))} BPM`)
  return parts.join(' · ')
}
