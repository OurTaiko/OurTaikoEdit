// Timeline edits as TJA text edits (the old app's TjaEditing.cs). A note goes into its measure's
// slot when the grid position is on one; otherwise every slot of the measure is split evenly
// (`1020,` → `10002000,`) so that it is, keeping commands and line breaks where they are.
// Removing writes `0`. Balloon hit lists (BALLOON, BALLOONNOR/EXP/MAS) keep each remaining
// balloon's count, a new one gets 5.

import { ALL_ROUTES, NoteKind, isBalloon, isLong, lines as tjaLines, number, songInfo } from 'otview/chart'
import { TjaDocument, TjaSyntaxKind, type TjaAnalysis, type TjaDocumentBlock } from 'otview/editor'
import { t } from '@/i18n'
import { gridTime, isLongKind, isOn, placeOf } from '@/model/grid'
import { isPlayed } from '@/model/playback'
import { LineIndex, applyEdits, linesOf, newlineOf } from '@/model/text'
import type {
  BranchRoute,
  ChartAnalysis,
  ChartBranchMark,
  ChartCommand,
  ChartEditing,
  ChartEventKind,
  ChartNote,
  ChartSlot,
  EditResult,
  GridPosition,
  MeasureView,
  NewBlock,
  NotePlacement,
  SourceSpan,
  TaikoChart,
  TextEdit,
} from '@/model/types'

/** The most slots a measure may get from splitting. */
const MAX_SLOTS = 384
const DEFAULT_BALLOON = 5

const fail = (error: string): EditResult => ({ ok: false, error })
const done = (...edits: TextEdit[]): EditResult => ({ ok: true, edits })

const CHARS: Partial<Record<NoteKind, string>> = {
  [NoteKind.Don]: '1',
  [NoteKind.Ka]: '2',
  [NoteKind.BigDon]: '3',
  [NoteKind.BigKa]: '4',
  [NoteKind.Roll]: '5',
  [NoteKind.BigRoll]: '6',
  [NoteKind.Balloon]: '7',
  [NoteKind.Kusudama]: '9',
  [NoteKind.Mine]: 'C',
  [NoteKind.AdLib]: 'F',
  [NoteKind.Kadon]: 'G',
}

function charOf(kind: NoteKind, partner: boolean): string {
  if (partner && kind === NoteKind.BigDon) return 'A'
  if (partner && kind === NoteKind.BigKa) return 'B'
  const char = CHARS[kind]
  if (!char) throw new RangeError(`No TJA character for note kind ${kind}`)
  return char
}

const isBalloonChar = (char: string) => char === '7' || char === '9'

function gcd(a: number, b: number): number {
  while (b !== 0) [a, b] = [b, a % b]
  return Math.abs(a) || 1
}
const lcm = (a: number, b: number) => (a / gcd(a, b)) * b

/**
 * A character to write at a place of a measure, `num`/`den` of it. Weak ones (clearing a removed
 * roll's end) give way to any other at the same place.
 */
type Placement = { measure: MeasureView; num: number; den: number; char: string; weak: boolean }

const routeOf = (at: GridPosition): BranchRoute => (at.measure.branchId >= 0 ? at.measure.route : at.route)
const describe = (note: ChartNote) => t(isBalloon(note) ? 'DescribeBalloon' : 'DescribeRoll')

function place(at: GridPosition, char: string): Placement {
  const g = gcd(at.step, at.steps)
  return { measure: at.measure, num: at.step / g, den: at.steps / g, char, weak: false }
}

function slotOf(p: Placement): ChartSlot | null {
  const n = p.measure.slots.length
  return n === 0 || (p.num * n) % p.den !== 0 ? null : p.measure.slots[(p.num * n) / p.den]
}

/** A roll on the route, not being removed, whose body (after its head, up to its end) contains the time. */
function rollAround(analysis: ChartAnalysis, time: number, route: BranchRoute, removed: ReadonlySet<ChartNote>): ChartNote | null {
  for (const measure of analysis.measures) {
    if (!isOn(measure, route)) continue
    for (const { note } of measure.slots) if (note && isLong(note) && !removed.has(note) && note.time < time && time <= note.endTime) return note
  }
  return null
}

/** Whether the stretch between two measures leaves or enters a branch. */
function crosses(analysis: ChartAnalysis, a: MeasureView, b: MeasureView): boolean {
  if (a.branchId !== b.branchId || (a.route !== b.route && a.branchId >= 0)) return true
  const { measures } = analysis
  return a.branchId < 0 && measures.slice(measures.indexOf(a) + 1, Math.max(measures.indexOf(b), 0)).some((m) => m.branchId >= 0)
}

/** Clears a long note's `8` where it is a slot (an end by a note or `#END` needs nothing). */
function clearTail(analysis: ChartAnalysis, note: ChartNote, placements: Placement[]): void {
  const tail = placeOf(analysis, note, true)
  if (tail && tail.measure.slots[tail.slot].token === '8')
    placements.push({ measure: tail.measure, num: tail.slot, den: tail.measure.slots.length, char: '0', weak: true })
}

// ---- Notes.

function edit(analysis: ChartAnalysis, remove: readonly ChartNote[], places: readonly NotePlacement[]): EditResult {
  if (!analysis.chart || analysis.hasErrors) return fail(t('FixErrorsTimeline'))
  const placements: Placement[] = []
  const removed = new Set(remove)

  // Removals first: a placement at the same place then wins.
  for (const note of remove) {
    const found = placeOf(analysis, note)
    if (!found) return fail(t('NoteNotInText'))
    placements.push({ measure: found.measure, num: found.slot, den: found.measure.slots.length, char: '0', weak: false })
    if (isLong(note)) clearTail(analysis, note, placements)
  }

  // The rolls being placed, by route, to keep notes out of their bodies.
  const newRolls = places.flatMap((p) => (isLongKind(p.kind) && p.end ? [{ route: routeOf(p.at), start: gridTime(p.at), end: gridTime(p.end) }] : []))

  for (const { at, kind, end: asked, partner } of places) {
    if (at.steps <= 0 || at.step < 0 || at.step >= at.steps) return fail(t('OutsideMeasure'))
    const route = routeOf(at)
    const start = gridTime(at)
    // A note inside a roll would end it early; the roll has to go first.
    const roll = rollAround(analysis, start, route, removed)
    if (roll) return fail(t('InsideRoll', describe(roll)))
    if (newRolls.some((r) => r.route === route && r.start < start && start <= r.end)) return fail(t('NoteInsidePlacedRoll'))
    placements.push(place(at, charOf(kind, partner ?? false)))
    if (!isLongKind(kind)) continue

    if (!asked || asked.steps <= 0) return fail(t('RollNeedsEnd'))
    const end = asked.step >= asked.steps ? { ...asked, step: asked.steps - 1 } : asked
    const endTime = gridTime(end)
    if (!(endTime > start)) return fail(t('RollEndAfterStart'))
    if (crosses(analysis, at.measure, end.measure)) return fail(t('RollAcrossBranch'))
    const other = rollAround(analysis, endTime, route, removed)
    if (other && other.time !== start) return fail(t('EndInsideRoll', describe(other)))
    placements.push(place(end, '8'))
    // What lies under the new roll would end it: it is cleared (weakly, so notes placed with the
    // roll stay), with the ends of rolls cleared.
    for (const measure of analysis.measures) {
      if (!isOn(measure, route)) continue
      measure.slots.forEach((slot, i) => {
        if (slot.time <= start || slot.time >= endTime || slot.token === '0') return
        placements.push({ measure, num: i, den: measure.slots.length, char: '0', weak: true })
        if (slot.note && isLong(slot.note)) clearTail(analysis, slot.note, placements)
      })
    }
  }

  // A roll replaced at its head loses its end.
  for (const p of [...placements]) {
    if (p.weak || p.char === '8') continue
    const replaced = slotOf(p)?.note
    if (replaced && isLong(replaced) && !removed.has(replaced)) clearTail(analysis, replaced, placements)
  }
  return write(analysis, placements)
}

function write(analysis: ChartAnalysis, placements: readonly Placement[]): EditResult {
  // At one place the last strong placement wins over weak ones. By measure, in the order first met.
  const final = new Map<MeasureView, Placement[]>()
  for (const p of placements) {
    const here = final.get(p.measure)
    if (!here) {
      final.set(p.measure, [p])
      continue
    }
    const same = here.findIndex((q) => q.num * p.den === p.num * q.den)
    if (same < 0) here.push(p)
    else if (!p.weak) here[same] = p
  }

  const edits: TextEdit[] = []
  for (const [measure, here] of final) {
    const result = editMeasure(measure, here)
    if (!result.ok) return result
    edits.push(...result.edits)
  }
  if (edits.length > 0) edits.push(...balloonEdits(analysis, final))
  return { ok: true, edits }
}

function editMeasure(measure: MeasureView, placements: readonly Placement[]): EditResult {
  const { slots, comma } = measure
  const n = slots.length
  if (n === 0 && !comma) return fail(t('MeasureNoCommaBefore'))
  const total = placements.reduce((l, p) => lcm(l, p.den), n || 1)
  if (total > MAX_SLOTS) return fail(t('TooManySlots', total))
  if (n === 0) {
    const chars = Array<string>(total).fill('0')
    for (const p of placements) chars[(p.num * total) / p.den] = p.char
    return chars.every((c) => c === '0') ? done() : done({ ...comma!, newText: chars.join('') + ',' })
  }
  const factor = total / n
  // Each slot becomes its token followed by factor-1 blanks.
  const texts = slots.map((slot) => [slot.token, ...Array<string>(factor - 1).fill('0')])
  for (const p of placements) {
    const at = (p.num * total) / p.den
    texts[Math.floor(at / factor)][at % factor] = p.char
  }
  return done(...slots.flatMap((slot, i) => (texts[i].join('') === slot.token ? [] : [{ ...slot.source, newText: texts[i].join('') }])))
}

// ---- Timing commands.

const EVENT_COMMANDS: Record<ChartEventKind, { name: string; valued: boolean }> = {
  tempo: { name: '#BPMCHANGE', valued: true },
  scroll: { name: '#SCROLL', valued: true },
  measure: { name: '#MEASURE', valued: true },
  delay: { name: '#DELAY', valued: true },
  gogoStart: { name: '#GOGOSTART', valued: false },
  gogoEnd: { name: '#GOGOEND', valued: false },
  barlineOff: { name: '#BARLINEOFF', valued: false },
  barlineOn: { name: '#BARLINEON', valued: false },
}

function insertEvent(analysis: ChartAnalysis, at: GridPosition, kind: ChartEventKind, value: string | null): EditResult {
  if (!analysis.chart || analysis.hasErrors) return fail(t('FixErrorsFirst'))
  const { name, valued } = EVENT_COMMANDS[kind]
  if (!valued) return insert(analysis, at, name)
  const written = value?.trim()
  return written ? insert(analysis, at, `${name} ${written}`) : fail(t('CommandNeedsValue'))
}

/** A command line written so that it takes effect at a grid position. */
function insert(analysis: ChartAnalysis, at: GridPosition, command: string): EditResult {
  if (at.steps <= 0 || at.step < 0 || at.step >= at.steps) return fail(t('OutsideMeasure'))
  if (/^#MEASURE/i.test(command) && at.step !== 0) return fail(t('MeasureAtStart'))
  const newline = newlineOf(analysis.text)
  const lines = linesOf(analysis.text)
  const { slots, comma } = at.measure
  const n = slots.length
  if (n === 0) return comma ? done(beforeOnLine(lines, comma, command, newline)) : fail(t('MeasureNoComma'))
  const g = gcd(at.step, at.steps)
  const [num, den] = [at.step / g, at.steps / g]
  const total = lcm(n, den)
  if (total > MAX_SLOTS) return fail(t('TooManySlots', total))
  const factor = total / n
  const target = (num * total) / den
  const slot = Math.floor(target / factor)
  if (factor === 1) return done(beforeOnLine(lines, slots[slot].source, command, newline))
  // Between slots: split the measure and break the line at the place.
  return done(
    ...slots.map(({ source, token }, i) => {
      const units = [token, ...Array<string>(factor - 1).fill('0')]
      if (i === slot) units.splice(target % factor, 0, newline + command + newline)
      return { ...source, newText: units.join('') }
    }),
  )
}

/**
 * A command line before what is written at a place: on its own line above it when it starts its
 * line, else breaking the line there.
 */
function beforeOnLine(lines: readonly string[], at: SourceSpan, command: string, newline: string): TextEdit {
  const starts = lines[at.line - 1].slice(0, at.column - 1).trim() === ''
  return starts
    ? { line: at.line, column: 1, length: 0, newText: command + newline }
    : { line: at.line, column: at.column, length: 0, newText: newline + command + newline }
}

function removeCommand(analysis: ChartAnalysis, command: ChartCommand): EditResult {
  const { source } = command
  if (source.line <= 0) return fail(t('CommandNotInText'))
  const lines = linesOf(analysis.text)
  const line = lines[source.line - 1]
  // A command alone on its line goes with its line.
  if (line.trim().length <= source.length || source.length === 0) {
    const newline = source.line < lines.length ? newlineOf(analysis.text).length : 0
    return done({ line: source.line, column: 1, length: line.length + newline, newText: '' })
  }
  return done({ ...source, newText: '' })
}

function changeCommand(analysis: ChartAnalysis, command: ChartCommand, value: string): EditResult {
  const { source } = command
  if (source.line <= 0) return fail(t('CommandNotInText'))
  const length = source.length > 0 ? source.length : linesOf(analysis.text)[source.line - 1].length - (source.column - 1)
  return done({ line: source.line, column: source.column, length, newText: `${command.name} ${value.trim()}` })
}

function moveCommand(analysis: ChartAnalysis, command: ChartCommand, to: GridPosition): EditResult {
  if (!analysis.chart || analysis.hasErrors) return fail(t('FixErrorsFirst'))
  if (Math.abs(gridTime(to) - command.time) < 1e-6) return done()
  const inserted = insert(analysis, to, `${command.name} ${command.value}`.trim())
  if (!inserted.ok) return inserted
  const removed = removeCommand(analysis, command)
  // The removed line and the place written to never overlap: commands have lines of their own.
  return removed.ok ? done(...removed.edits, ...inserted.edits) : removed
}

// ---- Branches.

const ROUTE_MARKERS: Record<string, BranchRoute> = { '#N': 0, '#E': 1, '#M': 2 }
const ROUTE_NAMES = ['RouteNormal', 'RouteExpert', 'RouteMaster'] as const

/**
 * A branch taken out: the line of its #BRANCHSTART, the lines of its route markers, every route
 * but the one kept (from its marker to the next marker or the branch's end) and its #BRANCHEND go;
 * the kept route's lines stay where they are, now played by every route. The balloon lists follow.
 * (Commands have lines of their own, so whole lines are removed.)
 */
function removeBranch(analysis: ChartAnalysis, branch: ChartBranchMark, keep: BranchRoute): EditResult {
  if (!analysis.chart || analysis.hasErrors) return fail(t('FixErrorsTimeline'))
  const { source } = branch.start
  if (source.line <= 0) return fail(t('CommandNotInText'))
  const { text } = analysis
  const index = new LineIndex(text)
  const startOffset = index.offset(source.line, source.column)

  // The branch's markers in the order written, and the line of what ends it: its #BRANCHEND
  // (which goes too), or the next #BRANCHSTART or #END (which stay).
  const markers: { route: BranchRoute; line: number }[] = []
  let endLine = 0
  let ownEnd = false
  for (const token of new TjaDocument(text).syntax) {
    if (token.kind !== TjaSyntaxKind.Command || token.span.start <= startOffset) continue
    const name = text.slice(token.span.start, token.span.end).toUpperCase()
    const { line } = index.position(token.span.start)
    if (name in ROUTE_MARKERS) markers.push({ route: ROUTE_MARKERS[name], line })
    else if (name === '#BRANCHEND' || name === '#BRANCHSTART' || name === '#END') {
      endLine = line
      ownEnd = name === '#BRANCHEND'
      break
    }
  }
  if (endLine === 0) return fail(t('CommandNotInText'))
  if (!markers.some((m) => m.route === keep)) return fail(t('BranchRouteNotWritten', t(ROUTE_NAMES[keep])))

  // Whole lines, first to last, joined where they touch.
  const ranges: { first: number; last: number }[] = []
  const drop = (first: number, last: number) => {
    const before = ranges.at(-1)
    if (before && before.last + 1 >= first) before.last = Math.max(before.last, last)
    else ranges.push({ first, last })
  }
  drop(source.line, source.line)
  markers.forEach(({ route, line }, i) => drop(line, route === keep ? line : (markers[i + 1]?.line ?? endLine) - 1))
  if (ownEnd) drop(endLine, endLine)

  return done(
    ...ranges.map(({ first, last }) => {
      // Up to the start of the line after (the last of these lines is never the text's last: the
      // block's #END follows, unless it is not written).
      const to = last < index.lineCount ? index.offset(last + 1, 1) : text.length
      return { line: first, column: 1, length: to - index.offset(first, 1), newText: '' }
    }),
    ...balloonEditsWithout(analysis, branch.id, keep),
  )
}

/**
 * A branch made of one measure: the measure as written (from its first note to its comma, with
 * whatever is written inside it) becomes the normal route and is written again as the expert and
 * the master one, between a #BRANCHSTART and a #BRANCHEND, each on a line of its own. Commands
 * written before the measure stay before the branch. The balloon lists give the copies the counts
 * their balloons had. Refused where the result would not play as the chart does now on every route
 * (a drumroll across the measure's ends, for one).
 */
function insertBranch(analysis: ChartAnalysis, measure: MeasureView, condition: string): EditResult {
  if (!analysis.chart || analysis.hasErrors) return fail(t('FixErrorsTimeline'))
  if (measure.branchId >= 0) return fail(t('BranchInsideBranch'))
  if (!measure.comma) return fail(t('MeasureNoCommaBefore'))
  const { text } = analysis
  const newline = newlineOf(text)
  const index = new LineIndex(text)
  const first = measure.slots.length > 0 ? measure.slots[0].source : measure.comma
  const start = index.offset(first.line, first.column)
  const end = index.offset(measure.comma.line, measure.comma.column) + measure.comma.length
  if (end <= start) return fail(t('MeasureNoCommaBefore'))
  const written = text.slice(start, end)

  // From the start of the line when only blanks come before the measure there; a line of its own
  // for what follows the comma, when anything does.
  const lineStart = index.offset(first.line, 1)
  const startsLine = text.slice(lineStart, start).trim() === ''
  const endsLine = /^[^\r\n]*/.exec(text.slice(end))![0].trim() === ''
  const from = startsLine ? lineStart : start
  const branch = ['#BRANCHSTART ' + condition.trim(), '#N', written, '#E', written, '#M', written, '#BRANCHEND'].join(newline)
  const edits: TextEdit[] = [
    { ...index.position(from), length: end - from, newText: (startsLine ? '' : newline) + branch + (endsLine ? '' : newline) },
    ...balloonEditsForCopies(analysis, measure),
  ]

  // Read again: every route must play what it played.
  const block = analysis.blocks[analysis.block]
  if (!block) return done(...edits)
  const after = new TjaDocument(applyEdits(text, edits)).analyze(block.course, block.side)
  if (!after.chart || after.hasErrors) return fail(t('BranchChangesChart'))
  for (const route of ALL_ROUTES) if (!samePlay(played(analysis.chart, route), played(after.chart, route))) return fail(t('BranchChangesChart'))
  return done(...edits)
}

/** What a route plays: each note with when, how long, how fast and how many hits. */
function played(chart: TaikoChart, route: BranchRoute): number[][] {
  return chart.notes
    .filter((n) => isPlayed(chart, n, route))
    .map((n) => [n.kind, number.roundDigits(n.time, 4), number.roundDigits(n.endTime, 4), n.bpm, n.scrollX, n.scrollY, n.balloonHits])
}

function samePlay(a: readonly number[][], b: readonly number[][]): boolean {
  return a.length === b.length && a.every((note, i) => note.every((value, k) => value === b[i][k] || (Number.isNaN(value) && Number.isNaN(b[i][k]))))
}

// ---- Headers.

/** The headers before the parsed block, in the order written. */
function headersBefore(analysis: ChartAnalysis): tjaLines.TjaLine[] {
  const out: tjaLines.TjaLine[] = []
  for (const line of tjaLines.read(analysis.text)) {
    // A file with no block yet has all its headers before it.
    if (analysis.startLine > 0 && line.line >= analysis.startLine) break
    if (line.kind === tjaLines.LineKind.Header) out.push(line)
  }
  return out
}

const endOfLine = (lines: readonly string[], line: number) => lines[line - 1].length + 1

/** WAVE: the last one written before the block is changed; without one it is written after TITLE (or first of all). */
function setAudio(analysis: ChartAnalysis, file: string): EditResult {
  const headers = headersBefore(analysis)
  const lines = linesOf(analysis.text)
  const newline = newlineOf(analysis.text)
  const wave = headers.findLast((l) => l.key === 'WAVE')
  if (wave) {
    const raw = lines[wave.line - 1]
    const colon = raw.indexOf(':')
    if (raw.slice(colon + 1).trim() === file) return done()
    return done({ line: wave.line, column: colon + 2, length: raw.length - colon - 1, newText: file })
  }
  const title = headers.findLast((l) => l.key === 'TITLE')
  return done(
    title
      ? { line: title.line, column: endOfLine(lines, title.line), length: 0, newText: `${newline}WAVE:${file}` }
      : { line: 1, column: 1, length: 0, newText: `WAVE:${file}${newline}` },
  )
}

/**
 * OFFSET is how long before the song's start the chart starts, so the first measure moves later by
 * as much as OFFSET gets smaller. The OFFSET in force for the block is the last one written before
 * it; without one it is written after BPM (or first of all). The value is a whole number of
 * milliseconds, as the game reads it. The text is read again to see that the measure is where it
 * was asked to be.
 */
function moveStart(analysis: ChartAnalysis, time: number): EditResult {
  if (analysis.measures.length === 0) return fail(t('NoMeasureToPlace'))
  const { text } = analysis
  const first = firstTime(analysis.measures.map((m) => m.time))
  const headers = headersBefore(analysis)
  const offset = headers.findLast((l) => l.key === 'OFFSET')
  // One that cannot be read is 0 to the parser.
  const now = number.tjaNumber((offset?.value ?? '').split('//')[0]) ?? 0
  const value = number.roundTiesEven((now - (time - first)) * 1000) / 1000
  const written = value === 0 ? '0' : String(value)

  const lines = linesOf(text)
  const newline = newlineOf(text)
  const bpm = headers.findLast((l) => l.key === 'BPM')
  let change: TextEdit
  if (offset) {
    const { column, length, value: was } = headerValue(lines, offset.line)
    if (was === written) return done()
    change = { line: offset.line, column, length, newText: written }
  } else if (bpm) change = { line: bpm.line, column: endOfLine(lines, bpm.line), length: 0, newText: `${newline}OFFSET:${written}` }
  else change = { line: 1, column: 1, length: 0, newText: `OFFSET:${written}${newline}` }

  const after = new TjaDocument(applyEdits(text, [change]))
  const block = after.blocks[analysis.block] ?? after.blocks[0]
  const measures = block ? after.analyze(block.course, block.side).measures : []
  if (measures.length === 0 || Math.abs(firstTime(measures.map((m) => m.startTime)) - time) > 0.0015) return fail(t('StartNotMoved'))
  return done(change)
}

const firstTime = (times: readonly number[]) => times.reduce((a, b) => Math.min(a, b))

/** Where a header's value stands: after the colon, before a `//` comment. */
function headerValue(lines: readonly string[], line: number): { column: number; length: number; value: string } {
  const raw = lines[line - 1]
  const colon = raw.indexOf(':')
  const comment = raw.indexOf('//', colon + 1)
  const written = raw.slice(colon + 1, comment < 0 ? raw.length : comment).trimEnd()
  return { column: colon + 2, length: written.length, value: written.trim() }
}

// ---- A new block.

const TEMPO_COMMANDS = new Set(['#BPMCHANGE', '#MEASURE', '#DELAY'])
const GOGO_COMMANDS = new Set(['#GOGOSTART', '#GOGOEND'])
const BRANCH_COMMANDS = new Set(['#BRANCHSTART', '#BRANCHEND', '#N', '#E', '#M', '#SECTION', '#LEVELHOLD'])

/**
 * Appends a course with its own level and balloon counts, then checks that it parses. An inherited
 * block must also keep the measure timing asked for.
 */
function insertBlock(analysis: ChartAnalysis, block: NewBlock): EditResult {
  const { text } = analysis
  const newline = newlineOf(text)
  const difficulty = songInfo.difficultyOf(block.course)
  if (difficulty === undefined) return fail(t('CourseExists', block.course))
  const course = songInfo.COURSE_NAMES[difficulty]
  const doc = new TjaDocument(text)
  if (doc.blocks.some((b) => b.side === 'single' && songInfo.difficultyOf(b.course) === difficulty)) return fail(t('CourseExists', course))

  let body: string[]
  let source: TjaAnalysis | null = null
  let everyBranchHasNormal = true
  if (block.imported) body = [`#BPMCHANGE ${block.imported.bpm}`, ...block.imported.body]
  else if (block.from >= 0) {
    const from = doc.blocks[block.from]
    if (!from) return fail(t('FixErrorsFirst'))
    source = doc.analyze(from.course, from.side)
    if (!source.chart || source.hasErrors) return fail(t('FixErrorsFirst'))
    ;({ lines: body, everyBranchHasNormal } = skeleton(doc, from, block))
  } else body = [',', ',', ',', ',']

  const hits = (block.imported?.balloonHits ?? []).map((n) => n ?? '').join(',')
  const lines = ['', `COURSE:${course}`, `LEVEL:${Math.min(Math.max(block.level, 1), 10)}`, `BALLOON:${hits}`, '', '#START', ...body, '#END', '']
  const written = (/(^|[\r\n])$/.test(text) ? '' : newline) + lines.join(newline)
  const change: TextEdit = { ...new LineIndex(text).position(text.length), length: 0, newText: written }

  const after = new TjaDocument(applyEdits(text, [change])).analyze(course, 'single')
  if (!after.chart || after.hasErrors) return fail(t(block.imported ? 'BlockImportInvalid' : 'BlockNotCarried', course))
  if (source?.chart && block.tempo && (block.branches || source.chart.branches.length === 0 || everyBranchHasNormal)) {
    // What the new block has of the other's: every measure, or without the branches, the common
    // ones and the normal route's.
    const expected = source.measures.filter((m) => block.branches || isOn(m, 0))
    const off = (a: number, b: number) => Math.abs(a - b) > 0.0015
    const moved = after.measures.some((m, i) => i < expected.length && (off(m.startTime, expected[i].startTime) || off(m.endTime, expected[i].endTime)))
    if (after.measures.length !== expected.length || moved) return fail(t('BlockNotCarried', course))
  }
  return done(change)
}

const SLOT_KINDS: ReadonlySet<TjaSyntaxKind> = new Set([TjaSyntaxKind.Note, TjaSyntaxKind.Blank, TjaSyntaxKind.RollEnd, TjaSyntaxKind.Unknown])

/**
 * A block's lines between #START and #END with nothing to play: each measure is a comma, and the
 * commands asked for stand where they stood. A command inside a measure keeps its place by the
 * measure being written as rests around it, as few as hold the place (a tempo change half-way
 * through sixteen notes becomes `0`, the command, `0,`). Other commands, comments and the notes are
 * left out. Without the branches, of each branch only the normal route is written (the first route
 * written, where there is no normal one), as what every route plays.
 */
function skeleton(doc: TjaDocument, block: TjaDocumentBlock, options: NewBlock): { lines: string[]; everyBranchHasNormal: boolean } {
  const tokens = doc.syntax
  const lines: string[] = []
  let pending: { at: number; text: string }[] = []
  let slots = 0
  let inBranch = false
  let route: string | null = null
  let kept: string | null = null
  let everyBranchHasNormal = true

  const nameOf = (i: number) => doc.text.slice(tokens[i].span.start, tokens[i].span.end).toUpperCase()

  // The route of the branch starting at a token that is written out: #N, or the first written.
  const keptRoute = (start: number): string | null => {
    let first: string | null = null
    for (let i = start + 1; i < tokens.length && tokens[i].span.start < block.endSpan.start; i++) {
      if (tokens[i].kind !== TjaSyntaxKind.Command) continue
      const name = nameOf(i)
      if (name === '#BRANCHSTART' || name === '#BRANCHEND') break
      if (!(name in ROUTE_MARKERS)) continue
      if (name === '#N') return name
      first ??= name
    }
    return first
  }

  const flush = () => {
    const unit = pending.reduce((u, c) => (c.at > 0 && c.at < slots ? gcd(u, c.at) : u), slots)
    let written = 0
    for (const c of pending) {
      if (c.at > written) {
        lines.push('0'.repeat((c.at - written) / unit))
        written = c.at
      }
      lines.push(c.text)
    }
    lines.push((written > 0 && slots > written ? '0'.repeat((slots - written) / unit) : '') + ',')
    pending = []
    slots = 0
  }

  for (let i = 0; i < tokens.length; i++) {
    const { kind, span } = tokens[i]
    if (span.start < block.startSpan.end) continue
    if (span.start >= block.endSpan.start) break
    // Without the branches, the other routes are passed over whole.
    let skipped = !options.branches && inBranch && route !== null && route !== kept
    if (SLOT_KINDS.has(kind)) {
      if (!skipped) slots++
    } else if (kind === TjaSyntaxKind.Comma) {
      if (!skipped) flush()
    } else if (kind === TjaSyntaxKind.Command) {
      const name = nameOf(i)
      // The command as written, with what follows it on its line.
      const at = i
      let end = span.end
      while (tokens[i + 1]?.kind === TjaSyntaxKind.Argument || tokens[i + 1]?.kind === TjaSyntaxKind.Whitespace) {
        i++
        if (tokens[i].kind === TjaSyntaxKind.Argument) end = tokens[i].span.end
      }
      if (name === '#BRANCHSTART') {
        inBranch = true
        route = null
        kept = keptRoute(at)
        if (kept !== '#N') everyBranchHasNormal = false
        skipped = false
      } else if (name === '#BRANCHEND') {
        inBranch = false
        route = null
        skipped = false
      } else if (name in ROUTE_MARKERS) {
        route = name
        skipped = !options.branches && route !== kept
      }
      const wanted = TEMPO_COMMANDS.has(name) ? options.tempo : GOGO_COMMANDS.has(name) ? options.gogo : BRANCH_COMMANDS.has(name) && options.branches
      if (wanted && !skipped) pending.push({ at: slots, text: doc.text.slice(span.start, end).trimEnd() })
    }
  }
  // Commands after the last measure.
  lines.push(...pending.map((c) => c.text))
  return { lines, everyBranchHasNormal }
}

// ---- The balloon hit lists, kept in step with the balloons: each list is read in the order the
// balloons are written, a common balloon taking a place in every route's list.

/**
 * The header that sets a route's list for the block: its line, its counts (null when it cannot be
 * read: every balloon reads 5 then), and whether it is written in the block's course (not before
 * the first COURSE:, which every course shares).
 */
type BalloonHeader = { line: number; values: number[] | null; inCourse: boolean }
type BalloonHeaders = { text: string; routes: (BalloonHeader | null)[]; courseLine: number }

const BALLOON_KEYS: Record<string, BranchRoute> = { BALLOON: 0, BALLOONNOR: 0, BALLOONEXP: 1, BALLOONMAS: 2 }

function balloonHeaders(analysis: ChartAnalysis): BalloonHeaders {
  const shared: (BalloonHeader | null)[] = [null, null, null]
  let routes = shared
  let courseLine = 0
  for (const { key, line, value } of headersBefore(analysis)) {
    if (key === 'COURSE') {
      courseLine = line
      routes = [...shared]
    } else if (key in BALLOON_KEYS) routes[BALLOON_KEYS[key]] = { line, values: readCounts(value), inCourse: courseLine > 0 }
  }
  return { text: analysis.text, routes, courseLine }
}

/** As TJAParser reads it: whole numbers up to the first empty item; null when unreadable. */
function readCounts(value: string): number[] | null {
  const counts: number[] = []
  for (const item of value.split(',')) {
    if (item === '') break
    const n = number.parseInt(item)
    if (n === undefined) return null
    counts.push(n)
  }
  return counts
}

const hasBalloon = (slot: ChartSlot | null): boolean => slot?.note != null && isBalloon(slot.note)

/** Each route's balloons in the order written, as its list is read now. */
function balloonOrder(analysis: ChartAnalysis, route: BranchRoute): Map<ChartSlot, number> {
  const order = new Map<ChartSlot, number>()
  for (const measure of analysis.measures) if (isOn(measure, route)) for (const slot of measure.slots) if (hasBalloon(slot)) order.set(slot, order.size)
  return order
}

/** The lists once the placements are written. */
function balloonEdits(analysis: ChartAnalysis, final: ReadonlyMap<MeasureView, readonly Placement[]>): TextEdit[] {
  const headers = balloonHeaders(analysis)
  return ALL_ROUTES.flatMap((route) => {
    const old = headers.routes[route]?.values
    if (!old) return [] // every balloon reads 5 either way
    const order = balloonOrder(analysis, route)
    const values: number[] = []
    let last = -1
    for (const measure of analysis.measures) {
      if (!isOn(measure, route)) continue
      const n = measure.slots.length
      const here = final.get(measure) ?? []
      // The measure's balloons after the change, by place; old ones with their slot.
      const balloons: { fraction: number; old: ChartSlot | null }[] = []
      measure.slots.forEach((slot, i) => {
        const was = hasBalloon(slot)
        const replaced = here.find((p) => p.num * n === i * p.den)
        if (replaced ? isBalloonChar(replaced.char) : was) balloons.push({ fraction: i / n, old: was ? slot : null })
      })
      for (const p of here) if (isBalloonChar(p.char) && (n === 0 || (p.num * n) % p.den !== 0)) balloons.push({ fraction: p.num / p.den, old: null })
      for (const { old: slot } of balloons.sort((a, b) => a.fraction - b.fraction)) {
        const counted = slot ? old[order.get(slot)!] : DEFAULT_BALLOON
        values.push(counted ?? DEFAULT_BALLOON)
        // Fives past the list's end stay unwritten, unless a balloon with a count follows.
        if (counted !== undefined) last = values.length - 1
      }
    }
    return writeCounts(headers, route, values.slice(0, last + 1))
  })
}

/**
 * The lists once a measure every route played is written for each route: its balloons are now the
 * expert and master routes' own, read from those routes' lists at the places they had there, so
 * those lists must hold the counts the balloons have now. Each is written out as its route's
 * balloons are counted today (trailing fives a list did not have are left off: a balloon past its
 * list's end gets five).
 */
function balloonEditsForCopies(analysis: ChartAnalysis, measure: MeasureView): TextEdit[] {
  if (!measure.slots.some(hasBalloon)) return []
  const headers = balloonHeaders(analysis)
  return ([1, 2] as const).flatMap((route) => {
    const header = headers.routes[route]
    if (header && !header.values) return []
    const values = [...balloonOrder(analysis, route).keys()].map((slot) => slot.note!.balloonHits)
    const had = header?.values?.length ?? 0
    while (values.length > had && values.at(-1) === DEFAULT_BALLOON) values.pop()
    return writeCounts(headers, route, values)
  })
}

/**
 * The lists once a branch is gone and one of its routes is what every route plays there: in each
 * route's list the removed route's balloons give their places to the kept route's, which bring the
 * counts they had in the kept route's own list.
 */
function balloonEditsWithout(analysis: ChartAnalysis, branchId: number, keep: BranchRoute): TextEdit[] {
  const headers = balloonHeaders(analysis)
  const orders = ALL_ROUTES.map((route) => balloonOrder(analysis, route))
  return ALL_ROUTES.flatMap((route) => {
    if (!headers.routes[route]?.values) return [] // every balloon reads 5 either way
    const values: number[] = []
    let last = -1
    for (const measure of analysis.measures) {
      const inBranch = measure.branchId === branchId
      if (inBranch ? measure.route !== keep : !isOn(measure, route)) continue
      // A balloon of the kept route was counted by that route's list.
      const from = inBranch ? keep : route
      for (const slot of measure.slots) {
        if (!hasBalloon(slot)) continue
        const counted = headers.routes[from]?.values?.[orders[from].get(slot)!]
        values.push(counted ?? DEFAULT_BALLOON)
        if (counted !== undefined) last = values.length - 1
      }
    }
    return writeCounts(headers, route, values.slice(0, last + 1))
  })
}

/**
 * A route's list written as its header, when it changed; a route without a header gets one in the
 * course when it has counts to keep.
 */
function writeCounts({ text, routes, courseLine }: BalloonHeaders, route: BranchRoute, values: readonly number[]): TextEdit[] {
  const header = routes[route]
  const old = header?.values ?? []
  if (values.length === old.length && values.every((v, i) => v === old[i])) return []
  const list = values.join(',')
  const lines = linesOf(text)
  if (header?.inCourse) {
    const { column, length } = headerValue(lines, header.line)
    return [{ line: header.line, column, length, newText: list }]
  }
  if (courseLine === 0) return []
  // The shared list stays for the other courses; this course gets its own.
  const key = ['BALLOON', 'BALLOONEXP', 'BALLOONMAS'][route]
  return [{ line: courseLine, column: endOfLine(lines, courseLine), length: 0, newText: `${newlineOf(text)}${key}:${list}` }]
}

/** The timeline's edits, for `ChartLanguage.editing` (src/tja/language.ts). */
export function createEditing(): ChartEditing {
  return { edit, insertEvent, removeCommand, changeCommand, moveCommand, insertBranch, removeBranch, moveStart, setAudio, insertBlock }
}
