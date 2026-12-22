// The timeline's right-click menus.

import { t } from '@/i18n'
import type { BranchRoute, ChartBranchMark, ChartCommand, ChartEventKind, ChartNote, GridPosition } from '@/model/types'
import { clock } from '@/store/editor'
import { TOOLS, type EditorStore } from '@/store/types'
import type { MenuEntry } from '@/ui'
import { routeName, toolName } from './format'

export const mac = typeof navigator !== 'undefined' && /Mac|iP(hone|ad)/.test(navigator.platform)
const shortcut = (key: string) => (mac ? `⌘${key}` : `Ctrl+${key}`)
const written = (command: ChartCommand) => `${command.name} ${command.value}`.trim()

/** Runs a change when the chart may be changed, and says why when it may not. */
export type Edit = (run: () => void) => void

/** The chart brought to the playhead: its first measure starts there (the song's first beat, found by ear or on the waveform). */
export function startHere(store: EditorStore, edit: Edit): MenuEntry {
  const { playhead, analysis } = store.getState()
  return {
    label: t('FirstMeasureAtPlayhead', clock(playhead)),
    disabled: analysis.measures.length === 0,
    onSelect: () => edit(() => store.do.startFirstMeasureAt(playhead)),
  }
}

const EVENTS: readonly { name: string; label: string; kind: ChartEventKind }[] = [
  { name: '#BPMCHANGE', label: 'InsertHereValue', kind: 'tempo' },
  { name: '#SCROLL', label: 'InsertHereValue', kind: 'scroll' },
  { name: '#MEASURE', label: 'InsertAtMeasure', kind: 'measure' },
  { name: '#DELAY', label: 'InsertHereValue', kind: 'delay' },
  { name: '#GOGOSTART', label: 'InsertHere', kind: 'gogoStart' },
  { name: '#GOGOEND', label: 'InsertHere', kind: 'gogoEnd' },
  { name: '#BARLINEOFF', label: 'InsertHere', kind: 'barlineOff' },
  { name: '#BARLINEON', label: 'InsertHere', kind: 'barlineOn' },
]

function inserts(store: EditorStore, edit: Edit, at: GridPosition): MenuEntry[] {
  return EVENTS.map(({ name, label, kind }) => ({
    label: t(label, name),
    onSelect: () => edit(() => void store.do.insertEvent(kind === 'measure' ? { ...at, step: 0 } : at, kind)),
  }))
}

/** Not in a branch already: branches do not nest. */
const newBranch = (store: EditorStore, edit: Edit, at: GridPosition): MenuEntry => ({
  label: t('NewBranchHere'),
  disabled: at.measure.branchId >= 0,
  onSelect: () => edit(() => void store.do.newBranch(at)),
})

/** What to do with the selected notes (`note`, the one under the pointer, is one of them) and at the place itself. */
export function noteMenu(store: EditorStore, edit: Edit, row: BranchRoute, note: ChartNote | null, at: GridPosition | null): MenuEntry[] {
  const none = store.getState().selected.size === 0
  const { do: act } = store
  const change = (run: () => void) => () => edit(run)
  const items: MenuEntry[] = [
    { label: t('Cut'), shortcut: shortcut('X'), disabled: none, onSelect: change(() => act.cutSelection(row)) },
    { label: t('Copy'), shortcut: shortcut('C'), disabled: none, onSelect: () => act.copySelection(row) },
  ]
  if (at) items.push({ label: t('PasteHere'), disabled: !act.canPaste(), onSelect: change(() => act.paste(at)) })
  items.push(
    { label: t('SelectAll'), shortcut: shortcut('A'), onSelect: () => act.selectAll() },
    { separator: true },
    {
      label: t('ChangeTo'),
      disabled: none,
      items: TOOLS.flatMap(({ kind, key }) =>
        kind === null ? [] : [{ label: toolName(t, kind), shortcut: key, onSelect: change(() => act.changeSelectionKind(kind)) }],
      ),
    },
    { label: t('SwapDonKa'), disabled: none, onSelect: change(() => act.swapSelectionColour()) },
  )
  if (note) items.push({ label: t('ShowInCode'), onSelect: () => act.reveal(note) })
  items.push({ label: t('Delete'), shortcut: '⌫', disabled: none, danger: true, onSelect: change(() => act.deleteSelection()) })
  if (at) items.push({ separator: true }, { label: t('TimelineInsert'), items: inserts(store, edit, at) }, newBranch(store, edit, at))
  items.push({ separator: true }, startHere(store, edit))
  return items
}

function about(store: EditorStore, edit: Edit, command: ChartCommand): MenuEntry[] {
  const items: MenuEntry[] = []
  if (command.value !== '') items.push({ label: t('EditCommand', written(command)), onSelect: () => edit(() => void store.do.editCommand(command)) })
  items.push(
    { label: t('ShowInCode'), onSelect: () => store.do.revealCommand(command) },
    { label: t('RemoveCommand', written(command)), danger: true, onSelect: () => edit(() => store.do.removeCommand(command)) },
  )
  return items
}

/** Commands to write at the place, and those there to change or remove. */
export function commandMenu(store: EditorStore, edit: Edit, commands: readonly ChartCommand[], at: GridPosition | null): MenuEntry[] {
  const items: MenuEntry[] = []
  if (commands.length === 1) items.push(...about(store, edit, commands[0]), { separator: true })
  else if (commands.length > 1) items.push(...commands.map((c) => ({ label: written(c), items: about(store, edit, c) })), { separator: true })
  if (at) items.push(...inserts(store, edit, at), { separator: true }, newBranch(store, edit, at), { separator: true })
  items.push(startHere(store, edit))
  return items
}

/** A branch's condition changed in its dialog, its start shown in the code, or the branch taken out with its normal route kept. */
export function branchMenu(store: EditorStore, edit: Edit, branch: ChartBranchMark): MenuEntry[] {
  return [
    { label: t('EditCommand', written(branch.start)), onSelect: () => edit(() => void store.do.editBranch(branch)) },
    { label: t('ShowInCode'), onSelect: () => store.do.revealCommand(branch.start) },
    { separator: true },
    { label: t('RemoveBranch', routeName(t, 0)), danger: true, onSelect: () => edit(() => store.do.removeBranch(branch, 0)) },
  ]
}
