// What the editor knows of a chart being edited, whatever reads it: the TypeScript of the old
// app's OurTaikoEdit.Core.Languages (ChartAnalysis, IChartLanguage, LanguageFeatures). The code
// editor, the timeline and the dialogs only use these; src/tja is the one implementation.
//
// Places in the text are 1-based lines and columns in UTF-16 units, as Monaco counts them.

import type { BranchRoute, ChartNote, NoteKind, TaikoChart } from 'tjaparser'

export type { BranchRoute, ChartNote, NoteKind, TaikoChart }

export type Severity = 'information' | 'warning' | 'error'

/** Length 0 marks the whole line; line 0 is nowhere. */
export type SourceSpan = { line: number; column: number; length: number }

/**
 * A command line of the block: its name (with `#`, upper case), its argument, where it is written,
 * the time it takes effect (that of the next slot) and the route it is on (branchId -1: every route).
 */
export type ChartCommand = { name: string; value: string; source: SourceSpan; time: number; branchId: number; route: BranchRoute }

/** `tag` is the language's own diagnostic, for its quick fixes. */
export type ChartDiagnostic = { source: SourceSpan; message: string; severity: Severity; code?: string; tag?: unknown }

/** One playable block of the file (a TJA `#START` … `#END`). */
export type ChartBlock = { index: number; name: string; course: string; side: string; level: number; startLine: number; isBranching: boolean }

/** A branch of the parsed block: `start.value` is its condition as written. */
export type ChartBranchMark = { id: number; start: ChartCommand; time: number; endTime: number; decisionTime: number }

/** One character position of a measure. */
export type ChartSlot = { source: SourceSpan; token: string; time: number; note: ChartNote | null }

/** A measure of the parsed block, on the common part (branchId -1) or one route of a branch. */
export type MeasureView = {
  /** In written order, the routes of a branch one after another. */
  index: number
  /** Its number as played, from 0: the routes of a branch count alike. */
  playedIndex: number
  branchId: number
  route: BranchRoute
  time: number
  endTime: number
  bpm: number
  /** As a fraction of a 4/4 measure. */
  length: number
  slots: readonly ChartSlot[]
  /** Null when there is none written. */
  comma: SourceSpan | null
  /** The language's own measure object, for its editing. */
  tag?: unknown
}

export type ChartAnalysis = {
  /** The text this analysis is of; edits apply to it. */
  text: string
  blocks: readonly ChartBlock[]
  /** Index into `blocks` of the parsed block, -1 when there is none. */
  block: number
  /** Read on past errors where the reader can; null when there is none. Timeline edits need `hasErrors` false. */
  chart: TaikoChart | null
  hasErrors: boolean
  measures: readonly MeasureView[]
  diagnostics: readonly ChartDiagnostic[]
  title: string
  /** The song's file as the chart names it. */
  audio: string | null
  /** The block's lyric files, background movie (BGMOVIE) and background picture (BGIMAGE) as the chart names them. */
  lyrics: readonly string[]
  movie: { file: string; offset: number } | null
  picture: string | null
  /** SCENEPRESET, if the chart has one. */
  scenePreset: string | null
  sourceOf(note: ChartNote): SourceSpan | null
  tailOf(note: ChartNote): SourceSpan | null
  /** Every command of the block that is not structure (#START, #BRANCHSTART, #N …), in text order. */
  commands: readonly ChartCommand[]
  branches: readonly ChartBranchMark[]
  /** The parsed block's lines, from its #START to its #END. */
  startLine: number
  endLine: number
}

/** `length` characters (which may cross lines) at line:column become `newText`. */
export type TextEdit = { line: number; column: number; length: number; newText: string }

export type EditResult = { ok: true; edits: readonly TextEdit[] } | { ok: false; error: string }

/** A place on a measure's grid: step `step` of `steps` across the whole measure, on a route's row. */
export type GridPosition = { measure: MeasureView; step: number; steps: number; route: BranchRoute }

/** `partner`: a big note written as a hand-holding one (TJA `A`, `B`). */
export type NotePlacement = { at: GridPosition; kind: NoteKind; end?: GridPosition | null; partner?: boolean }

export type ChartEventKind = 'tempo' | 'scroll' | 'measure' | 'gogoStart' | 'gogoEnd' | 'barlineOff' | 'barlineOn' | 'delay'

export type BranchConditionKind = { key: string; name: string; description: string; bigOnly: string | null }
export type BranchConditionText = { kind: string; expert: string; master: string; bigOnly: boolean; less: boolean }

export type BlockCourse = { id: string; name: string; level: number }
export type ImportedBlock = { bpm: number; balloonHits: readonly (number | null)[]; body: readonly string[]; report?: string | null }
/** `from` is an index into the analysis' blocks, -1 for none. */
export type NewBlock = {
  course: string
  level: number
  from: number
  tempo: boolean
  branches: boolean
  gogo: boolean
  imported?: ImportedBlock | null
}

export type CompletionItem = { text: string; label: string; detail: string }
/** Items replace the text from `replaceColumn` up to the caret. */
export type CompletionResult = { replaceColumn: number; items: readonly CompletionItem[] }
export type HoverInfo = { span: SourceSpan; markdown: string }
/** Parameters are [start, length] in `label`. */
export type SignatureInfo = { label: string; parameters: readonly (readonly [number, number])[]; active: number; summary: string | null }
export type FoldRange = { startLine: number; endLine: number; kind: string }
export type InlayHint = { line: number; column: number; label: string }
export type CodeAction = { title: string; edits: readonly TextEdit[]; isQuickFix: boolean }
export type BlockSummary = { block: number; text: string; hash: string }
export type HighlightToken = { line: number; column: number; length: number; kind: string }

export type MessageLanguage = 'en' | 'zh' | 'ja'

/** Timeline edits as text edits on the analysed text (the old app's IChartEditing; same rules). */
export interface ChartEditing {
  edit(analysis: ChartAnalysis, remove: readonly ChartNote[], place: readonly NotePlacement[]): EditResult
  insertEvent(analysis: ChartAnalysis, at: GridPosition, kind: ChartEventKind, value: string | null): EditResult
  removeCommand(analysis: ChartAnalysis, command: ChartCommand): EditResult
  changeCommand(analysis: ChartAnalysis, command: ChartCommand, value: string): EditResult
  moveCommand(analysis: ChartAnalysis, command: ChartCommand, to: GridPosition): EditResult
  insertBranch(analysis: ChartAnalysis, measure: MeasureView, condition: string): EditResult
  removeBranch(analysis: ChartAnalysis, branch: ChartBranchMark, keep: BranchRoute): EditResult
  moveStart(analysis: ChartAnalysis, time: number): EditResult
  setAudio(analysis: ChartAnalysis, file: string): EditResult
  insertBlock(analysis: ChartAnalysis, block: NewBlock): EditResult
}

/** Synchronous, on the page's thread; it keeps the last document, so blocks an edit did not touch are not read again. */
export interface ChartLanguage {
  readonly id: 'tja'
  readonly displayName: string
  readonly fileExtension: string
  messageLanguage: MessageLanguage
  createTemplate(title: string, audioFile: string | null): string
  /** Never throws: problems are diagnostics. An out-of-range block picks the first. */
  analyze(text: string, block: number): ChartAnalysis
  complete(text: string, line: number, column: number): CompletionResult
  hover(text: string, line: number, column: number): HoverInfo | null
  signature(text: string, line: number, column: number): SignatureInfo | null
  folds(text: string): readonly FoldRange[]
  hints(text: string, fromLine: number, toLine: number): readonly InlayHint[]
  actions(analysis: ChartAnalysis, line: number, column: number): readonly CodeAction[]
  /** Null when there is nothing to change. */
  format(text: string): CodeAction | null
  summaries(text: string): readonly BlockSummary[]
  /** Tokens for colouring; kinds as src/tja/language.ts names them (`HIGHLIGHT_KINDS`). */
  highlight(text: string): readonly HighlightToken[]
  readonly branchConditions: readonly BranchConditionKind[]
  readBranchCondition(written: string): BranchConditionText | null
  writeBranchCondition(condition: BranchConditionText): string
  newBlockCourses(analysis: ChartAnalysis): readonly BlockCourse[]
  readonly editing: ChartEditing
}
