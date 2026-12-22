// TJA through the editor API in analysis/ (the old app's TjaLanguage.cs, on TJAParser's): a TjaDocument
// per version of the text, so blocks an edit did not touch are not read again; diagnostics of
// every block with the editor's checks; the chosen block's analysis with its source map; and the
// library's completion, hovers and the rest. Measures' slots come from the document's syntax.

import {
  BranchRoute,
  LineKind,
  NoteKind,
  TjaError,
  lines as tjaLines,
  number,
  songInfo,
  text as tjaText,
  type ChartNote,
  type SongInfo,
  type TaikoChart,
  type TjaBlock,
} from 'tjaparser'
import {
  TextSpan,
  TjaDiagnostic,
  TjaDocument,
  TjaSyntaxKind,
  summaryIn,
  tjaCompletion,
  tjaFolding,
  tjaFormat,
  tjaHover,
  tjaQuickFix,
  tjaRefactor,
  tjaSignatureHelp,
  tjaSummary,
  tokenIndexAt,
  type ChartMeasure,
  type TjaAnalysis,
  type TjaCodeAction,
  type TjaSourceText,
  type TjaSyntaxToken,
} from './analysis'
import { translate } from '@/i18n'
import type {
  BlockCourse,
  BlockSummary,
  BranchConditionKind,
  BranchConditionText,
  ChartAnalysis,
  ChartBranchMark,
  ChartCommand,
  ChartDiagnostic,
  ChartEditing,
  ChartLanguage,
  ChartSlot,
  CodeAction,
  CompletionResult,
  FoldRange,
  HighlightToken,
  HoverInfo,
  InlayHint,
  MeasureView,
  MessageLanguage,
  SignatureInfo,
  SourceSpan,
} from '@/model/types'

/** What `highlight` calls its tokens (the old app's Tja.xshd). Whitespace and what means nothing have none. */
export const HIGHLIGHT_KINDS = [
  'comment',
  'headerKey',
  'headerValue',
  'course',
  'block',
  'command',
  'commandArg',
  'branch',
  'blank',
  'don',
  'ka',
  'bigDon',
  'bigKa',
  'roll',
  'balloon',
  'balloonCount',
  'special',
  'comma',
] as const
export type HighlightKind = (typeof HIGHLIGHT_KINDS)[number]

/** Commands that shape the block rather than say when or how notes play. */
const STRUCTURE = new Set(['#START', '#END', '#BRANCHSTART', '#BRANCHEND', '#N', '#E', '#M'])
const ROUTES: Readonly<Record<string, BranchRoute>> = { '#N': BranchRoute.Normal, '#E': BranchRoute.Expert, '#M': BranchRoute.Master }

/**
 * Branch conditions: `type, expert, master[, l|m]` (the comma after the type may be left out); an
 * upper-case type counts big notes only, except for s; d always does.
 */
const CONDITIONS: readonly { key: string; bigOnly: string | null }[] = [
  { key: 'p', bigOnly: 'BranchBigNotes' },
  { key: 'pp', bigOnly: 'BranchBigNotes' },
  { key: 'jp', bigOnly: 'BranchBigNotes' },
  { key: 'd', bigOnly: null },
  { key: 'jg', bigOnly: 'BranchBigNotes' },
  { key: 'jb', bigOnly: 'BranchBigNotes' },
  { key: 'r', bigOnly: 'BranchBigRolls' },
  { key: 'rb', bigOnly: 'BranchKusudama' },
  { key: 's', bigOnly: null },
]

/** The LEVEL a new block of each difficulty gets. */
const STARTING_LEVELS = [3, 5, 6, 8, 9] as const

export class TjaLanguage implements ChartLanguage {
  readonly id = 'tja'
  readonly displayName = 'TJA'
  readonly fileExtension = '.tja'
  messageLanguage: MessageLanguage = 'en'
  readonly editing: ChartEditing
  /** The last document, so the next text becomes its next version. */
  private last: TjaDocument | undefined

  constructor(editing: ChartEditing) {
    this.editing = editing
  }

  createTemplate(title: string, audioFile: string | null): string {
    return [
      `TITLE:${title}`,
      'SUBTITLE:--',
      'BPM:120',
      `WAVE:${audioFile ?? ''}`,
      'OFFSET:0',
      'DEMOSTART:0',
      '',
      'COURSE:Oni',
      'LEVEL:8',
      'BALLOON:',
      '',
      '#START',
      '1000100010001000,',
      '1000100010001000,',
      ',',
      ',',
      '#END',
      '',
    ].join('\n')
  }

  analyze(text: string, block: number): ChartAnalysis {
    if (tjaText.isBlank(text)) return nothing(text)
    const document = this.document(text)
    const lines = document.lines
    const info = infoOf(document.file.lines)
    const headers = {
      title: info?.title ?? '',
      audio: audioOf(document.file.lines),
      lyrics: info?.lyrics ?? [],
      movie: info && !tjaText.isBlank(info.movie) ? { file: tjaText.trim(info.movie), offset: info.movieOffset } : null,
      picture: info && !tjaText.isBlank(info.bgImage) ? tjaText.trim(info.bgImage) : null,
      scenePreset: info?.scenePreset || null,
    }
    const diagnostics: ChartDiagnostic[] = document
      .diagnostics()
      .map((d) => ({
        source: sourceSpan(lines, d.span),
        message: `${d.code}: ${d.messageIn(this.messageLanguage)}`,
        severity: d.severity,
        code: d.code,
        tag: d,
      }))
      .sort((a, b) => a.source.line - b.source.line || a.source.column - b.source.column)

    const listed = new Map<number, TjaBlock>(info?.blocks.map((b) => [b.line, b]))
    const blocks = document.blocks.map((b, index) => {
      const level = listed.get(b.line)?.level ?? 0
      return {
        index,
        name: blockName(b.course, b.side, level),
        course: b.course,
        side: b.side,
        level,
        startLine: b.line,
        isBranching: listed.get(b.line)?.isBranching ?? false,
      }
    })
    if (blocks.length === 0) {
      const none: ChartDiagnostic = { source: { line: 1, column: 1, length: 0 }, message: this.word('NoChartYet'), severity: 'information' }
      return { ...nothing(text), ...headers, diagnostics: [none, ...diagnostics] }
    }

    const chosen = block >= 0 && block < blocks.length ? block : 0
    const analysis = document.analyze(blocks[chosen].course, blocks[chosen].side)
    const { chart, sourceMap } = analysis
    const measures = chart ? measuresOf(document, analysis, chart) : []
    const spanned = (span: TextSpan | undefined): SourceSpan | null => (span ? sourceSpan(lines, span) : null)
    return {
      text,
      ...headers,
      blocks,
      block: chosen,
      chart: chart ?? null,
      hasErrors: analysis.hasErrors,
      measures,
      diagnostics,
      sourceOf: (note) => spanned(sourceMap.spanOf(note)),
      tailOf: (note) => spanned(sourceMap.tailSpanOf(note)),
      commands: chart ? commandsOf(document, analysis, chart, measures) : [],
      branches: chart ? branchesOf(document, analysis, chart) : [],
      startLine: lines.line(analysis.startSpan.start),
      endLine: lines.line(analysis.endSpan.start),
    }
  }

  complete(text: string, line: number, column: number): CompletionResult {
    const document = this.document(text)
    const items = tjaCompletion.at(document, document.lines.offset(line, column - 1), this.messageLanguage)
    const none = { replaceColumn: column, items: [] }
    if (items.length === 0) return none
    const start = document.lines.position(Math.min(...items.map((i) => i.replace.start)))
    if (start.line !== line) return none
    return { replaceColumn: start.column + 1, items: items.map((i) => ({ text: i.insert, label: i.label, detail: i.detail })) }
  }

  hover(text: string, line: number, column: number): HoverInfo | null {
    const document = this.document(text)
    const found = tjaHover.at(document, document.lines.offset(line, column - 1), this.messageLanguage)
    return found ? { span: sourceSpan(document.lines, found.span), markdown: found.markdown } : null
  }

  signature(text: string, line: number, column: number): SignatureInfo | null {
    const document = this.document(text)
    const found = tjaSignatureHelp.at(document, document.lines.offset(line, column - 1))
    if (!found) return null
    return { label: found.label, parameters: found.parameters, active: found.active, summary: summaryIn(found.keyword, this.messageLanguage) }
  }

  folds(text: string): readonly FoldRange[] {
    return tjaFolding.ranges(this.document(text))
  }

  hints(text: string, fromLine: number, toLine: number): readonly InlayHint[] {
    const document = this.document(text)
    const lines = document.lines
    const end = toLine >= lines.lineCount ? text.length : lines.lineStart(toLine + 1)
    return tjaSummary.hints(document, TextSpan.fromBounds(lines.lineStart(fromLine), end)).map((hint) => {
      const { line, column } = lines.position(hint.offset)
      return { line, column: column + 1, label: hint.label }
    })
  }

  actions(analysis: ChartAnalysis, line: number, column: number): readonly CodeAction[] {
    const document = this.document(analysis.text)
    const offset = document.lines.offset(line, column - 1)
    const actions: CodeAction[] = []
    const offer = (action: TjaCodeAction | undefined, isQuickFix: boolean): void => {
      if (action && action.edits.length > 0) actions.push(codeAction(document, action.title, action.edits, isQuickFix))
    }
    for (const d of analysis.diagnostics) {
      if (!(d.tag instanceof TjaDiagnostic) || d.source.line !== line) continue
      for (const fix of tjaQuickFix.fixesFor(document, d.tag, this.messageLanguage)) offer(fix, true)
    }
    const block = analysis.blocks[analysis.block]
    if (block) {
      offer(tjaRefactor.split(document, block.course, block.side, offset, this.messageLanguage), false)
      offer(tjaRefactor.join(document, block.course, block.side, offset, this.messageLanguage), false)
      offer(tjaQuickFix.inlineBalloons(document, block.course, block.side, this.messageLanguage), false)
    }
    return actions
  }

  format(text: string): CodeAction | null {
    const document = this.document(text)
    const edits = tjaFormat.edits(document)
    return edits.length === 0 ? null : codeAction(document, this.word('FormatDocument'), edits, false)
  }

  summaries(text: string): readonly BlockSummary[] {
    const document = this.document(text)
    return tjaSummary.blocks(document).map((summary) => ({
      block: document.blocks.findIndex((b) => b.line === summary.block.line),
      text: tjaSummary.titleIn(summary, this.messageLanguage),
      hash: summary.hash,
    }))
  }

  highlight(text: string): readonly HighlightToken[] {
    const document = this.document(text)
    const tokens: HighlightToken[] = []
    let line = 1
    let lineStart = 0
    /** What the line's command or header is: its argument or value is coloured by it. */
    let name = ''
    let last: HighlightToken | undefined
    for (const token of document.syntax) {
      if (token.kind === TjaSyntaxKind.NewLine) {
        line++
        lineStart = token.span.end
        name = ''
        last = undefined
        continue
      }
      if (token.kind === TjaSyntaxKind.Command || token.kind === TjaSyntaxKind.HeaderKey) name = written(text, token).toUpperCase()
      const kind = highlightKind(token, name)
      const column = token.span.start - lineStart + 1
      // Characters side by side of one kind are one token: notes and blanks are a token each in the syntax.
      if (last && last.kind === kind && last.column + last.length === column) last.length += token.span.length
      else if (kind) tokens.push((last = { line, column, length: token.span.length, kind }))
      else last = undefined
    }
    return tokens
  }

  get branchConditions(): readonly BranchConditionKind[] {
    return CONDITIONS.map(({ key, bigOnly }) => ({
      key,
      name: this.word(`BranchKind_${key}`),
      description: this.word(`BranchKindInfo_${key}`),
      bigOnly: bigOnly === null ? null : this.word(bigOnly),
    }))
  }

  readBranchCondition(condition: string): BranchConditionText | null {
    const parts = condition
      .replace(/(?<=^\s*[a-zA-Z]+)\s*(?=\d)/, ',')
      .split(',')
      .map(tjaText.trim)
    if (parts.length < 3 || parts.length > 4) return null
    const [type, expert, master, less = ''] = parts
    const kind = type.toLowerCase()
    const known = CONDITIONS.find((c) => c.key === kind)
    if (!known || number.tjaNumber(expert) === undefined || number.tjaNumber(master) === undefined) return null
    if (less !== '' && less !== 'l' && less !== 'm') return null
    return { kind, expert, master, bigOnly: known.bigOnly !== null && /^[A-Z]/.test(type), less: less === 'l' }
  }

  writeBranchCondition(condition: BranchConditionText): string {
    const known = CONDITIONS.find((c) => c.key === condition.kind.toLowerCase())
    let kind = known?.key ?? condition.kind
    if (condition.bigOnly && known && known.bigOnly !== null) kind = kind.toUpperCase()
    return `${kind},${tjaText.trim(condition.expert)},${tjaText.trim(condition.master)}${condition.less ? ',l' : ''}`
  }

  /** The five difficulties, less those the file has a single-player block of. */
  newBlockCourses(analysis: ChartAnalysis): readonly BlockCourse[] {
    const taken = new Set(analysis.blocks.filter((b) => b.side === 'single').map((b) => songInfo.difficultyOf(b.course)))
    return songInfo.COURSE_NAMES.map((name, difficulty) => ({ id: name, name, level: STARTING_LEVELS[difficulty] })).filter(
      (_, difficulty) => !taken.has(difficulty),
    )
  }

  private document(text: string): TjaDocument {
    if (!this.last) this.last = new TjaDocument(text)
    else if (this.last.text !== text) this.last = this.last.withText(text)
    return this.last
  }

  private word(key: string): string {
    return translate(this.messageLanguage, key, [])
  }
}

function nothing(text: string): ChartAnalysis {
  return {
    text,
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
}

/** `Oni P1 ★8`: the course's usual name, the player of a two-player block, the stars if known. */
export function blockName(course: string, side: string, level: number): string {
  const difficulty = songInfo.difficultyOf(course)
  let name = difficulty === undefined ? course : songInfo.COURSE_NAMES[difficulty]
  if (side !== 'single') name += ` ${side.toUpperCase()}`
  return level > 0 ? `${name} ★${level}` : name
}

/** The title, stars and media headers; undefined for a file the game would refuse, which the document still reads. */
function infoOf(lines: readonly tjaLines.TjaLine[]): SongInfo | undefined {
  try {
    return songInfo.read(lines)
  } catch (error) {
    if (error instanceof TjaError) return undefined
    throw error
  }
}

/** The last WAVE. */
function audioOf(lines: readonly tjaLines.TjaLine[]): string | null {
  return lines.findLast((l) => l.kind === LineKind.Header && l.key === 'WAVE')?.value || null
}

function sourceSpan(lines: TjaSourceText, span: TextSpan): SourceSpan {
  const { line, column } = lines.position(span.start)
  return { line, column: column + 1, length: span.length }
}

function codeAction(document: TjaDocument, title: string, edits: TjaCodeAction['edits'], isQuickFix: boolean): CodeAction {
  return { title, isQuickFix, edits: edits.map((e) => ({ ...sourceSpan(document.lines, e.span), newText: e.newText })) }
}

function written(text: string, token: TjaSyntaxToken): string {
  return text.slice(token.span.start, token.span.end)
}

function highlightKind(token: TjaSyntaxToken, name: string): HighlightKind | undefined {
  switch (token.kind) {
    case TjaSyntaxKind.Comment:
      return 'comment'
    case TjaSyntaxKind.HeaderKey:
    case TjaSyntaxKind.Colon:
      return name === 'COURSE' ? 'course' : 'headerKey'
    case TjaSyntaxKind.HeaderValue:
      return 'headerValue'
    case TjaSyntaxKind.Command:
      if (name === '#START' || name === '#END') return 'block'
      return STRUCTURE.has(name) || name === '#LEVELHOLD' || name === '#SECTION' ? 'branch' : 'command'
    case TjaSyntaxKind.Argument:
      return name === '#START' || name === '#END' ? 'block' : 'commandArg'
    case TjaSyntaxKind.Blank:
      return 'blank'
    case TjaSyntaxKind.RollEnd:
      return 'roll'
    case TjaSyntaxKind.InlineCount:
      return 'balloonCount'
    case TjaSyntaxKind.Comma:
      return 'comma'
    case TjaSyntaxKind.Note:
      return noteHighlight(token.note)
    default:
      return undefined
  }
}

function noteHighlight(note: NoteKind | undefined): HighlightKind {
  switch (note) {
    case NoteKind.Don:
      return 'don'
    case NoteKind.Ka:
      return 'ka'
    case NoteKind.BigDon:
      return 'bigDon'
    case NoteKind.BigKa:
      return 'bigKa'
    case NoteKind.Roll:
    case NoteKind.BigRoll:
      return 'roll'
    case NoteKind.Balloon:
    case NoteKind.Kusudama:
      return 'balloon'
    default:
      return 'special'
  }
}

/**
 * Each measure with its slots: the note, blank, 8 and unknown tokens in its span (an inline count
 * belongs to the note before it). A slot's time is its note's; blanks lie evenly between the
 * times known around them.
 */
function measuresOf(document: TjaDocument, analysis: TjaAnalysis, chart: TaikoChart): MeasureView[] {
  const { syntax, lines, text } = document
  return analysis.measures.map((m) => {
    const slots: { span: TextSpan; note: ChartNote | null; time: number | undefined }[] = []
    let comma: SourceSpan | null = null
    for (let i = tokenIndexAt(syntax, m.span.start); i < syntax.length && syntax[i].span.start < m.span.end; i++) {
      const token = syntax[i]
      switch (token.kind) {
        case TjaSyntaxKind.Note:
        case TjaSyntaxKind.Blank:
        case TjaSyntaxKind.RollEnd:
        case TjaSyntaxKind.Unknown: {
          const found = analysis.sourceMap.noteAt(token.span.start)
          slots.push({ span: token.span, note: found && !found.tail ? found.note : null, time: found?.tail ? found.note.endTime : found?.note.time })
          break
        }
        case TjaSyntaxKind.InlineCount: {
          const last = slots.at(-1)
          if (last) last.span = TextSpan.fromBounds(last.span.start, token.span.end)
          break
        }
        case TjaSyntaxKind.Comma:
          comma = sourceSpan(lines, token.span)
          break
      }
    }
    const times = slotTimes(
      chart,
      m,
      slots.map((s) => s.time),
    )
    return {
      index: m.index,
      playedIndex: m.playedIndex,
      branchId: m.branchId,
      route: m.route,
      time: m.startTime,
      endTime: m.endTime,
      bpm: m.bpm,
      length: m.length,
      comma,
      tag: m,
      slots: slots.map((s, i): ChartSlot => ({ source: sourceSpan(lines, s.span), token: text.slice(s.span.start, s.span.end), time: times[i], note: s.note })),
    }
  })
}

/**
 * Each slot's time as the parser counts it: from the measure's start, each slot lasts its share
 * of the measure at the BPM in force (a #BPMCHANGE takes effect at the slot it is written before;
 * a #DELAY there adds its time first). Known note times are kept as they are.
 */
function slotTimes(chart: TaikoChart, m: ChartMeasure, known: readonly (number | undefined)[]): number[] {
  if (known.length === 0) return []
  const tempos = chart.tempos.filter(
    (t) => (t.branchId < 0 || (t.branchId === m.branchId && t.route === m.route)) && t.time >= m.startTime - 0.0005 && t.time <= m.endTime + 0.0005,
  )
  let time = m.startTime
  let bpm = m.bpm
  let next = 0
  return known.map((exact) => {
    // Changes written before this slot sit at its time, which the parser keeps to a thousandth of
    // a millisecond (`time.onGrid`): a microsecond covers that and this sum.
    for (; next < tempos.length && tempos[next].time <= time + 0.000001; next++) {
      const tempo = tempos[next]
      if (tempo.resumeTime > tempo.time + 1e-9) time += tempo.resumeTime - tempo.time
      bpm = tempo.bpm
    }
    if (exact !== undefined) time = exact
    const at = exact ?? number.time.onGrid(time * 1000)
    time += ((240 / bpm) * m.length) / known.length
    return at
  })
}

/** The command token at an index with its argument: the span of both, and the argument. */
function commandAt(document: TjaDocument, index: number): { whole: TextSpan; value: string } {
  const { syntax, text } = document
  const command = syntax[index].span
  const after = syntax[index + 1]?.kind === TjaSyntaxKind.Whitespace ? syntax[index + 2] : syntax[index + 1]
  if (after?.kind !== TjaSyntaxKind.Argument) return { whole: command, value: '' }
  return { whole: TextSpan.fromBounds(command.start, after.span.end), value: tjaText.trim(written(text, after)) }
}

/**
 * Every command of the block with when it takes effect: the time of the next slot written after
 * it (the next measure's start for one after a measure's last note; the chart's end after the
 * last). A command before a branch's routes is common to every route; one in a route is that
 * route's, and when nothing follows it there it takes effect where the route ends.
 *
 * (The old app meant this but took the route of the next slot whatever lay between: a #SCROLL
 * before a #BRANCHSTART was shown on the normal route alone, one at the end of #N on #E's.)
 */
function commandsOf(document: TjaDocument, analysis: TjaAnalysis, chart: TaikoChart, measures: readonly MeasureView[]): ChartCommand[] {
  const { syntax, lines, text } = document
  type Place = { offset: number; time: number; branchId: number; route: BranchRoute }
  // Where every slot (and empty measure's comma) is, with its time and route, in text order.
  const places: Place[] = []
  const ends = new Map<string, number>()
  const routeKey = (branchId: number, route: BranchRoute): string => `${branchId}/${route}`
  for (const m of measures) {
    const place = (source: SourceSpan, time: number): void => {
      places.push({ offset: lines.offset(source.line, source.column - 1), time, branchId: m.branchId, route: m.route })
    }
    for (const slot of m.slots) place(slot.source, slot.time)
    if (m.slots.length === 0 && m.comma) place(m.comma, m.time)
    const key = routeKey(m.branchId, m.route)
    ends.set(key, Math.max(ends.get(key) ?? m.endTime, m.endTime))
  }
  places.sort((a, b) => a.offset - b.offset)

  const branchStarts = new Map(chart.branches.map((branch) => [analysis.sourceMap.spanOf(branch)?.start, branch.id]))
  const commands: ChartCommand[] = []
  /** Commands no slot has come after yet, and the branch marker met since: they are the marker's to place. */
  let waiting: { name: string; value: string; whole: TextSpan }[] = []
  let branchId = -1
  let route: BranchRoute | undefined
  let next = 0
  const settle = (at: { time: number; branchId: number; route: BranchRoute }): void => {
    for (const c of waiting) {
      commands.push({ name: c.name, value: c.value, source: sourceSpan(lines, c.whole), time: at.time, branchId: at.branchId, route: at.route })
    }
    waiting = []
  }
  const common = (): { time: number; branchId: number; route: BranchRoute } => ({
    time: places[next]?.time ?? chart.duration,
    branchId: -1,
    route: BranchRoute.Normal,
  })
  /** A marker ends what was written before it: a route's commands stay the route's, others are common. */
  const marker = (): void => {
    const end = route === undefined ? undefined : ends.get(routeKey(branchId, route))
    settle(route === undefined || end === undefined ? common() : { time: end, branchId, route })
  }
  const from = analysis.startSpan.end
  const to = analysis.endSpan.start
  for (let i = tokenIndexAt(syntax, from); i < syntax.length && syntax[i].span.start < to; i++) {
    const token = syntax[i]
    while (next < places.length && places[next].offset <= token.span.start) settle(places[next++])
    if (token.kind !== TjaSyntaxKind.Command) continue
    const name = tjaText.upperInvariant(written(text, token))
    if (!STRUCTURE.has(name)) {
      waiting.push({ name, ...commandAt(document, i) })
      continue
    }
    marker()
    if (name === '#BRANCHSTART') {
      branchId = branchStarts.get(token.span.start) ?? branchId
      route = undefined
    } else if (name === '#BRANCHEND') {
      branchId = -1
      route = undefined
    } else if (branchId >= 0) {
      route = ROUTES[name]
    }
  }
  if (next < places.length) settle(places[next])
  else marker()
  return commands
}

/** The block's branches, each with its #BRANCHSTART as written, in the order they are written. */
function branchesOf(document: TjaDocument, analysis: TjaAnalysis, chart: TaikoChart): ChartBranchMark[] {
  return chart.branches.flatMap((branch): ChartBranchMark[] => {
    const span = analysis.sourceMap.spanOf(branch)
    if (!span) return []
    const { whole, value } = commandAt(document, tokenIndexAt(document.syntax, span.start))
    const { id, time, endTime, decisionTime } = branch
    const start: ChartCommand = { name: '#BRANCHSTART', value, source: sourceSpan(document.lines, whole), time, branchId: -1, route: BranchRoute.Normal }
    return [{ id, start, time, endTime, decisionTime }]
  })
}
