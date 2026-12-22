// The timeline's hands: it owns the view (where it is scrolled, how far it is zoomed), turns the
// pointer and the keys into the store's actions, and draws on the page's frames when something
// changed. Nothing here goes through React: while playing the playhead moves every frame.

import { t } from '@/i18n'
import { gridTime, isLongKind } from '@/model/grid'
import type { ChartCommand, ChartNote, GridPosition } from '@/model/types'
import { TOOLS, type EditorState, type EditorStore, type Tool } from '@/store/types'
import type { MenuEntry } from '@/ui'
import { commandColour } from './colours'
import { bpmAt, makeContent, type Content } from './content'
import { drawChart, drawLive, placeText, setFont, type GhostNote, type Live, type Marks } from './draw'
import { commandsAt, flagAt, noteAt, notesInBox, onNotes, tailAt } from './hit'
import { branchMenu, commandMenu, mac, noteMenu, startHere, type Edit } from './menu'
import { readPeaks, type Peaks } from './peaks'
import { HEADER, edgeSpeed, endTime, follow, nextStep, pan, snap, span, stepTime, timeOf, xOf, zoneAt, zoomAbout, type View } from './view'

type Point = { x: number; y: number }
type Drag =
  | { kind: 'seek' }
  | { kind: 'pan'; x: number }
  | { kind: 'roll'; row: number; from: GridPosition; to: GridPosition | null }
  | { kind: 'box'; time: number; y: number; add: boolean }
  | { kind: 'move'; row: number; from: number; beats: number }
  | { kind: 'resize'; row: number; note: ChartNote; to: GridPosition | null }
  | { kind: 'command'; command: ChartCommand; to: GridPosition | null }
  /** A finger that may still become a pinch: the short note is placed when it is lifted. */
  | { kind: 'tap'; at: GridPosition }

/** Pixels a press may wander and still be a click. */
const STILL = 4
/** Milliseconds a finger is held for the menu. */
const HOLD = 500

const adds = (e: { shiftKey: boolean; metaKey: boolean; ctrlKey: boolean }) => e.shiftKey || e.metaKey || e.ctrlKey

/** WebKit's own pinch, which is no wheel event there. */
type GestureEvent = UIEvent & { scale: number; clientX: number; clientY: number }

export type Elements = { host: HTMLElement; chart: HTMLCanvasElement; live: HTMLCanvasElement; playhead: HTMLElement; status: HTMLElement }

export class TimelineController {
  readonly #store: EditorStore
  readonly #el: Elements
  readonly #stops: (() => void)[] = []
  #view: View
  #content: Content
  #marks: Marks = { labels: [], flags: [] }
  #peaks: Peaks | null = null
  #stopPeaks: () => void = () => {}
  #ratio = 1

  #drag: Drag | null = null
  /** Where the press was, and whether it has gone further than a click may. */
  #press: { point: Point; time: number; moved: boolean; pointer: number } | null = null
  #hover: Point | null = null
  /** Two fingers pinch and move the view. */
  readonly #touches = new Map<number, Point>()
  #pinch: { distance: number; x: number } | null = null
  /** A finger held still opens the menu, as the right button does. */
  #holding: ReturnType<typeof setTimeout> | undefined

  #frame = 0
  #chartChanged = true
  #lastFrame = 0
  #statusTimer: ReturnType<typeof setTimeout> | undefined

  constructor(store: EditorStore, elements: Elements) {
    this.#store = store
    this.#el = elements
    const { host } = elements
    const state = store.getState()
    this.#content = makeContent(state.analysis, state.division, state.route)
    this.#view = { start: -0.5, scale: 180, width: 0, height: 0, rows: this.#content.rows.length }
    this.#readSong(state.song)
    this.#stops.push(store.subscribe((next, before) => this.#stateChanged(next, before)))

    this.#listen('pointerdown', (e) => this.#down(e))
    this.#listen('pointermove', (e) => this.#move(e))
    this.#listen('pointerup', (e) => this.#up(e))
    this.#listen('pointercancel', (e) => this.#lost(e))
    this.#listen('lostpointercapture', (e) => this.#lost(e))
    this.#listen('pointerleave', () => this.#left())
    this.#listen('dblclick', (e) => this.#double(e))
    this.#listen('wheel', (e) => this.#wheel(e), { passive: false })
    // The middle button would start the browser's own scrolling (or paste, on Linux).
    const middle = (e: MouseEvent) => {
      if (e.button === 1) e.preventDefault()
    }
    this.#listen('mousedown', middle)
    this.#listen('auxclick', middle)
    this.#pinchOfWebKit()

    const loaded = () => {
      setFont(getComputedStyle(host).fontFamily)
      this.redraw()
    }
    setFont(getComputedStyle(host).fontFamily)
    document.fonts.addEventListener('loadingdone', loaded)
    this.#stops.push(() => document.fonts.removeEventListener('loadingdone', loaded))

    const sizes = new ResizeObserver(() => this.#resize())
    sizes.observe(host)
    this.#stops.push(() => sizes.disconnect())
    this.#watchRatio()
    this.#resize()
    this.#view = follow(this.#view, state.playhead, false)
    this.redraw()
  }

  dispose(): void {
    for (const stop of this.#stops.splice(0)) stop()
    this.#stopPeaks()
    cancelAnimationFrame(this.#frame)
    clearTimeout(this.#statusTimer)
    clearTimeout(this.#holding)
  }

  /** Something it does not hear of has changed: the words, the font. */
  redraw(): void {
    this.#chartChanged = true
    this.#ask()
  }

  // ---- What it draws from

  #stateChanged(next: EditorState, before: EditorState): void {
    let live = next.tool !== before.tool || next.chartIsCurrent !== before.chartIsCurrent || next.readOnly !== before.readOnly
    if (next.analysis !== before.analysis || next.division !== before.division || next.route !== before.route) {
      this.#content = makeContent(next.analysis, next.division, next.route)
      this.#view = { ...this.#view, rows: this.#content.rows.length }
      // What is being dragged belongs to the chart and the grid as they were. (Another route shown
      // changes nothing for it: the note taken hold of may have been on that route.)
      const same = next.analysis === before.analysis && next.division === before.division
      if (!same && this.#drag && !['seek', 'pan', 'box'].includes(this.#drag.kind)) this.#cancel()
      this.#chartChanged = true
    }
    if (next.selected !== before.selected) this.#chartChanged = true
    if (next.song !== before.song) this.#readSong(next.song)
    if (next.playhead !== before.playhead || next.playing !== before.playing) {
      const view = follow(this.#view, next.playhead, next.playing)
      if (view !== this.#view) {
        // The page turns in the same frame as the playhead, which is an element and moves at once.
        this.#view = view
        this.#chartChanged = true
        this.#draw()
        live = false
      } else this.#place()
      if (!next.playing) this.#say()
    }
    if (this.#chartChanged || live) this.#ask()
  }

  #readSong(song: AudioBuffer | null): void {
    this.#stopPeaks()
    this.#peaks = null
    this.#stopPeaks = () => {}
    if (song) {
      const { peaks, stop } = readPeaks(song, () => this.redraw())
      this.#peaks = peaks
      this.#stopPeaks = stop
    }
    this.#chartChanged = true
  }

  /** For a screen reader: where the playhead came to rest. */
  #say(): void {
    clearTimeout(this.#statusTimer)
    this.#statusTimer = setTimeout(() => {
      const { playhead, playing } = this.#store.getState()
      if (!playing) this.#el.status.textContent = placeText(t, this.#content, { grid: snap(this.#content.shown.grid, playhead), time: playhead })
    }, 400)
  }

  // ---- Size

  #resize(): void {
    const { clientWidth: width, clientHeight: height } = this.#el.host
    const ratio = window.devicePixelRatio || 1
    if (width === this.#view.width && height === this.#view.height && ratio === this.#ratio) return
    this.#ratio = ratio
    this.#view = { ...this.#view, width, height }
    for (const canvas of [this.#el.chart, this.#el.live]) {
      canvas.style.width = `${width}px`
      canvas.style.height = `${height}px`
    }
    // At once: a canvas of another size is empty until it is painted, and this is before the paint.
    this.#chartChanged = true
    this.#draw()
  }

  /** The window moved to a screen of another density, or the page zoomed. */
  #watchRatio(): void {
    let query: MediaQueryList | null = null
    const changed = () => {
      this.#resize()
      watch()
    }
    const watch = () => {
      query?.removeEventListener('change', changed)
      query = matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`)
      query.addEventListener('change', changed)
    }
    watch()
    this.#stops.push(() => query?.removeEventListener('change', changed))
  }

  // ---- Drawing

  #ask(): void {
    if (this.#frame === 0) this.#frame = requestAnimationFrame((now) => this.#tick(now))
  }

  #tick(now: number): void {
    this.#frame = 0
    const speed = this.#edge()
    if (speed !== 0) {
      // Dragging at the edge moves the view, and what is dragged with it.
      const seconds = this.#lastFrame === 0 ? 0 : Math.min((now - this.#lastFrame) / 1000, 0.1)
      this.#lastFrame = now
      this.#setView(pan(this.#view, speed * seconds, this.#content.from, this.#content.to))
      if (this.#hover) this.#dragTo(this.#hover)
      this.#ask()
    } else this.#lastFrame = 0
    this.#draw()
  }

  #draw(): void {
    if (this.#view.width === 0 || this.#view.height === 0) return
    if (this.#chartChanged) {
      this.#chartChanged = false
      const { selected } = this.#store.getState()
      const moving = this.#drag?.kind === 'move' && this.#drag.beats !== 0
      this.#marks = drawChart(this.#el.chart, { view: this.#view, ratio: this.#ratio, content: this.#content, peaks: this.#peaks, selected, moving, t })
      this.#place()
    }
    drawLive(this.#el.live, this.#living())
  }

  /** The playhead where it is now. */
  #place(): void {
    const x = xOf(this.#view, this.#store.getState().playhead)
    const { style } = this.#el.playhead
    const shown = x >= HEADER - 0.5 && x <= this.#view.width + 6
    style.visibility = shown ? 'visible' : 'hidden'
    if (shown) style.transform = `translate3d(${x}px, 0, 0)`
  }

  #setView(view: View): void {
    this.#view = view
    this.redraw()
  }

  // ---- What the pointer would do

  /** The chart may be edited; a text not read yet is the store's to read first. */
  get #editable(): boolean {
    const { readOnly, chartIsCurrent, text, analysis } = this.#store.getState()
    return !readOnly && (chartIsCurrent || text !== analysis.text)
  }

  /** Runs a change, or says why it cannot be made. */
  readonly #edit: Edit = (run) => {
    if (this.#editable) run()
    else this.#store.do.say(t(this.#store.getState().readOnly ? 'ChartReadOnly' : 'FixErrorsTimeline'))
  }

  #snap(row: number, x: number): GridPosition | null {
    return snap(this.#content.rows[row].grid, timeOf(this.#view, x))
  }

  /** The rows a note is drawn on: all of them for one outside a branch. */
  #rowsOf(note: ChartNote): number[] {
    return this.#content.rows.flatMap((row, i) => (note.branchId < 0 || note.route === row.route ? [i] : []))
  }

  #living(): Live {
    const view = this.#view
    const live: Live = { view, ratio: this.#ratio, notes: [], box: null, command: null, tip: null }
    const drag = this.#drag
    const point = this.#hover
    if (drag?.kind === 'box' && point && this.#press?.moved) {
      const x = xOf(view, drag.time)
      live.box = { x: Math.min(x, point.x), y: Math.min(drag.y, point.y), width: Math.abs(point.x - x), height: Math.abs(point.y - drag.y) }
    } else if (drag?.kind === 'move' && drag.beats !== 0) live.notes = this.#moved(drag.row, drag.beats)
    else if (drag?.kind === 'resize' && drag.to) {
      const { note } = drag
      const to = gridTime(drag.to)
      live.notes = this.#rowsOf(note).map((row) => ({ kind: note.kind, from: note.time, to, row, opacity: 0.75, selected: true }))
    } else if (drag?.kind === 'command' && drag.to) live.command = { command: drag.command, time: gridTime(drag.to) }
    else if (drag?.kind === 'roll') {
      const { tool } = this.#store.getState()
      const from = gridTime(drag.from)
      if (tool !== null) live.notes = [{ kind: tool, from, to: drag.to ? gridTime(drag.to) : from, row: drag.row, opacity: 0.6, selected: false }]
    }
    if (point && drag?.kind !== 'pan') this.#describe(live, point)
    return live
  }

  /** The selection where a drag would put it. */
  #moved(row: number, beats: number): GhostNote[] {
    const out: GhostNote[] = []
    const { rows } = this.#content
    for (const note of this.#store.getState().selected) {
      const { grid } = rows[note.branchId >= 0 && rows.length > 1 ? note.route : row]
      const beat = grid.beatOf(note)
      const at = beat === null ? null : grid.at(beat + beats)
      if (!at) continue
      const tail = isLongKind(note.kind) ? grid.beatOf(note, true) : null
      const end = tail === null ? null : grid.at(tail + beats)
      const from = gridTime(at)
      for (const i of this.#rowsOf(note)) out.push({ kind: note.kind, from, to: end ? gridTime(end) : from, row: i, opacity: 0.75, selected: true })
    }
    return out
  }

  /** The note a click would place, and the words for the place under the pointer. */
  #describe(live: Live, point: Point): void {
    const view = this.#view
    const drag = this.#drag
    const zone = zoneAt(view, drag ? Math.max(point.x, HEADER) : point.x, point.y)
    if (zone.kind === 'header') return
    if (!drag && zone.kind === 'commands') {
      const commands = commandsAt(view, this.#content, this.#marks.labels, point.x, point.y)
      if (commands.length > 0) {
        const lines = commands.slice(0, 8).map((c) => ({ text: `${c.name} ${c.value}`.trim(), colour: commandColour(c.name) }))
        if (commands.length > 8) lines.push({ text: `+${commands.length - 8}`, colour: commandColour('') })
        live.tip = { x: xOf(view, commands[0].time), lines, at: 'commands' }
        return
      }
    }
    const row = drag && 'row' in drag ? drag.row : zone.kind === 'row' ? zone.row : null
    const { grid } = row === null ? this.#content.shown : this.#content.rows[row]
    const time = timeOf(view, Math.max(point.x, HEADER))
    let at = snap(grid, time)
    if (drag?.kind === 'roll' || drag?.kind === 'resize' || drag?.kind === 'command') at = drag.to ?? at
    // The playhead goes anywhere, not only on the grid.
    const free = at === null || (drag ? drag.kind === 'seek' : zone.kind === 'ruler')
    const shown = free || at === null ? time : gridTime(at)
    live.tip = { x: xOf(view, shown), lines: [{ text: placeText(t, this.#content, { grid: at, time: shown }) }], at: 'ruler' }
    const { tool } = this.#store.getState()
    if (!drag && zone.kind === 'row' && tool !== null && at && this.#editable && !flagAt(this.#marks.flags, point.x, point.y))
      live.notes = [{ kind: tool, from: shown, to: shown, row: zone.row, opacity: 0.45, selected: false }]
  }

  #cursor(point: Point): string {
    switch (this.#drag?.kind) {
      case 'pan':
        return 'grabbing'
      case 'move':
        return 'move'
      case 'resize':
      case 'command':
      case 'seek':
        return 'ew-resize'
    }
    const zone = zoneAt(this.#view, point.x, point.y)
    if (zone.kind === 'header') return 'default'
    if (zone.kind === 'ruler') return 'ew-resize'
    if (zone.kind === 'commands') return commandsAt(this.#view, this.#content, this.#marks.labels, point.x, point.y).length > 0 ? 'pointer' : 'default'
    if (flagAt(this.#marks.flags, point.x, point.y)) return 'pointer'
    if (this.#store.getState().tool !== null) return 'crosshair'
    if (!onNotes(this.#view, zone.row, point.y)) return 'default'
    const row = this.#content.rows[zone.row]
    return tailAt(this.#view, row, point.x) ? 'ew-resize' : noteAt(this.#view, row, point.x) ? 'move' : 'default'
  }

  // ---- The pointer

  #listen<K extends keyof HTMLElementEventMap>(type: K, run: (event: HTMLElementEventMap[K]) => void, options?: AddEventListenerOptions): void {
    const { host } = this.#el
    host.addEventListener(type, run, options)
    this.#stops.push(() => host.removeEventListener(type, run, options))
  }

  #point(e: { clientX: number; clientY: number }): Point {
    const box = this.#el.host.getBoundingClientRect()
    return { x: e.clientX - box.left, y: e.clientY - box.top }
  }

  #down(e: PointerEvent): void {
    this.#el.host.focus({ preventScroll: true })
    const point = this.#point(e)
    this.#hover = point
    if (e.pointerType === 'touch') {
      this.#touches.set(e.pointerId, point)
      if (this.#touches.size === 2) {
        this.#cancel()
        this.#pinch = this.#fingers()
      }
      clearTimeout(this.#holding)
      if (this.#touches.size > 1) return
      this.#holding = setTimeout(() => {
        const { clientX, clientY } = e
        this.#el.host.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX, clientY }))
      }, HOLD)
    }
    if (this.#drag) return
    this.#press = { point, time: timeOf(this.#view, point.x), moved: false, pointer: e.pointerId }
    if (e.button === 1) this.#start({ kind: 'pan', x: point.x })
    // Control and a click is the right button on a Mac: its menu follows.
    else if (e.button === 0 && !(mac && e.ctrlKey)) this.#pressed(point, e)
    this.#ask()
  }

  #start(drag: Drag): void {
    this.#drag = drag
    if (this.#press) this.#el.host.setPointerCapture(this.#press.pointer)
    this.#showCursor()
  }

  #pressed(point: Point, e: PointerEvent): void {
    const view = this.#view
    const zone = zoneAt(view, point.x, point.y)
    const { do: act } = this.#store
    const { tool, selected } = this.#store.getState()
    if (zone.kind === 'header') return
    if (zone.kind === 'ruler') {
      this.#start({ kind: 'seek' })
      act.seek(timeOf(view, point.x))
      return
    }
    if (zone.kind === 'commands') {
      const command = commandsAt(view, this.#content, this.#marks.labels, point.x, point.y)[0]
      if (command) this.#start({ kind: 'command', command, to: null })
      return
    }
    const branch = flagAt(this.#marks.flags, point.x, point.y)
    if (branch) {
      act.revealCommand(branch.start)
      return
    }
    const row = this.#content.rows[zone.row]
    if (tool !== null) {
      const at = this.#snap(zone.row, point.x)
      this.#edit(() => {
        if (!at) act.say(t('TimelineNoMeasures'))
        else if (isLongKind(tool)) this.#start({ kind: 'roll', row: zone.row, from: at, to: null })
        else if (e.pointerType === 'touch') this.#start({ kind: 'tap', at })
        else act.placeNote(at, null)
      })
      return
    }
    const near = onNotes(view, zone.row, point.y)
    const roll = near && !adds(e) ? tailAt(view, row, point.x) : null
    if (roll) {
      if (!selected.has(roll)) act.select([roll])
      this.#start({ kind: 'resize', row: zone.row, note: roll, to: null })
      return
    }
    const note = near ? noteAt(view, row, point.x) : null
    if (!note) {
      if (!adds(e)) act.clearSelection()
      this.#start({ kind: 'box', time: timeOf(view, point.x), y: point.y, add: adds(e) })
    } else if (adds(e)) act.toggleSelected(note)
    else {
      if (!selected.has(note)) act.select([note])
      const at = this.#snap(zone.row, point.x)
      const from = at && row.grid.beatAt(at)
      if (from !== null) this.#start({ kind: 'move', row: zone.row, from, beats: 0 })
      act.reveal(note)
    }
  }

  #move(e: PointerEvent): void {
    const point = this.#point(e)
    if (this.#touches.has(e.pointerId)) {
      this.#touches.set(e.pointerId, point)
      const before = this.#pinch
      if (before) {
        const now = this.#fingers()
        this.#pinch = now
        const moved = pan(this.#view, before.x - now.x, this.#content.from, this.#content.to)
        this.#setView(zoomAbout(moved, now.x, now.distance / before.distance))
        return
      }
    }
    if (this.#press && this.#press.pointer !== e.pointerId) return
    this.#hover = point
    this.#dragTo(point)
    this.#showCursor()
    this.#ask()
  }

  /** Two fingers: how far apart, and the middle. */
  #fingers(): { distance: number; x: number } {
    const [a, b] = [...this.#touches.values()]
    return { distance: Math.max(20, Math.hypot(a.x - b.x, a.y - b.y)), x: (a.x + b.x) / 2 }
  }

  #dragTo(point: Point): void {
    const drag = this.#drag
    const press = this.#press
    if (!drag || !press) return
    if (!press.moved) {
      if (Math.hypot(point.x - press.point.x, point.y - press.point.y) < STILL) return
      press.moved = true
      clearTimeout(this.#holding)
      // Refused as the drag begins, not when it is over.
      if ((drag.kind === 'move' || drag.kind === 'resize' || drag.kind === 'command') && !this.#editable) {
        this.#edit(() => {})
        this.#cancel()
        return
      }
    }
    const time = timeOf(this.#view, Math.min(Math.max(point.x, HEADER), this.#view.width))
    // What was taken hold of beside its place keeps that distance.
    const carried = (from: number) => from + time - press.time
    switch (drag.kind) {
      case 'seek':
        this.#store.do.seek(time)
        break
      case 'pan':
        this.#setView(pan(this.#view, drag.x - point.x, this.#content.from, this.#content.to))
        drag.x = point.x
        break
      case 'roll': {
        const to = snap(this.#content.rows[drag.row].grid, time)
        drag.to = to && gridTime(to) > gridTime(drag.from) ? to : null
        break
      }
      case 'move': {
        const { grid } = this.#content.rows[drag.row]
        const at = snap(grid, time)
        const beat = at && grid.beatAt(at)
        if (beat === null) break
        // Whole grid steps from where the press snapped.
        const beats = Math.round((beat - drag.from) / grid.stepBeats) * grid.stepBeats
        if ((beats === 0) !== (drag.beats === 0)) this.#chartChanged = true
        drag.beats = beats
        break
      }
      case 'resize': {
        const { note } = drag
        const to = snap(this.#content.rows[drag.row].grid, carried(note.endTime))
        drag.to = to && gridTime(to) > note.time && Math.abs(gridTime(to) - note.endTime) > 1e-6 ? to : null
        break
      }
      case 'command':
        drag.to = this.#commandTarget(drag.command, carried(drag.command.time))
        break
      case 'tap':
        this.#cancel()
        break
      case 'box':
        break
    }
  }

  /** The grid step a dragged command would go to on its route (a measure's start for #MEASURE); null where nothing would change. */
  #commandTarget(command: ChartCommand, time: number): GridPosition | null {
    const { rows, shown, branching } = this.#content
    const { grid } = command.branchId >= 0 && branching ? rows[command.route] : shown
    let at = snap(grid, time)
    if (!at) return null
    if (command.name === '#MEASURE') at = { ...at, step: 0 }
    return Math.abs(gridTime(at) - command.time) < 1e-6 ? null : at
  }

  #up(e: PointerEvent): void {
    this.#touchEnded(e)
    if (!this.#press || this.#press.pointer !== e.pointerId) return
    const drag = this.#drag
    const press = this.#press
    const point = this.#point(e)
    this.#hover = e.pointerType === 'touch' ? null : point
    // Over before its change is made: the change reads the chart again, which gives up a drag.
    const { division, rows } = this.#content
    this.#end()
    const { do: act } = this.#store
    switch (drag?.kind) {
      case 'roll': {
        // A click without a drag gives the shortest roll.
        const to = drag.to ?? nextStep(rows[drag.row].grid, drag.from)
        this.#edit(() => act.placeNote(drag.from, to))
        break
      }
      case 'tap':
        this.#edit(() => act.placeNote(drag.at, null))
        break
      case 'move':
        if (drag.beats !== 0) this.#edit(() => act.moveSelection(Math.round((drag.beats * division) / 4), rows[drag.row].route))
        break
      case 'resize': {
        const { note, to, row } = drag
        if (to) this.#edit(() => act.resizeRoll(note, to, rows[row].route))
        break
      }
      case 'command': {
        const { command, to } = drag
        if (to) this.#edit(() => act.moveCommand(command, to))
        break
      }
      case 'box':
        if (press.moved) {
          const time = timeOf(this.#view, point.x)
          const box = { from: Math.min(time, drag.time), to: Math.max(time, drag.time), top: Math.min(drag.y, point.y), bottom: Math.max(drag.y, point.y) }
          act.select(notesInBox(this.#view, this.#content, box), drag.add)
        }
        break
    }
  }

  #touchEnded(e: PointerEvent): void {
    this.#touches.delete(e.pointerId)
    clearTimeout(this.#holding)
    if (this.#touches.size < 2) this.#pinch = null
  }

  /** The system took the pointer away: nothing is changed. */
  #lost(e: PointerEvent): void {
    this.#touchEnded(e)
    if (this.#press?.pointer === e.pointerId && this.#drag) this.#cancel()
  }

  #end(): void {
    const press = this.#press
    if (this.#drag?.kind === 'move') this.#chartChanged = true
    this.#drag = null
    this.#press = null
    if (press && this.#el.host.hasPointerCapture(press.pointer)) this.#el.host.releasePointerCapture(press.pointer)
    this.#showCursor()
    this.#ask()
  }

  #cancel(): void {
    if (this.#press) this.#end()
  }

  #left(): void {
    if (this.#drag) return
    this.#hover = null
    this.#ask()
  }

  #showCursor(): void {
    if (this.#hover) this.#el.host.style.cursor = this.#cursor(this.#hover)
  }

  #edge(): number {
    const kind = this.#drag?.kind
    if (!kind || kind === 'pan' || kind === 'tap' || !this.#press?.moved || !this.#hover) return 0
    return edgeSpeed(this.#view, this.#hover.x)
  }

  #double(e: MouseEvent): void {
    const point = this.#point(e)
    const zone = zoneAt(this.#view, point.x, point.y)
    const { do: act } = this.#store
    if (zone.kind === 'commands') {
      const command = commandsAt(this.#view, this.#content, this.#marks.labels, point.x, point.y)[0]
      if (!command) return
      if (command.value !== '') this.#edit(() => void act.editCommand(command))
      else act.revealCommand(command)
    } else if (zone.kind === 'row') {
      const branch = flagAt(this.#marks.flags, point.x, point.y)
      if (branch) this.#edit(() => void act.editBranch(branch))
      else if (this.#store.getState().tool === null && onNotes(this.#view, zone.row, point.y)) {
        const note = noteAt(this.#view, this.#content.rows[zone.row], point.x)
        if (note) act.reveal(note)
      }
    }
  }

  #wheel(e: WheelEvent): void {
    e.preventDefault()
    const point = this.#point(e)
    const unit = e.deltaMode === WheelEvent.DOM_DELTA_LINE ? 20 : e.deltaMode === WheelEvent.DOM_DELTA_PAGE ? this.#view.width : 1
    if (e.ctrlKey || e.metaKey) {
      // A trackpad's pinch comes as many small steps, a wheel's notch as one of a hundred.
      const step = Math.min(Math.max(e.deltaY * unit, -24), 24)
      this.#setView(zoomAbout(this.#view, point.x, Math.exp(-step * 0.0075)))
    } else this.#setView(pan(this.#view, (Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY) * unit, this.#content.from, this.#content.to))
    this.#hover = point
    this.#dragTo(point)
    this.#showCursor()
  }

  #pinchOfWebKit(): void {
    if (!('GestureEvent' in window)) return
    const { host } = this.#el
    let scale = 1
    const start = (e: Event) => {
      e.preventDefault()
      scale = 1
    }
    const change = (e: Event) => {
      e.preventDefault()
      // Fingers on the glass are followed one by one already.
      if (this.#touches.size > 0) return
      const gesture = e as GestureEvent
      this.#setView(zoomAbout(this.#view, this.#point(gesture).x, gesture.scale / scale))
      scale = gesture.scale
    }
    host.addEventListener('gesturestart', start)
    host.addEventListener('gesturechange', change)
    this.#stops.push(() => {
      host.removeEventListener('gesturestart', start)
      host.removeEventListener('gesturechange', change)
    })
  }

  // ---- The menus

  /** The menu's key: it is about the playhead's place and the selection. */
  menuByKey(): readonly MenuEntry[] {
    const { shown } = this.#content
    return noteMenu(this.#store, this.#edit, shown.route, null, snap(shown.grid, this.#store.getState().playhead))
  }

  /** The menu for a right click (or a finger held), or null when the click did something itself: a note tool takes the note away. */
  menu(e: { clientX: number; clientY: number }): readonly MenuEntry[] | null {
    const { x, y } = this.#point(e)
    clearTimeout(this.#holding)
    this.#cancel()
    const { do: act } = this.#store
    const { tool, selected } = this.#store.getState()
    const zone = zoneAt(this.#view, x, y)
    if (zone.kind === 'header') return null
    if (zone.kind === 'ruler') {
      // The playhead goes there, and the menu is about that place.
      act.seek(timeOf(this.#view, x))
      return [startHere(this.#store, this.#edit)]
    }
    if (zone.kind === 'commands') {
      const at = snap(this.#content.shown.grid, timeOf(this.#view, x))
      return commandMenu(this.#store, this.#edit, commandsAt(this.#view, this.#content, this.#marks.labels, x, y), at)
    }
    const branch = flagAt(this.#marks.flags, x, y)
    if (branch) return branchMenu(this.#store, this.#edit, branch)
    const row = this.#content.rows[zone.row]
    const note = noteAt(this.#view, row, x)
    if (tool !== null && note) {
      this.#edit(() => act.removeNote(note))
      return null
    }
    const picked = note && onNotes(this.#view, zone.row, y) ? note : null
    if (picked && !selected.has(picked)) act.select([picked])
    return noteMenu(this.#store, this.#edit, row.route, picked, this.#snap(zone.row, x))
  }

  // ---- The keys

  /** True when the key was the timeline's. */
  key(e: KeyboardEvent): boolean {
    if (e.altKey) return false
    const { do: act } = this.#store
    const state = this.#store.getState()
    const { shown } = this.#content
    const some = state.selected.size > 0
    const name = keyName(e)
    if (e.ctrlKey || e.metaKey) {
      if (e.shiftKey) return false
      switch (name) {
        case 'A':
          act.selectAll()
          return true
        case 'C':
          act.copySelection(shown.route)
          return true
        case 'X':
          this.#edit(() => act.cutSelection(shown.route))
          return true
        case 'V': {
          // At the pointer when it is over a row, else at the playhead.
          const over = this.#hover && zoneAt(this.#view, this.#hover.x, this.#hover.y)
          const at = this.#hover && over?.kind === 'row' ? this.#snap(over.row, this.#hover.x) : snap(shown.grid, state.playhead)
          if (at) this.#edit(() => act.paste(at))
          return true
        }
        default:
          return false
      }
    }
    switch (e.key) {
      case ' ':
        if (!e.repeat) act.togglePlay()
        return true
      case 'Escape':
        if (this.#drag) this.#cancel()
        else act.clearSelection()
        return true
      case 'Delete':
      case 'Backspace':
        if (some) this.#edit(() => act.deleteSelection())
        return true
      case 'ArrowLeft':
      case 'ArrowRight': {
        const steps = e.key === 'ArrowLeft' ? -1 : 1
        if (some) {
          this.#edit(() => act.moveSelection(steps, shown.route))
          this.#show(this.#store.getState().selected)
        } else act.seek(stepTime(shown.grid, state.playhead, steps, bpmAt(this.#content, state.playhead)))
        return true
      }
    }
    const tool = e.shiftKey ? undefined : TOOLS.find((one) => one.key === name)
    if (!tool) return false
    this.#take(tool.kind)
    return true
  }

  /** With notes selected under Select, a note key changes their kind. */
  #take(tool: Tool): void {
    const { selected, tool: now } = this.#store.getState()
    if (selected.size > 0 && now === null && tool !== null) this.#edit(() => this.#store.do.changeSelectionKind(tool))
    else this.#store.do.setTool(tool)
  }

  /** Notes moved by the keys are kept in view. */
  #show(notes: ReadonlySet<ChartNote>): void {
    let from = Infinity
    let to = -Infinity
    for (const note of notes) {
      from = Math.min(from, note.time)
      to = Math.max(to, note.endTime)
    }
    const view = this.#view
    const margin = 30 / view.scale
    if (notes.size === 0 || to - from + 2 * margin > span(view)) return
    if (from < view.start + margin) this.#setView({ ...view, start: from - margin })
    else if (to > endTime(view) - margin) this.#setView({ ...view, start: to + margin - span(view) })
  }
}

/** The key's letter or digit: as typed, else (an input method, another alphabet) as printed on it. */
function keyName(e: KeyboardEvent): string {
  if (/^[0-9a-z]$/i.test(e.key)) return e.key.toUpperCase()
  return /^(?:Digit|Numpad|Key)([0-9A-Z])$/.exec(e.code)?.[1] ?? ''
}
