// The open chart's store (the old app's EditorViewModel.cs). The code is the chart: every part
// draws the language's analysis of the text, and timeline edits come back as text edits the code
// editor applies (so undo covers them).

import type { Player } from 'otview'
import { NoteKind, resolveRoute } from 'tjaparser'
import { createStore } from 'zustand/vanilla'
import { encodingName, readText } from '@/app/encoding'
import { language as interfaceLanguage, plural, t } from '@/i18n'
import { MeasureGrid, findBranch, findCommand, gridFraction, isLongKind, placeOf, routeWrittenAt, timeWrittenAt } from '@/model/grid'
import { applyEdits, orderedEdits, withOneNewline } from '@/model/text'
import type { BranchRoute, ChartAnalysis, ChartNote, ChartEventKind, EditResult, GridPosition, NotePlacement, Severity, TextEdit } from '@/model/types'
import { useSettings, type Settings } from '@/store/settings'
import { createTja } from '@/tja'
import type { ChartHost } from './editor'
import { decodeSong } from './song'
import type { CodeHandle, DialogRequest, EditorActions, EditorState, EditorStore } from './types'

/** How long typing rests before the text is read again. */
const ANALYSIS_DELAY = 180
/** Playback goes on this long after the chart's end. */
const AFTER_END = 2

/** Copied notes, for any chart opened after too: beats from the first, and a long note's length in beats. */
type Copied = { beat: number; kind: NoteKind; length: number | null; partner: boolean }
let clipboard: readonly Copied[] = []

/**
 * Selected notes as their places, since every edit reads the chart again and makes new notes. By
 * their name: equal fractions are the same number however many slots they are counted in.
 */
type Place = { measure: number; fraction: number }
type Selection = ReadonlyMap<string, Place>
const nameOf = (place: Place) => `${place.measure}:${place.fraction}`
const selectionOf = (places: Iterable<Place>): Selection => new Map([...places].map((place) => [nameOf(place), place]))

const severity: Record<Severity, number> = { error: 0, warning: 1, information: 2 }
const NOTHING: ReadonlySet<ChartNote> = new Set()
const EMPTY: ChartAnalysis = {
  text: '',
  blocks: [],
  block: -1,
  chart: null,
  hasErrors: false,
  measures: [],
  diagnostics: [],
  title: '',
  audio: null,
  lyrics: [],
  movie: null,
  picture: null,
  scenePreset: null,
  sourceOf: () => null,
  tailOf: () => null,
  commands: [],
  branches: [],
  startLine: 0,
  endLine: 0,
}

const PROMPTED: Partial<Record<ChartEventKind, (at: GridPosition) => string>> = {
  tempo: (at) => String(Math.round(at.measure.bpm * 1000) / 1000),
  scroll: () => '1',
  measure: () => '4/4',
  delay: () => '0',
}

const SWAPPED: Partial<Record<NoteKind, NoteKind>> = {
  [NoteKind.Don]: NoteKind.Ka,
  [NoteKind.Ka]: NoteKind.Don,
  [NoteKind.BigDon]: NoteKind.BigKa,
  [NoteKind.BigKa]: NoteKind.BigDon,
}

/** A time of the song as minutes, seconds and milliseconds: 01:02.345. */
export function clock(seconds: number): string {
  const ms = Math.abs(Math.round(seconds * 1000))
  const pad = (value: number, digits: number) => String(Math.floor(value)).padStart(digits, '0')
  return `${seconds < 0 && ms > 0 ? '-' : ''}${pad(ms / 60000, 2)}:${pad((ms / 1000) % 60, 2)}.${pad(ms % 1000, 3)}`
}

const words = (error: unknown) => (error instanceof Error && error.message ? error.message : String(error))
const fileName = (path: string) => path.split(/[\\/]/).at(-1) ?? path
/** The row a note's grid is of: its own route's, or for a common note the one it was taken on. */
const routeOf = (note: ChartNote, row: BranchRoute) => (note.branchId >= 0 ? note.route : row)

const nextFrame = (run: () => void): (() => void) => {
  if (typeof requestAnimationFrame === 'function') {
    const id = requestAnimationFrame(run)
    return () => cancelAnimationFrame(id)
  }
  const id = setTimeout(run, 16)
  return () => clearTimeout(id)
}

export async function createEditor(host: ChartHost): Promise<EditorStore> {
  const language = createTja()
  const wordsOf = (settings: Settings) => (settings.messageLanguage === 'ui' ? interfaceLanguage(settings.language) : settings.messageLanguage)
  const settings = useSettings.getState()
  language.messageLanguage = wordsOf(settings)

  const bytes = await host.readChart()
  const read = bytes ? readText(bytes) : { text: language.createTemplate(host.name, null), encoding: 'utf-8', converted: false }
  const fileText = withOneNewline(read.text)
  const text = host.unsaved == null ? fileText : withOneNewline(host.unsaved)
  /** Saving writes UTF-8: a file in another encoding is unsaved from the start, if it can be saved. */
  const converts = read.converted && !host.readOnly
  /** What the file has, as this editor would write it; null while saving changes its encoding. */
  let saved: string | null = converts ? null : fileText

  const encodingShown = (of: { encoding: string; converted: boolean }) => (of.converted ? `${encodingName(of.encoding)} → UTF-8` : 'UTF-8')
  const store = createStore<EditorState>()(() => ({
    projectName: host.name,
    filePath: host.path,
    encoding: encodingShown(read),
    hosted: host.hosted,
    readOnly: host.readOnly,
    text,
    dirty: text !== saved,
    analysis: EMPTY,
    chartIsCurrent: false,
    revision: 0,
    block: Math.max(0, host.lastBlock),
    diagnostics: [],
    summary: '',
    caret: { line: 1, column: 1 },
    playhead: 0,
    playheadBy: 'seek',
    playing: false,
    route: 0,
    division: settings.division,
    tool: NoteKind.Don,
    selected: NOTHING,
    message: converts ? t('ConvertedOnSave', encodingName(read.encoding)) : null,
    audio: { kind: 'none' },
    song: null,
    songBytes: null,
    showProblems: true,
    dialog: null,
    play: null,
    exporting: false,
  }))

  // ---- Changes. Whatever one action does to the state is told of once, when it is all done:
  // `now()` is the state as it is being made. What the state asks of the host and the player
  // follows from what changed.

  let draft: EditorState | null = null
  let disposed = false
  const now = () => draft ?? store.getState()

  function change<T>(work: () => T): T {
    if (draft) return work()
    const before = store.getState()
    draft = { ...before }
    try {
      return work()
    } finally {
      const after: EditorState = draft
      draft = null
      if ((Object.keys(after) as (keyof EditorState)[]).some((key) => !Object.is(after[key], before[key]))) {
        store.setState(after, true)
        settle(before, after)
      }
    }
  }

  const set = (patch: Partial<EditorState>) => change(() => void Object.assign(draft!, patch))
  const say = (message: string | null) => set({ message })

  function settle(before: EditorState, after: EditorState): void {
    if (after.block !== before.block) host.blockChanged(after.block)
    if (after.dirty !== before.dirty) host.dirtyChanged(after.dirty)
    if (after.playhead !== before.playhead && after.playheadBy !== 'play') player?.seek(after.playhead)
  }

  // ---- The text and its analysis

  let code: CodeHandle | null = null
  let stale = false
  let timer: ReturnType<typeof setTimeout> | undefined
  /** The code editor is applying a change of ours: the caret it moves chooses nothing. */
  let applying = false
  /** The caret moved in a text not read yet: the playhead follows it once it is. */
  let caretWaits = false

  function textChanged(next: string): void {
    if (next === now().text) return
    set({ text: next, dirty: next !== saved })
    stale = true
    clearTimeout(timer)
    timer = setTimeout(() => change(fresh), ANALYSIS_DELAY)
  }

  /** Brings the analysis up to the text (timeline edits need exact places). */
  function fresh(): void {
    if (!stale) return
    analyse(now().block)
    if (!caretWaits) return
    caretWaits = false
    if (!now().playing) followCaret()
  }

  function analyse(block: number): void {
    clearTimeout(timer)
    stale = false
    const state = now()
    const found = language.analyze(state.text, block)
    const kept = found.chart === null && state.analysis.chart !== null && state.analysis.block === found.block
    const analysis = kept ? keep(state.analysis, found) : found
    if (analysis.block !== state.analysis.block) selection = new Map()
    set({
      analysis,
      // The reader reads on past errors, but edits must land where it reads cleanly.
      chartIsCurrent: found.chart !== null && !found.hasErrors,
      revision: state.revision + 1,
      block: found.block >= 0 ? found.block : state.block,
      diagnostics: [...found.diagnostics].sort((a, b) => severity[a.severity] - severity[b.severity]),
      summary: language.summaries(state.text).find((s) => s.block === found.block)?.text ?? '',
    })
    resolveSelection()
    loadSong(analysis.audio)
  }

  /** The problems of a text that has no chart with the last good chart, which edits must not touch. */
  function keep(good: ChartAnalysis, failed: ChartAnalysis): ChartAnalysis {
    const { chart, measures, sourceOf, tailOf, commands, branches, startLine, endLine } = good
    return { ...failed, chart, hasErrors: true, measures, sourceOf, tailOf, commands, branches, startLine, endLine }
  }

  /** A little before the first note, or zero. */
  function startTime(): number {
    const first = now().analysis.chart?.notes[0]
    return first ? Math.min(0, first.time - 1) : 0
  }

  /** The caret's own chart and, in a branch, its route are shown, and the playhead is at its slot. */
  function followCaret(): void {
    const { line, column } = now().caret
    const block = now().analysis.blocks.findLastIndex((b) => b.startLine <= line)
    set({ playheadBy: 'caret' })
    if (block >= 0 && block !== now().block) analyse(block)
    const { analysis, route } = now()
    if (line < analysis.startLine || line > analysis.endLine) return
    // In another route of a branch than the one shown: that route is shown, so that the slot at the
    // playhead is the one the caret is on. (Not when the route shown already plays this one, for a
    // branch that does not have it.)
    const written = routeWrittenAt(analysis, line)
    const branch = written && analysis.chart?.branches[written.branchId]
    if (branch && resolveRoute(branch, route) !== written.route) set({ route: written.route })
    const time = timeWrittenAt(analysis, line, column)
    if (time !== null) set({ playhead: time })
  }

  function caretMoved(line: number, column: number, movePlayhead: boolean): void {
    const { caret, playing } = now()
    if (caret.line !== line || caret.column !== column) set({ caret: { line, column } })
    if (applying) return
    if (!movePlayhead || playing) caretWaits = false
    else if (stale) caretWaits = true
    else followCaret()
  }

  /** Text edits of the present analysis, as one undoable change; false when they are refused. */
  function apply(result: EditResult): boolean {
    if (result.ok && result.edits.length > 0 && now().readOnly) say(t('ChartReadOnly'))
    else if (!result.ok) say(result.error)
    else {
      say(null)
      if (result.edits.length > 0) write(result.edits)
      return true
    }
    return false
  }

  function write(edits: readonly TextEdit[]): void {
    const { text } = now()
    if (code) {
      applying = true
      try {
        code.apply(orderedEdits(text, edits))
      } finally {
        applying = false
      }
    } else textChanged(applyEdits(text, edits))
    fresh()
  }

  // ---- Selection

  let selection: Selection = new Map()

  function keyOf(note: ChartNote, analysis = now().analysis): Place | null {
    const place = placeOf(analysis, note)
    return place && { measure: place.measure.index, fraction: place.fraction }
  }
  const keyAt = (at: GridPosition): Place => ({ measure: at.measure.index, fraction: gridFraction(at) })

  /** The note at a place now, if there is one. */
  function noteAt({ measure, fraction }: Place): ChartNote | null {
    const slots = now().analysis.measures[measure]?.slots ?? []
    const slot = Math.round(fraction * slots.length)
    return Math.abs(slot / slots.length - fraction) < 1e-9 ? (slots[slot]?.note ?? null) : null
  }

  function resolveSelection(): void {
    const notes = [...selection.values()].flatMap((key) => noteAt(key) ?? [])
    if (notes.length > 0 || now().selected.size > 0) set({ selected: notes.length > 0 ? new Set(notes) : NOTHING })
  }

  function select(places: Iterable<Place>): void {
    selection = selectionOf(places)
    resolveSelection()
  }

  // ---- Edits of notes. Those asking may still hold an analysis from before the text was read
  // again: their notes and places are found in the present one.

  function present(at: GridPosition): GridPosition | null {
    const { measures } = now().analysis
    const { measure } = at
    if (measures.includes(measure)) return at
    const same = measures.find((m) => m.index === measure.index && m.branchId === measure.branchId && m.route === measure.route)
    return same ? { ...at, measure: same } : null
  }

  function ready(refusal: 'FixErrorsFirst' | 'FixErrorsTimeline' = 'FixErrorsFirst'): boolean {
    fresh()
    if (now().chartIsCurrent) return true
    say(t(refusal))
    return false
  }

  /** The note after bringing the analysis up to date, or null when it is not there any more. */
  function readyNote(note: ChartNote): ChartNote | null {
    const before = now().analysis
    if (!ready()) return null
    if (placeOf(now().analysis, note)) return note
    const key = keyOf(note, before)
    const found = key && noteAt(key)
    if (found?.kind === note.kind) return found
    say(t('NoteNotInText'))
    return null
  }

  const grid = (route: BranchRoute) => new MeasureGrid(now().analysis, route, now().division)

  /** The grid each note is on, made once a route: a selection may be the whole chart. */
  function grids(row: BranchRoute): (note: ChartNote) => MeasureGrid {
    const made = new Map<BranchRoute, MeasureGrid>()
    return (note) => {
      const route = routeOf(note, row)
      let found = made.get(route)
      if (!found) made.set(route, (found = grid(route)))
      return found
    }
  }

  /** Edits, after which the notes placed are what is selected. */
  function place(remove: readonly ChartNote[], places: readonly NotePlacement[]): void {
    const result = language.editing.edit(now().analysis, remove, places)
    if (!apply(result)) return
    select(places.map((p) => keyAt(p.at)))
  }

  /** Each selected note again, moved by some beats and snapped to the grid, or another kind where it is. */
  function replace(pick: (note: ChartNote) => boolean, beats: number, row: BranchRoute, kindOf: (note: ChartNote) => NoteKind): void {
    if (!ready()) return
    const notes = [...now().selected].filter(pick)
    const gridOf = grids(row)
    const places: NotePlacement[] = []
    for (const note of notes) {
      const { analysis } = now()
      const kind = kindOf(note)
      const route = routeOf(note, row)
      const on = gridOf(note)
      /** The place moved; one that is not moved stays exactly where it is, on the grid or not. */
      const moved = (tail: boolean): GridPosition | null => {
        if (beats === 0) {
          const at = placeOf(analysis, note, tail)
          return at && { measure: at.measure, step: at.slot, steps: at.measure.slots.length, route }
        }
        const beat = on.beatOf(note, tail)
        return beat === null ? null : on.at(beat + beats)
      }
      const at = moved(false)
      if (!at) return say(t('MoveOut'))
      const end = isLongKind(kind) ? moved(true) : null
      if (!end && isLongKind(kind)) return say(t('RollEndOffGrid'))
      places.push({ at, kind, end, partner: note.partner })
    }
    if (places.length > 0) place(notes, places)
  }

  function copySelection(row: BranchRoute): void {
    fresh()
    const items: Copied[] = []
    const gridOf = grids(row)
    for (const note of now().selected) {
      const on = gridOf(note)
      const beat = on.beatOf(note)
      if (beat === null) continue
      const tail = isLongKind(note.kind) ? on.beatOf(note, true) : null
      items.push({ beat, kind: note.kind, length: tail === null ? null : tail - beat, partner: note.partner })
    }
    if (items.length === 0) return
    const first = items.reduce((least, item) => Math.min(least, item.beat), Infinity)
    clipboard = items.map((i) => ({ ...i, beat: i.beat - first })).sort((a, b) => a.beat - b.beat)
    say(plural('CopiedNotes', clipboard.length))
  }

  function deleteSelection(): void {
    if (now().selected.size > 0 && ready()) place([...now().selected], [])
  }

  function paste(at: GridPosition): void {
    if (clipboard.length === 0) return say(t('NothingCopied'))
    if (!ready()) return
    const to = present(at)
    const on = grid(at.route)
    const start = to && on.beatAt(to)
    if (start === null) return
    const places: NotePlacement[] = []
    for (const { beat, kind, length, partner } of clipboard) {
      const head = on.at(start + beat)
      const end = length === null ? null : on.at(start + beat + length)
      if (!head || (length !== null && !end)) return say(t('PastePastEnd'))
      places.push({ at: head, kind, end, partner })
    }
    place([], places)
  }

  // ---- The song

  /** The song asked for last, as the chart names it; undefined before the first. */
  let songFile: string | null | undefined
  let songLoad = 0

  function loadSong(file: string | null): void {
    if (file === songFile) return
    songFile = file
    const load = ++songLoad
    set({ audio: file === null ? { kind: 'none' } : { kind: 'loading', file }, song: null, songBytes: null })
    if (file !== null) void readSong(file, () => load === songLoad && !disposed)
  }

  async function readSong(file: string, wanted: () => boolean): Promise<void> {
    const tell = (patch: Partial<EditorState>) => wanted() && set(patch)
    try {
      const bytes = await host.readFile(file)
      if (!bytes) return void tell({ audio: { kind: 'missing', file } })
      const songBytes = new Uint8Array(bytes).buffer
      const song = await decodeSong(songBytes)
      tell({ audio: { kind: 'ready', file, seconds: song.duration }, song, songBytes })
    } catch (error) {
      console.warn(`${file} could not be read as a song.`, error)
      tell({ audio: { kind: 'failed', file } })
    }
  }

  // ---- Playback. The player's time is the clock; without a player (or where it may not be heard)
  // the page's own clock runs from where the playhead was.

  let player: Player | null = null
  let cancelFrame: (() => void) | null = null
  /** What moves the playhead: nothing yet while the player starts. */
  let running: 'starting' | 'player' | { from: number; at: number } = 'starting'

  function run(): void {
    const from = now().playhead
    const by = player
    if (!by?.state.info) running = { from, at: performance.now() }
    else {
      running = 'starting'
      by.seek(from)
      void by.start().then(() => {
        if (running !== 'starting' || player !== by) return
        // Paused again before it began.
        if (!now().playing) return by.pause()
        running = by.state.playing ? 'player' : { from: now().playhead, at: performance.now() }
      })
    }
  }

  function frame(): void {
    cancelFrame = nextFrame(frame)
    const { chart } = now().analysis
    if (!chart) return stop()
    if (running === 'starting') return
    // At its end the player stops by itself.
    if (running === 'player' && !player?.state.playing) return stop()
    const playhead = running === 'player' ? player!.time : running.from + (performance.now() - running.at) / 1000
    set({ playhead, playheadBy: 'play' })
    if (playhead > chart.duration + AFTER_END) stop()
  }

  function start(): void {
    fresh()
    const { analysis, playhead } = now()
    if (!analysis.chart || now().playing) return
    if (playhead >= analysis.chart.duration) set({ playhead: startTime(), playheadBy: 'seek' })
    set({ playing: true })
    run()
    cancelFrame = nextFrame(frame)
  }

  function stop(): void {
    if (!now().playing) return
    cancelFrame?.()
    cancelFrame = null
    if (player?.state.playing) player.pause()
    set({ playing: false })
  }

  function seek(time: number): void {
    caretWaits = false
    set({ playhead: time, playheadBy: 'seek' })
    if (typeof running === 'object') running = { from: time, at: performance.now() }
  }

  /**
   * The shown block from its start: its #START and first measure in view with the caret at that
   * measure, also when the playhead is there already and nothing else would move the code.
   */
  function toBlockStart(): void {
    fresh()
    const { startLine, measures } = now().analysis
    const first = measures.at(0)
    const span = first && (first.slots.at(0)?.source ?? first.comma)
    if (startLine > 0) code?.reveal(startLine, 1)
    if (span) code?.reveal(span.line, span.column, true)
    // Last: the caret put there took the playhead along as its own move.
    seek(first?.time ?? startTime())
  }

  // ---- Dialogs

  /** Asks in a dialog; closing it any other way is `closeDialog`'s answer. */
  function question<V>(make: (resolve: (value: V) => void) => DialogRequest): Promise<V> {
    return new Promise((resolve) => {
      const request: DialogRequest = make((value) => {
        if (now().dialog === request) set({ dialog: null })
        resolve(value)
      })
      ask(request)
    })
  }

  function ask(dialog: DialogRequest): void {
    closeDialog()
    set({ dialog })
  }

  function closeDialog(): void {
    const { dialog } = now()
    if (!dialog) return
    set({ dialog: null })
    // After an answer given together with the closing, which then counts.
    queueMicrotask(() => {
      if (dialog.kind === 'confirmLeave') dialog.resolve('cancel')
      else if (dialog.kind === 'notice') dialog.resolve()
      else if (dialog.kind === 'confirm') dialog.resolve(false)
      else dialog.resolve(null)
    })
  }

  // ---- The file

  let saving = false

  async function save(): Promise<boolean> {
    if (saving) return false
    if (now().readOnly) {
      say(t('ChartReadOnly'))
      return false
    }
    saving = true
    const sent = now().text
    if (host.hosted) say(t('SavingToSite'))
    try {
      const refused = await host.saveChart(sent)
      if (refused) {
        say(refused.message ?? null)
        if (refused.line && refused.line > 0) code?.reveal(refused.line, 1, true)
        return false
      }
      saved = sent
      // Typing that went on meanwhile is still unsaved.
      set({ dirty: now().text !== sent, encoding: 'UTF-8', message: host.hosted ? t('SavedToSite') : t('Saved', fileName(host.path)) })
      return true
    } catch (error) {
      say(null)
      await question<void>((resolve) => ({ kind: 'notice', title: t('CouldNotSave'), text: words(error), resolve }))
      return false
    } finally {
      saving = false
    }
  }

  async function reopenWith(encoding: string): Promise<void> {
    const name = encodingName(encoding)
    if (now().dirty && saved !== null) {
      const yes = await question<boolean>((resolve) => ({
        kind: 'confirm',
        title: t('ReopenTitle'),
        text: t('ReopenDiscards', fileName(host.path), name),
        yes: t('ReopenWith', name),
        resolve,
      }))
      if (!yes) return
    }
    let again: ReturnType<typeof readText>
    try {
      const bytes = await host.readChart()
      if (!bytes) return
      again = readText(bytes, encoding)
    } catch (error) {
      return say(words(error))
    }
    change(() => {
      const next = withOneNewline(again.text)
      const converts = again.converted && !host.readOnly
      saved = converts ? null : next
      const { text } = now()
      // One change that can be undone, as the timeline's are.
      if (next !== text) write([{ line: 1, column: 1, length: text.length, newText: next }])
      set({ encoding: encodingShown(again), dirty: now().text !== saved, message: converts ? t('ConvertedOnSave', name) : null })
    })
  }

  let followed = { messages: language.messageLanguage, interface: interfaceLanguage(settings.language) }

  function settingsChanged(next: Settings): void {
    const words = { messages: wordsOf(next), interface: interfaceLanguage(next.language) }
    if (words.messages === followed.messages && words.interface === followed.interface) return
    followed = words
    language.messageLanguage = words.messages
    analyse(now().block)
  }
  const unsubscribe = useSettings.subscribe((next) => change(() => settingsChanged(next)))

  // ---- What can be done

  const actions: EditorActions = {
    attachCode(handle) {
      code = handle
    },
    textChanged: (next) => change(() => textChanged(next)),
    caretMoved: (line, column, movePlayhead = true) => change(() => caretMoved(line, column, movePlayhead)),
    undo: () =>
      change(() => {
        code?.undo()
        fresh()
      }),
    redo: () =>
      change(() => {
        code?.redo()
        fresh()
      }),
    find: () => code?.find(),
    format: () =>
      change(() => {
        fresh()
        const action = language.format(now().text)
        if (action) actions.run(action)
        else say(t('AlreadyFormatted'))
      }),
    actionsAt: (line, column) =>
      change(() => {
        fresh()
        return language.actions(now().analysis, line, column)
      }),
    run: (action) =>
      change(() => {
        if (apply({ ok: true, edits: action.edits }) && action.edits.length > 0) say(action.title)
      }),
    reveal(note) {
      const span = now().analysis.sourceOf(note)
      if (span) code?.reveal(span.line, span.column)
    },
    revealCommand: ({ source }) => code?.reveal(source.line, source.column),
    goTo({ source }) {
      if (source.line > 0) code?.reveal(source.line, Math.max(1, source.column), true)
    },
    toggleProblems: () => set({ showProblems: !now().showProblems }),

    attachPlayer(next) {
      if (next === player) return
      if (now().playing && player?.state.playing) player.pause()
      player = next
      if (now().playing) run()
      else player?.seek(now().playhead)
    },
    togglePlay: () => change(() => (now().playing ? stop() : start())),
    rewind: () => change(() => seek(startTime())),
    seek: (time) => change(() => seek(time)),
    playScene: (from) =>
      change(() => {
        fresh()
        if (!now().analysis.chart?.notes.length) return say(t('NothingToPlay'))
        stop()
        set({ play: { from: from === 'here' ? now().playhead : startTime(), auto: false }, message: null })
      }),
    closePlay: () => set({ play: null }),
    setRoute: (route) => set({ route }),
    setBlock: (block) =>
      change(() => {
        if (!now().analysis.blocks[block]) return
        if (block === now().block) return toBlockStart()
        analyse(block)
        // Chosen by hand: the caret goes into it, at the playhead.
        caretWaits = false
        set({ playheadBy: 'seek' })
      }),

    setTool: (tool) => set({ tool }),
    setDivision: (division) => set({ division }),
    select: (notes, add = false) =>
      change(() => {
        select([...(add ? selection.values() : []), ...[...notes].flatMap((note) => keyOf(note) ?? [])])
      }),
    toggleSelected: (note) =>
      change(() => {
        const key = keyOf(note)
        if (!key) return
        const next = new Map(selection)
        if (!next.delete(nameOf(key))) next.set(nameOf(key), key)
        select(next.values())
      }),
    clearSelection: () => change(() => select([])),
    selectAll: () => actions.select(now().analysis.chart?.notes ?? []),
    moveSelection: (steps, row) =>
      change(() => {
        if (now().selected.size > 0 && steps !== 0) replace(() => true, (steps * 4) / now().division, row, (n) => n.kind)
      }),
    deleteSelection: () => change(deleteSelection),
    changeSelectionKind: (kind) =>
      change(() => {
        const changes = (note: ChartNote) => isLongKind(note.kind) === isLongKind(kind) && note.kind !== kind
        if ([...now().selected].some(changes)) replace(changes, 0, now().route, () => kind)
        else say(t(isLongKind(kind) ? 'OnlyLongToLong' : 'OnlyShortToShort'))
      }),
    swapSelectionColour: () => change(() => replace((note) => SWAPPED[note.kind] !== undefined, 0, now().route, (note) => SWAPPED[note.kind]!)),
    copySelection: (row) => change(() => copySelection(row)),
    cutSelection: (row) =>
      change(() => {
        copySelection(row)
        deleteSelection()
      }),
    canPaste: () => clipboard.length > 0,
    paste: (at) => change(() => paste(at)),
    placeNote: (at, end) =>
      change(() => {
        const { tool } = now()
        if (tool === null || !ready('FixErrorsTimeline')) return
        const to = present(at)
        const last = end && present(end)
        if (to) apply(language.editing.edit(now().analysis, [], [{ at: to, kind: tool, end: last }]))
      }),
    removeNote: (note) =>
      change(() => {
        const found = readyNote(note)
        if (found) apply(language.editing.edit(now().analysis, [found], []))
      }),
    resizeRoll: (note, end, row) =>
      change(() => {
        const roll = readyNote(note)
        const at = roll && placeOf(now().analysis, roll)
        const to = present(end)
        if (!at || !to || !isLongKind(roll.kind)) return
        const head = { measure: at.measure, step: at.slot, steps: at.measure.slots.length, route: routeOf(roll, row) }
        place([roll], [{ at: head, kind: roll.kind, end: to }])
      }),

    async insertEvent(at, kind) {
      if (!change(() => ready())) return
      const initial = PROMPTED[kind]?.(at)
      const value = initial === undefined ? null : await question<string | null>((resolve) => ({ kind: 'event', event: kind, initial, resolve }))
      if (initial !== undefined && !value?.trim()) return
      change(() => {
        fresh()
        const to = present(at)
        if (to) apply(language.editing.insertEvent(now().analysis, to, kind, value))
      })
    },
    async editCommand(command) {
      const value = await question<string | null>((resolve) => ({ kind: 'command', command, resolve }))
      if (!value?.trim()) return
      change(() => {
        fresh()
        const found = findCommand(now().analysis, command)
        if (found) apply(language.editing.changeCommand(now().analysis, found, value))
      })
    },
    removeCommand: (command) =>
      change(() => {
        fresh()
        const found = findCommand(now().analysis, command)
        if (found) apply(language.editing.removeCommand(now().analysis, found))
      }),
    moveCommand: (command, to) =>
      change(() => {
        fresh()
        const found = findCommand(now().analysis, command)
        const at = present(to)
        if (found && at) apply(language.editing.moveCommand(now().analysis, found, at))
      }),
    async newBranch(at) {
      if (!change(() => ready('FixErrorsTimeline'))) return
      if (at.measure.branchId >= 0) return say(t('BranchInsideBranch'))
      const value = await question<string | null>((resolve) => ({ kind: 'branch', initial: null, resolve }))
      if (!value?.trim()) return
      change(() => {
        fresh()
        const to = present(at)
        if (to) apply(language.editing.insertBranch(now().analysis, to.measure, value))
      })
    },
    async editBranch(branch) {
      const initial = language.readBranchCondition(branch.start.value)
      const value = await question<string | null>((resolve) => ({ kind: 'branch', initial, resolve }))
      if (!value?.trim()) return
      change(() => {
        fresh()
        const found = findBranch(now().analysis, branch)?.start
        if (found && found.value !== value) apply(language.editing.changeCommand(now().analysis, found, value))
      })
    },
    removeBranch: (branch, keep = 0) =>
      change(() => {
        fresh()
        const found = findBranch(now().analysis, branch)
        if (found) apply(language.editing.removeBranch(now().analysis, found, keep))
      }),
    startFirstMeasureAt: (time) =>
      change(() => {
        fresh()
        if (!apply(language.editing.moveStart(now().analysis, time))) return
        // The playhead stays where it is, now at the first measure.
        seek(time)
        say(t('FirstMeasureMoved', clock(time)))
      }),
    async newBlock() {
      change(fresh)
      if (language.newBlockCourses(now().analysis).length === 0) return say(t('NoCourseLeft'))
      const block = await question<Parameters<typeof language.editing.insertBlock>[1] | null>((resolve) => ({ kind: 'newBlock', resolve }))
      if (!block) return
      const added = change(() => {
        fresh()
        if (!apply(language.editing.insertBlock(now().analysis, block))) return false
        const last = now().analysis.blocks.length - 1
        actions.setBlock(last)
        say(t('BlockAdded', now().analysis.blocks[last]?.name ?? ''))
        return true
      })
      const report = block.imported?.report
      if (added && report) await question<void>((resolve) => ({ kind: 'notice', title: t('ImportedTitle'), text: report, resolve }))
    },

    save,
    reopenWith,
    async confirmLeave() {
      if (!now().dirty) return true
      const choice = await question<'save' | 'discard' | 'cancel'>((resolve) => ({ kind: 'confirmLeave', resolve }))
      return choice === 'save' ? save() : choice === 'discard'
    },
    async useSong(file) {
      change(() => {
        fresh()
        if (!apply(language.editing.setAudio(now().analysis, file))) return
        // Made again under the name it had, it is another song all the same.
        songFile = undefined
        loadSong(now().analysis.audio)
        say(t('SongChanged', file))
      })
    },
    readFile: (name) => host.readFile(name),
    say,
    ask,
    closeDialog,
    setExporting: (exporting) => set({ exporting }),
    settingsChanged: (next) => change(() => settingsChanged(next)),
    dispose() {
      stop()
      closeDialog()
      disposed = true
      clearTimeout(timer)
      unsubscribe()
      code = null
      player = null
      set({ song: null, songBytes: null })
    },
  }

  change(() => {
    analyse(now().block)
    set({ playhead: startTime() })
  })
  if (now().dirty) host.dirtyChanged(true)
  return Object.assign(store, { do: actions, language, player: () => player })
}
