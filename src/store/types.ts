// The state of the editing scene, and what can be done to it: the TypeScript of the old app's
// EditorViewModel. One store per open project (src/store/editor.ts makes it; `useEditor` reads
// it in React). The parts draw from it and call it; they never talk to each other directly.

import type { StoreApi } from 'zustand/vanilla'
import type { Player } from 'otview'
import type {
  BranchConditionText,
  BranchRoute,
  ChartAnalysis,
  ChartBranchMark,
  ChartCommand,
  ChartDiagnostic,
  ChartEventKind,
  ChartLanguage,
  ChartNote,
  CodeAction,
  GridPosition,
  NewBlock,
  NoteKind,
  TextEdit,
} from '@/model/types'
import type { Settings } from '@/store/settings'

/** Null is the Select tool. */
export type Tool = NoteKind | null
export const TOOLS: readonly { kind: Tool; key: string }[] = [
  { kind: null, key: 'Q' },
  { kind: 1, key: '1' },
  { kind: 2, key: '2' },
  { kind: 3, key: '3' },
  { kind: 4, key: '4' },
  { kind: 5, key: '5' },
  { kind: 6, key: '6' },
  { kind: 7, key: '7' },
  { kind: 9, key: '9' },
  { kind: 16, key: 'G' },
  { kind: 12, key: 'C' },
  { kind: 15, key: 'F' },
]

export type AudioState =
  | { kind: 'none' }
  | { kind: 'loading'; file: string }
  | { kind: 'missing'; file: string }
  | { kind: 'failed'; file: string }
  | { kind: 'ready'; file: string; seconds: number }

/** What the code editor (src/code) gives the store when it is there. */
export interface CodeHandle {
  /** As one undoable change; the caret stays with its text. `textChanged` is called before it returns. */
  apply(edits: readonly TextEdit[]): void
  reveal(line: number, column: number, focus?: boolean): void
  undo(): void
  redo(): void
  find(): void
  focus(): void
  setText(text: string): void
}

export type DialogRequest =
  | { kind: 'event'; event: ChartEventKind; initial: string; resolve(value: string | null): void }
  | { kind: 'command'; command: ChartCommand; resolve(value: string | null): void }
  | { kind: 'branch'; initial: BranchConditionText | null; resolve(value: string | null): void }
  | { kind: 'newBlock'; resolve(value: NewBlock | null): void }
  | { kind: 'confirmLeave'; resolve(value: 'save' | 'discard' | 'cancel'): void }
  | { kind: 'notice'; title: string; text: string; resolve(): void }
  /** `yes` is the words of the button that goes on. */
  | { kind: 'confirm'; title: string; text: string; yes: string; resolve(value: boolean): void }

export type PlayScene = { from: number; auto: boolean }

export type EditorState = {
  projectName: string
  /** Shown in the status bar. */
  filePath: string
  /** "UTF-8", or "SHIFT_JIS → UTF-8" for a file read in another encoding (it starts unsaved). */
  encoding: string
  hosted: boolean
  readOnly: boolean

  text: string
  dirty: boolean
  analysis: ChartAnalysis
  /** The shown chart is the current text's and has no errors: the timeline may edit it. */
  chartIsCurrent: boolean
  /** Goes up with every new analysis. */
  revision: number
  block: number
  /** Errors first, then warnings, then information. */
  diagnostics: readonly ChartDiagnostic[]
  summary: string

  caret: { line: number; column: number }
  /** Seconds on the audio's clock, as ChartNote.time. Changes every frame while playing: read it with `subscribe`, not a hook. */
  playhead: number
  /**
   * What put the playhead where it is, set together with it: `caret` when it followed the code's
   * caret, which must then not be moved back to it; `play` while playing; `seek` by hand.
   */
  playheadBy: 'caret' | 'play' | 'seek'
  playing: boolean
  route: BranchRoute
  /** Grid lines per 4/4 measure. */
  division: number
  tool: Tool
  selected: ReadonlySet<ChartNote>
  /** The status bar's message. */
  message: string | null

  audio: AudioState
  /** The decoded song, for the waveform. */
  song: AudioBuffer | null
  /** The song's file, for the player (`setMusic` takes a copy). */
  songBytes: ArrayBuffer | null
  showProblems: boolean
  dialog: DialogRequest | null
  /** The play scene over the editor, or null. */
  play: PlayScene | null
  exporting: boolean
}

export interface EditorActions {
  // The code editor
  attachCode(code: CodeHandle | null): void
  textChanged(text: string): void
  /** `movePlayhead` false when the caret was itself moved to follow the playhead. */
  caretMoved(line: number, column: number, movePlayhead?: boolean): void
  undo(): void
  redo(): void
  find(): void
  format(): void
  actionsAt(line: number, column: number): readonly CodeAction[]
  run(action: CodeAction): void
  reveal(note: ChartNote): void
  revealCommand(command: ChartCommand): void
  goTo(diagnostic: ChartDiagnostic): void
  toggleProblems(): void

  // The player (src/lane). The store starts, pauses and seeks it, always with the playhead; whoever
  // attaches it opens the chart, the song, the route and the volumes in it. Opening another text in
  // it stops it: null is attached meanwhile (playing goes on by the page's clock) and the player
  // again once it is open, which then goes on from the playhead.
  attachPlayer(player: Player | null): void
  togglePlay(): void
  rewind(): void
  /** The playhead somewhere by hand; the caret follows. */
  seek(time: number): void
  playScene(from: 'here' | 'start'): void
  closePlay(): void
  setRoute(route: BranchRoute): void
  /** The shown block chosen again: back to its start, the playhead and the code. */
  setBlock(block: number): void

  // The timeline
  setTool(tool: Tool): void
  setDivision(division: number): void
  select(notes: Iterable<ChartNote>, add?: boolean): void
  toggleSelected(note: ChartNote): void
  clearSelection(): void
  selectAll(): void
  moveSelection(steps: number, row: BranchRoute): void
  deleteSelection(): void
  changeSelectionKind(kind: NoteKind): void
  swapSelectionColour(): void
  copySelection(row: BranchRoute): void
  cutSelection(row: BranchRoute): void
  canPaste(): boolean
  paste(at: GridPosition): void
  placeNote(at: GridPosition, end?: GridPosition | null): void
  removeNote(note: ChartNote): void
  resizeRoll(note: ChartNote, end: GridPosition, row: BranchRoute): void
  insertEvent(at: GridPosition, kind: ChartEventKind): Promise<void>
  editCommand(command: ChartCommand): Promise<void>
  removeCommand(command: ChartCommand): void
  moveCommand(command: ChartCommand, to: GridPosition): void
  newBranch(at: GridPosition): Promise<void>
  editBranch(branch: ChartBranchMark): Promise<void>
  removeBranch(branch: ChartBranchMark, keep?: BranchRoute): void
  startFirstMeasureAt(time: number): void
  newBlock(): Promise<void>

  // The file
  save(): Promise<boolean>
  reopenWith(encoding: string): Promise<void>
  /** Asks about unsaved changes; false when the person stays. */
  confirmLeave(): Promise<boolean>
  /** The chart's WAVE made another file of the project (after converting it). */
  useSong(file: string): Promise<void>
  /** A file beside the chart, as the chart names it (its lyrics, its movie); null when there is none. */
  readFile(name: string): Promise<Uint8Array | null>
  say(message: string | null): void
  ask(dialog: DialogRequest): void
  closeDialog(): void
  setExporting(exporting: boolean): void
  settingsChanged(settings: Settings): void
  dispose(): void
}

export type EditorStore = StoreApi<EditorState> & { readonly do: EditorActions; readonly language: ChartLanguage; readonly player: () => Player | null }
