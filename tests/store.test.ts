// The editing scene without its views (the old app's SceneTests of EditorViewModel): a chart in a
// folder of the test's, a code editor and a player that only keep what they are told.

import { NoteKind } from 'otview/chart'
import type { Player } from 'otview'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { applyEdits } from '@/model/text'
import type { GridPosition } from '@/model/types'
import { type ChartHost, clock, createEditor } from '@/store/editor'
import { defaults, useSettings } from '@/store/settings'
import type { CodeHandle, EditorState, EditorStore } from '@/store/types'

vi.mock('@/store/song', () => ({
  decodeSong: async (bytes: ArrayBuffer) => {
    if (bytes.byteLength < 4) throw new Error('no sound')
    return { duration: bytes.byteLength } as AudioBuffer
  },
}))

const CHART = `TITLE:Scene
BPM:120
WAVE:song.ogg
COURSE:Oni
LEVEL:5
#START
1000100010001000,
1010000000001000,
#GOGOSTART
3000400030004000,
#GOGOEND
5000000008000000,
#END

COURSE:Hard
LEVEL:3
#START
1000,
#END
`

const BRANCHES = `TITLE:Branches
BPM:120
COURSE:Oni
LEVEL:5
#START
1000100010001000,
#BRANCHSTART p,60,85
#N
1000200010002000,
1000000010000000,
#E
1010201010102010,
,
#M
1111222211112222,
2222111122221111,
#BRANCHEND
6000000000000008,
#END
`

type Fake = ChartHost & { files: Map<string, Uint8Array>; saved: string[]; dirty: boolean[]; blocks: number[] }
const utf8 = (text: string) => new TextEncoder().encode(text)

function hostOf(chart: string | Uint8Array | null, more: Partial<ChartHost> = {}): Fake {
  const files = new Map<string, Uint8Array>([['song.ogg', new Uint8Array(8)]])
  const host: Fake = {
    name: 'Scene',
    path: '/charts/Scene/song.tja',
    hosted: false,
    readOnly: false,
    readChart: async () => (typeof chart === 'string' ? utf8(chart) : chart),
    saveChart: async (text) => void host.saved.push(text),
    readFile: async (name) => files.get(name) ?? null,
    writeFile: async (name, data) => void files.set(name, data),
    lastBlock: 0,
    blockChanged: (block) => void host.blocks.push(block),
    dirtyChanged: (dirty) => void host.dirty.push(dirty),
    files,
    saved: [],
    dirty: [],
    blocks: [],
    ...more,
  }
  return host
}

/** A code editor with an undo of its own, as Monaco has. */
function codeOf(store: EditorStore) {
  let text = store.getState().text
  const undo: string[] = []
  const change = (next: string) => {
    undo.push(text)
    text = next
    store.do.textChanged(text)
  }
  const revealed: [number, number][] = []
  const code: CodeHandle = {
    apply(edits) {
      change(applyEdits(text, edits))
      // The caret goes with its text, and says so.
      store.do.caretMoved(1, 1)
    },
    reveal(line, column) {
      revealed.push([line, column])
      store.do.caretMoved(line, column)
    },
    undo() {
      text = undo.pop() ?? text
      store.do.textChanged(text)
    },
    redo() {},
    find() {},
    focus() {},
    setText: change,
  }
  store.do.attachCode(code)
  return { type: change, revealed, line: (n: number) => text.split('\n')[n - 1], text: () => text }
}

const open: EditorStore[] = []
async function edit(chart: string | Uint8Array | null = CHART, more: Partial<ChartHost> = {}) {
  const host = hostOf(chart, more)
  const store = await createEditor(host)
  open.push(store)
  return { store, host, code: codeOf(store), now: () => store.getState() }
}
const at = (state: EditorState, measure: number, step: number, steps = 16, route: 0 | 1 | 2 = 0): GridPosition => ({ measure: state.analysis.measures[measure], step, steps, route })
/** Lets what was started by the store and waits for nothing but promises be done. */
const settled = () => vi.advanceTimersByTimeAsync(0)

beforeEach(() => {
  vi.useFakeTimers()
  useSettings.setState({ ...defaults, language: 'en' })
})
afterEach(() => {
  for (const store of open.splice(0)) store.do.dispose()
  vi.useRealTimers()
})

describe('opening', () => {
  test('shows the block the chart was left at, with its problems, summary and song', async () => {
    const { store, now } = await edit(CHART, { lastBlock: 1 })
    expect(now()).toMatchObject({ block: 1, dirty: false, encoding: 'UTF-8', chartIsCurrent: true, message: null })
    expect(now().analysis.blocks.map((block) => block.name)).toEqual(['Oni ★5', 'Hard ★3'])
    expect(now().summary).toContain('1 note')
    await settled()
    expect(now().audio).toEqual({ kind: 'ready', file: 'song.ogg', seconds: 8 })
    expect(now().songBytes?.byteLength).toBe(8)
    store.do.setBlock(0)
    // The same song is not read again.
    expect(now().audio.kind).toBe('ready')
  })

  test('a block that is not there any more is the first', async () => {
    const { now, host } = await edit(CHART, { lastBlock: 7 })
    expect(now().block).toBe(0)
    expect(host.blocks).toEqual([0])
  })

  test('a new chart is the template, and what was kept from a crash is unsaved', async () => {
    const template = await edit(null)
    expect(template.now().text).toContain('TITLE:Scene')
    expect(template.now().analysis.blocks.length).toBeGreaterThan(0)
    const recovered = await edit(CHART, { unsaved: `${CHART}// more\n` })
    expect(recovered.now()).toMatchObject({ dirty: true, text: `${CHART}// more\n` })
    expect(recovered.host.dirty).toEqual([true])
  })

  test('says when the song is not there or is none', async () => {
    const missing = await edit(CHART.replace('song.ogg', 'gone.ogg'))
    await settled()
    expect(missing.now().audio).toEqual({ kind: 'missing', file: 'gone.ogg' })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    missing.host.files.set('text.ogg', new Uint8Array(1))
    await missing.store.do.useSong('text.ogg')
    await settled()
    expect(missing.now().audio).toEqual({ kind: 'failed', file: 'text.ogg' })
    expect(missing.code.line(3)).toBe('WAVE:text.ogg')
    warn.mockRestore()
  })
})

describe('typing', () => {
  test('is read again when it rests, and told of once', async () => {
    const { code, now, store } = await edit()
    const before = now().analysis
    code.type(CHART.replace('1000100010001000,', '1000100010001001,'))
    expect(now()).toMatchObject({ dirty: true, analysis: before })
    await vi.advanceTimersByTimeAsync(100)
    code.type(CHART.replace('1000100010001000,', '1000100010001011,'))
    const told: EditorState[] = []
    store.subscribe((state) => told.push(state))
    await vi.advanceTimersByTimeAsync(170)
    expect(told).toEqual([])
    await vi.advanceTimersByTimeAsync(20)
    expect(told).toHaveLength(1)
    expect(told[0].analysis.text).toBe(told[0].text)
    expect(told[0].revision).toBe(2)
  })

  test('a text without a chart keeps the last good one, which is not edited', async () => {
    const { code, now, store } = await edit()
    const { chart, measures } = now().analysis
    const { language } = store
    const analyze = language.analyze.bind(language)
    language.analyze = (text, block) => ({ ...analyze(text, block), chart: null, measures: [], hasErrors: true })
    const unreadable = CHART.replace('1000100010001000,', '1000')
    code.type(unreadable)
    await vi.advanceTimersByTimeAsync(200)
    expect(now().analysis).toMatchObject({ hasErrors: true, text: unreadable })
    expect(now().analysis.chart).toBe(chart)
    expect(now().analysis.measures).toBe(measures)
    expect(now().chartIsCurrent).toBe(false)
    store.do.placeNote(at(now(), 0, 1))
    expect(now().message).toContain('Fix the errors')
    expect(code.text()).toBe(unreadable)
  })

  test('problems come worst first', async () => {
    const { now } = await edit(CHART.replace('#GOGOSTART', '#BPMCHANGE x').replace('LEVEL:5', 'LEVEL:55\nNOSUCH:1'))
    const order = { error: 0, warning: 1, information: 2 }
    const severities = now().diagnostics.map((d) => order[d.severity])
    expect(severities.length).toBeGreaterThan(1)
    expect(severities).toEqual([...severities].sort())
  })

  test('back to what is saved is not unsaved', async () => {
    const { code, now, host } = await edit()
    code.type(`${CHART}//`)
    code.type(CHART)
    expect(now().dirty).toBe(false)
    expect(host.dirty).toEqual([true, false])
  })
})

describe('the caret and the playhead', () => {
  test('the playhead goes to the slot under the caret, in the caret’s own block', async () => {
    const { now, store, host } = await edit()
    store.do.caretMoved(8, 3)
    expect(now()).toMatchObject({ caret: { line: 8, column: 3 }, playheadBy: 'caret' })
    expect(now().playhead).toBeCloseTo(2.25)
    store.do.caretMoved(18, 3)
    expect(now().block).toBe(1)
    expect(now().playhead).toBeCloseTo(1)
    expect(host.blocks).toEqual([1])
    // Moved to follow the playhead: nothing follows it.
    store.do.caretMoved(8, 1, false)
    expect(now()).toMatchObject({ block: 1, caret: { line: 8, column: 1 } })
  })

  test('waits for the text to be read when the caret moved by typing', async () => {
    const { now, store, code } = await edit()
    code.type(CHART.replace('1010000000001000,', '1010000000001000,\n1000,'))
    store.do.caretMoved(9, 2)
    const before = now().playhead
    await vi.advanceTimersByTimeAsync(200)
    expect(now().playhead).not.toBe(before)
    expect(now().playhead).toBeCloseTo(4.5)
    expect(now().playheadBy).toBe('caret')
  })

  test('the caret in another route of a branch chooses that route', async () => {
    const { now, store } = await edit(BRANCHES)
    const put = (line: number, column: number) => {
      store.do.caretMoved(line, column)
      return [now().route, now().playhead]
    }
    expect(now().route).toBe(0)
    expect(put(12, 5)).toEqual([1, 2.5])
    expect(put(15, 9)).toEqual([2, 3])
    // A marker's line changes nothing.
    expect(put(11, 1)[0]).toBe(2)
    expect(put(9, 1)).toEqual([0, 2])
    // An empty measure at its comma.
    expect(put(13, 1)).toEqual([1, 4])
    // The part every route plays keeps the route that was chosen.
    expect(put(6, 1)).toEqual([1, 0])
    expect(put(18, 1)).toEqual([1, 6])
  })

  test('a block chosen by hand keeps the playhead; chosen again it goes to its start', async () => {
    const { now, store, code } = await edit()
    store.do.seek(1.3)
    store.do.setBlock(1)
    expect(now()).toMatchObject({ block: 1, playhead: 1.3, playheadBy: 'seek' })
    store.do.setBlock(1)
    expect(now().playhead).toBe(0)
    // Its #START (line 17) and first measure come into view; so they do with the playhead there already.
    expect(code.revealed).toEqual([[17, 1], [18, 1]])
    store.do.setBlock(1)
    expect(code.revealed).toHaveLength(4)
    expect(now()).toMatchObject({ block: 1, playhead: 0, playheadBy: 'seek' })
  })

  test('the start of a block typed into is where it is now', async () => {
    const { now, store, code } = await edit()
    code.type(CHART.replace('TITLE:Scene', 'TITLE:Scene\nSUBTITLE:More'))
    store.do.setBlock(0)
    expect(code.revealed).toEqual([[7, 1], [8, 1]])
    expect(now().playhead).toBe(0)
  })
})

describe('the timeline', () => {
  test('a note is placed with the tool and taken away; undo brings the text back', async () => {
    const { now, store, code } = await edit()
    store.do.setTool(NoteKind.Ka)
    store.do.placeNote(at(now(), 0, 1))
    expect(now().message).toBeNull()
    expect(code.line(7)).toBe('1200100010001000,')
    expect(now().analysis.text).toBe(code.text())
    // The caret the change carried along took no playhead with it.
    expect(now().playheadBy).toBe('seek')
    store.do.removeNote(now().analysis.chart!.notes[1])
    expect(code.line(7)).toBe('1000100010001000,')
    store.do.undo()
    expect(code.line(7)).toBe('1200100010001000,')
    expect(now().analysis.text).toBe(code.text())
    // Without a tool nothing is.
    store.do.setTool(null)
    store.do.placeNote(at(now(), 0, 2))
    expect(code.line(7)).toBe('1200100010001000,')
  })

  test('works without a code editor too', async () => {
    const { now, store } = await edit()
    store.do.attachCode(null)
    store.do.placeNote(at(now(), 0, 1))
    expect(now().text.split('\n')[6]).toBe('1100100010001000,')
    expect(now().dirty).toBe(true)
  })

  test('selected notes are moved, copied and pasted, and stay selected', async () => {
    const { now, store, code } = await edit()
    const notes = now().analysis.chart!.notes
    store.do.select([notes[0]])
    store.do.moveSelection(1, 0)
    expect(code.line(7)).toBe('0100100010001000,')
    expect([...now().selected].map((note) => note.time)).toEqual([0.125])
    expect(now().analysis.chart!.notes).toContain([...now().selected][0])

    store.do.select(now().analysis.chart!.notes.slice(1, 4))
    store.do.copySelection(0)
    expect(now().message).toContain('3')
    store.do.paste(at(now(), 1, 4))
    expect(now().message).toBeNull()
    expect(code.line(8)).toBe('1010100010001000,')
    expect(now().selected.size).toBe(3)

    // Off the end of the chart nothing is changed.
    const text = code.text()
    store.do.paste(at(now(), 3, 12))
    expect(now().message).not.toBeNull()
    store.do.select([now().analysis.chart!.notes[0]])
    store.do.moveSelection(-4, 0)
    expect(now().message).not.toBeNull()
    expect(code.text()).toBe(text)
  })

  test('a selection is added to, toggled and cleared, and typing elsewhere keeps it', async () => {
    const { now, store, code } = await edit()
    const notes = now().analysis.chart!.notes
    store.do.select([notes[0]])
    store.do.select([notes[0], notes[1]], true)
    store.do.toggleSelected(notes[2])
    store.do.toggleSelected(notes[0])
    expect(now().selected).toEqual(new Set([notes[1], notes[2]]))
    code.type(CHART.replace('3000400030004000,', '3000,'))
    await vi.advanceTimersByTimeAsync(200)
    expect([...now().selected].map((note) => note.time)).toEqual([0.5, 1])
    store.do.clearSelection()
    const empty = now().selected
    store.do.clearSelection()
    expect(now().selected).toBe(empty)
    store.do.selectAll()
    expect(now().selected.size).toBe(now().analysis.chart!.notes.length)
    // Another block has other notes.
    store.do.setBlock(1)
    expect(now().selected.size).toBe(0)
  })

  test('hand-holding notes stay hand-holding when moved, recoloured and pasted', async () => {
    const { now, store, code } = await edit(CHART.replace('3000400030004000,', 'A000B00030004000,'))
    store.do.select(now().analysis.chart!.notes.filter((note) => note.partner))
    store.do.moveSelection(1, 0)
    expect(code.line(10)).toBe('0A000B0030004000,')
    store.do.swapSelectionColour()
    expect(code.line(10)).toBe('0B000A0030004000,')
    store.do.copySelection(0)
    store.do.paste(at(now(), 0, 1))
    expect(code.line(7)).toBe('1B001A0010001000,')
    // A small note has no hand-holding form.
    store.do.changeSelectionKind(NoteKind.Don)
    expect(code.line(7)).toBe('1100110010001000,')
    // A short note does not become a long one.
    store.do.changeSelectionKind(NoteKind.Roll)
    expect(now().message).not.toBeNull()
    expect(code.line(7)).toBe('1100110010001000,')
  })

  test('a recoloured note keeps its place, on the grid or not', async () => {
    const { now, store, code } = await edit(CHART.replace('1000100010001000,', '10010,'))
    store.do.setDivision(4)
    store.do.select([now().analysis.chart!.notes[1]])
    store.do.swapSelectionColour()
    expect(code.line(7)).toBe('10020,')
  })

  test('a roll’s end and a command are dragged', async () => {
    const { now, store, code } = await edit()
    const roll = now().analysis.chart!.notes.find((note) => note.kind === NoteKind.Roll)!
    store.do.resizeRoll(roll, at(now(), 3, 12), 0)
    expect(code.line(12)).toBe('5000000000008000,')
    expect([...now().selected].map((note) => note.kind)).toEqual([NoteKind.Roll])
    const end = now().analysis.commands.find((command) => command.name === '#GOGOEND')!
    store.do.moveCommand(end, at(now(), 3, 4))
    expect(code.text()).toContain('3000400030004000,\n5000\n#GOGOEND\n000000008000,')
    store.do.removeCommand(now().analysis.commands.find((command) => command.name === '#GOGOEND')!)
    expect(code.text()).not.toContain('#GOGOEND')
  })

  test('an edit asked for with places of the text before typing lands in the new text', async () => {
    const { now, store, code } = await edit()
    const measure = at(now(), 1, 1)
    code.type(CHART.replace('TITLE:Scene', 'TITLE:Scene\nSUBTITLE:More'))
    store.do.placeNote(measure)
    expect(code.line(9)).toBe('1110000000001000,')
    const [note] = now().analysis.chart!.notes
    code.type(`${code.text()}\n`)
    store.do.removeNote(note)
    expect(code.line(8)).toBe('0000100010001000,')
  })

  test('the first measure is put at a time, the playhead with it', async () => {
    const { now, store, code } = await edit()
    store.do.startFirstMeasureAt(1.5)
    expect(code.line(3)).toBe('OFFSET:-1.5')
    expect(now()).toMatchObject({ playhead: 1.5, playheadBy: 'seek' })
    expect(now().message).toContain('00:01.500')
    expect(clock(62.3456)).toBe('01:02.346')
    expect(clock(-0.25)).toBe('-00:00.250')
  })

  test('a chart for reading only is not changed', async () => {
    const { now, store, code } = await edit(CHART, { readOnly: true })
    store.do.placeNote(at(now(), 0, 1))
    expect(now()).toMatchObject({ dirty: false, message: 'This chart is open for reading only.' })
    expect(code.text()).toBe(CHART)
    expect(await store.do.save()).toBe(false)
  })
})

describe('asking', () => {
  test('a command is inserted at once or after its value was given', async () => {
    const { now, store, code } = await edit()
    await store.do.insertEvent(at(now(), 1, 0), 'gogoEnd')
    expect(code.text()).toContain('1000100010001000,\n#GOGOEND\n1010000000001000,')
    const asked = store.do.insertEvent(at(now(), 0, 0), 'tempo')
    const { dialog } = now()
    expect(dialog).toMatchObject({ kind: 'event', event: 'tempo', initial: '120' })
    if (dialog?.kind === 'event') dialog.resolve('150')
    await asked
    expect(now().dialog).toBeNull()
    expect(code.text()).toContain('#START\n#BPMCHANGE 150\n1000100010001000,')
    const called = store.do.editCommand(now().analysis.commands[0])
    store.do.closeDialog()
    await called
    expect(now().dialog).toBeNull()
    expect(code.text()).toContain('#BPMCHANGE 150')
  })

  test('a branch is made, changed and removed', async () => {
    const { now, store, code } = await edit()
    const answer = (value: string) => {
      const { dialog } = now()
      if (dialog?.kind === 'branch') dialog.resolve(value)
      return dialog
    }
    const made = store.do.newBranch(at(now(), 1, 0))
    expect(answer('p,60,85')).toMatchObject({ initial: null })
    await made
    expect(now().analysis.branches).toHaveLength(1)
    const changed = store.do.editBranch(now().analysis.branches[0])
    expect(answer('r,1,2')).toMatchObject({ initial: { kind: 'p', expert: '60', master: '85' } })
    await changed
    expect(code.text()).toContain('#BRANCHSTART r,1,2\n')
    await store.do.newBranch(at(now(), 1, 0))
    expect(now().message).toBe('That measure is already in a branch.')
    store.do.removeBranch(now().analysis.branches[0])
    expect(code.text()).toBe(CHART)
  })

  test('a new difficulty is added and shown', async () => {
    const { now, store, host } = await edit()
    const asked = store.do.newBlock()
    const { dialog } = now()
    if (dialog?.kind === 'newBlock') dialog.resolve({ course: 'Easy', level: 2, from: 0, tempo: true, branches: true, gogo: true })
    await asked
    expect(now().block).toBe(2)
    expect(now().analysis.blocks[2].name).toBe('Easy ★2')
    expect(now().message).toContain('Easy ★2')
    expect(host.blocks).toEqual([2])
  })
})

describe('the file', () => {
  test('is saved; typing meanwhile is still unsaved', async () => {
    let finish = () => {}
    const { now, store, code, host } = await edit(CHART, { saveChart: () => new Promise((resolve) => (finish = () => resolve())) })
    code.type(`${CHART}// 1`)
    const saving = store.do.save()
    expect(await store.do.save()).toBe(false)
    code.type(`${CHART}// 12`)
    finish()
    expect(await saving).toBe(true)
    expect(now().dirty).toBe(true)
    expect(now().message).toContain('song.tja')
    code.type(`${CHART}// 1`)
    expect(host.dirty).toEqual([true, false])
  })

  test('refused by its website stays unsaved, with the caret where it is wrong', async () => {
    let answer: { line?: number; message?: string } | undefined = { line: 3, message: 'Line 3: bad' }
    const { now, store, code, host } = await edit(CHART, { hosted: true, saveChart: async () => answer })
    code.type(`${CHART}// edited`)
    expect(await store.do.save()).toBe(false)
    expect(now()).toMatchObject({ dirty: true, message: 'Line 3: bad' })
    expect(code.revealed).toEqual([[3, 1]])
    answer = undefined
    expect(await store.do.save()).toBe(true)
    expect(host.dirty).toEqual([true, false])
  })

  test('that cannot be written says so', async () => {
    const { now, store, code } = await edit(CHART, { saveChart: () => Promise.reject(new Error('The disk is full.')) })
    code.type(`${CHART}//`)
    const saving = store.do.save()
    await settled()
    expect(now().dialog).toMatchObject({ kind: 'notice', text: 'The disk is full.' })
    store.do.closeDialog()
    expect(await saving).toBe(false)
    expect(now().dirty).toBe(true)
  })

  test('in another encoding is unsaved, and is read again in the one chosen', async () => {
    // 千本樱 in GB18030.
    const bytes = new Uint8Array([...utf8('TITLE:'), 0xc7, 0xa7, 0xb1, 0xbe, 0xd3, 0xa3, ...utf8('\nBPM:120\nCOURSE:Oni\nLEVEL:5\n#START\n1,\n#END\n')])
    const { now, store, code, host } = await edit(bytes)
    expect(now()).toMatchObject({ encoding: 'SHIFT_JIS → UTF-8', dirty: true })
    await store.do.reopenWith('gb18030')
    expect(now()).toMatchObject({ encoding: 'GB18030 → UTF-8', dirty: true })
    expect(now().analysis.title).toBe('千本樱')
    expect(code.line(1)).toBe('TITLE:千本樱')
    expect(await store.do.save()).toBe(true)
    expect(now()).toMatchObject({ encoding: 'UTF-8', dirty: false })
    expect(host.saved[0]).toContain('千本樱')
  })

  test('read again, or left, asks about what is unsaved', async () => {
    const { now, store, code, host } = await edit()
    expect(await store.do.confirmLeave()).toBe(true)
    code.type(`${CHART}//`)
    const reopening = store.do.reopenWith('gb18030')
    expect(now().dialog?.kind).toBe('confirm')
    store.do.closeDialog()
    await reopening
    expect(code.text()).toBe(`${CHART}//`)

    const leave = async (choice: 'save' | 'discard' | 'cancel') => {
      const left = store.do.confirmLeave()
      const { dialog } = now()
      if (dialog?.kind === 'confirmLeave') dialog.resolve(choice)
      return left
    }
    expect(await leave('cancel')).toBe(false)
    expect(await leave('discard')).toBe(true)
    expect(host.saved).toEqual([])
    expect(await leave('save')).toBe(true)
    expect(host.saved).toEqual([`${CHART}//`])
  })
})

/** What the store uses of OTView's player. */
function playerOf() {
  const player = {
    time: 0,
    calls: [] as string[],
    state: { info: {}, playing: false },
    seek(time: number) {
      player.time = time
      player.calls.push(`seek ${time}`)
    },
    async start() {
      player.state.playing = true
      player.calls.push('start')
    },
    pause() {
      player.state.playing = false
      player.calls.push('pause')
    },
  }
  return player
}

describe('playing', () => {
  test('the playhead is the player’s time, until it stops at its end', async () => {
    const { now, store } = await edit()
    const player = playerOf()
    store.do.attachPlayer(player as unknown as Player)
    store.do.seek(1)
    store.do.togglePlay()
    expect(now().playing).toBe(true)
    await vi.advanceTimersByTimeAsync(20)
    player.time = 1.7
    await vi.advanceTimersByTimeAsync(20)
    expect(now()).toMatchObject({ playhead: 1.7, playheadBy: 'play' })
    // The caret goes where it is put; the playhead plays on.
    store.do.caretMoved(7, 1)
    expect(now().playhead).toBe(1.7)
    store.do.seek(3)
    expect(player.time).toBe(3)
    player.state.playing = false
    await vi.advanceTimersByTimeAsync(20)
    expect(now().playing).toBe(false)
    expect(player.calls).toEqual(['seek -1', 'seek 1', 'seek 1', 'start', 'seek 3'])
  })

  test('goes on by the page’s clock while the player opens another text, and by the player again after', async () => {
    const { now, store } = await edit()
    const player = playerOf()
    store.do.attachPlayer(player as unknown as Player)
    store.do.togglePlay()
    await vi.advanceTimersByTimeAsync(20)
    store.do.attachPlayer(null)
    expect(player.state.playing).toBe(false)
    const from = now().playhead
    await vi.advanceTimersByTimeAsync(500)
    expect(now().playing).toBe(true)
    expect(now().playhead - from).toBeGreaterThan(0.4)
    store.do.attachPlayer(player as unknown as Player)
    await vi.advanceTimersByTimeAsync(20)
    expect(player.state.playing).toBe(true)
    expect(now().playhead).toBe(player.time)
  })

  test('runs without a player, and starts over from the end', async () => {
    const { now, store } = await edit()
    store.do.seek(7)
    store.do.togglePlay()
    await vi.advanceTimersByTimeAsync(4000)
    expect(now().playing).toBe(false)
    expect(now().playhead).toBeGreaterThan(8)
    store.do.togglePlay()
    expect(now().playhead).toBe(-1)
    store.do.togglePlay()
    expect(now().playing).toBe(false)
  })

  test('paused before the player began stays paused', async () => {
    const { now, store } = await edit()
    const player = playerOf()
    store.do.attachPlayer(player as unknown as Player)
    store.do.togglePlay()
    player.state.playing = false
    store.do.togglePlay()
    player.state.playing = true
    await vi.advanceTimersByTimeAsync(20)
    expect(player.state.playing).toBe(false)
    expect(now().playing).toBe(false)
  })

  test('the play scene starts here or at the start, and not with nothing to play', async () => {
    const { now, store } = await edit()
    store.do.seek(2)
    store.do.playScene('here')
    expect(now().play).toEqual({ from: 2, auto: false })
    store.do.closePlay()
    store.do.playScene('start')
    expect(now().play).toEqual({ from: -1, auto: false })
    const empty = await edit(CHART.replace(/^[\d]+,$/gm, ','))
    empty.store.do.playScene('start')
    expect(empty.now().play).toBeNull()
    expect(empty.now().message).not.toBeNull()
  })
})

test('messages follow the language chosen for them', async () => {
  const { now } = await edit(CHART.replace('#GOGOSTART', '#BPMCHANGE x'))
  const english = now().diagnostics[0].message
  useSettings.setState({ messageLanguage: 'ja' })
  expect(now().diagnostics[0].message).not.toBe(english)
  const { revision } = now()
  useSettings.setState({ volume: 0.3 })
  expect(now().revision).toBe(revision)
})
