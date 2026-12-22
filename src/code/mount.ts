// The code editor on the page, bound to the open chart's store (the old app's EditorView.axaml.cs):
// text and caret go to the store, timeline edits come back as one undoable change, diagnostics are
// underlined, and the slot at the playhead is boxed and the caret follows it (the playhead follows
// the caret too: the store does that).

import { t } from '@/i18n'
import { isPlayed, playbackIndex } from '@/model/playback'
import { mapPosition } from '@/model/text'
import type { ChartAnalysis, SourceSpan } from '@/model/types'
import type { CodeHandle, EditorState, EditorStore } from '@/store/types'
import type { Settings } from '@/store/settings'
import { palette } from '@/ui/palette'
import { onlyChanges } from './edits'
import { Follow, pageTo } from './follow'
import { monaco, THEME } from './monaco'
import { OpenChart } from './open'
import { hintsChanged, MOST_BY_ITSELF, rangeOf } from './providers'

export type Look = Pick<Settings, 'fontSize' | 'wordWrap' | 'showHints'>
export type MountedCode = { look(look: Look): void; words(): void; dispose(): void }

/** Monaco's name for a caret moved to follow the playhead. */
const FOLLOW = 'ourtaikoedit.playhead'
const MARKERS = 'ourtaikoedit'

const severities = {
  error: monaco.MarkerSeverity.Error,
  warning: monaco.MarkerSeverity.Warning,
  information: monaco.MarkerSeverity.Info,
}

function options(look: Look): monaco.editor.IEditorOptions {
  return {
    fontSize: look.fontSize,
    wordWrap: look.wordWrap ? 'on' : 'off',
    inlayHints: { enabled: look.showHints ? 'on' : 'off', fontSize: Math.max(8, look.fontSize - 3), padding: false },
  }
}

export function mountCode(element: HTMLElement, store: EditorStore, look: Look): MountedCode {
  const chart = new OpenChart(store)
  const { model } = chart
  const start = store.getState()
  const editor = monaco.editor.create(element, {
    model,
    theme: THEME,
    ...options(look),
    fontFamily: getComputedStyle(document.documentElement).getPropertyValue('--font-mono').trim() || 'monospace',
    ariaLabel: t('CodeLabel'),
    readOnly: start.readOnly,
    readOnlyMessage: { value: t('CodeReadOnly') },
    automaticLayout: true,
    fixedOverflowWidgets: true,
    padding: { top: 8, bottom: 8 },
    lineNumbersMinChars: 4,
    minimap: { enabled: false },
    overviewRulerBorder: false,
    showFoldingControls: 'always',
    foldingHighlight: false,
    renderWhitespace: 'none',
    insertSpaces: false,
    detectIndentation: false,
    trimAutoWhitespace: false,
    autoIndent: 'none',
    matchBrackets: 'never',
    bracketPairColorization: { enabled: false },
    guides: { indentation: false, bracketPairs: false },
    occurrencesHighlight: 'off',
    selectionHighlight: false,
    links: false,
    colorDecorators: false,
    dragAndDrop: false,
    // Titles are Japanese; a full-width letter there is not a mistake.
    unicodeHighlight: { ambiguousCharacters: false, invisibleCharacters: false, nonBasicASCII: false },
    unusualLineTerminators: 'off',
    // The language says when there is something to choose (below); words of the text are no help.
    wordBasedSuggestions: 'off',
    quickSuggestions: false,
    suggestOnTriggerCharacters: false,
    acceptSuggestionOnEnter: 'smart',
    acceptSuggestionOnCommitCharacter: false,
    suggest: { showIcons: false },
    lightbulb: { enabled: monaco.editor.ShowLightbulbIconMode.OnCode },
  })
  chart.editor = editor

  const follow = new Follow()
  const box = editor.createDecorationsCollection()
  const otherRoutes = editor.createDecorationsCollection()
  let boxed: SourceSpan | null = null
  /** Set while a change comes from the store: the caret only stays with its text. */
  let applying = false
  /** Set while the caret is being reported: what the store does then came from the caret. */
  let reporting = false
  /** The playhead was put somewhere while the text was not read yet: the caret goes there once it is. */
  let owed = false
  /** Between the first key and the last of a word written with an input method. */
  let composing = false

  // ---- The store's analysis, drawn on the code

  function drawProblems(state: EditorState): void {
    const markers = state.analysis.diagnostics.flatMap((diagnostic) => {
      const range = rangeOf(model, diagnostic.source)
      return range ? [{ ...range, message: diagnostic.message, severity: severities[diagnostic.severity] }] : []
    })
    monaco.editor.setModelMarkers(model, MARKERS, markers)
  }

  function drawOtherRoutes({ analysis, route }: EditorState): void {
    otherRoutes.set(
      analysis.measures.flatMap((measure) => {
        if (isPlayed(analysis.chart, measure, route)) return []
        const first = measure.slots[0]?.source ?? measure.comma
        const last = measure.comma ?? measure.slots.at(-1)?.source
        if (!first || !last || last.line > model.getLineCount()) return []
        return [{ range: new monaco.Range(first.line, 1, last.line, model.getLineMaxColumn(last.line)), options: { inlineClassName: 'tja-other-route' } }]
      }),
    )
  }

  /** The box around the slot at the playhead; whether it is another slot than before. */
  function drawBox({ analysis, route, playhead }: EditorState): boolean {
    const span = playbackIndex(analysis, route).sourceAt(playhead)
    const moved = span?.line !== boxed?.line || span?.column !== boxed?.column || span?.length !== boxed?.length
    boxed = span
    const range = span && rangeOf(model, span)
    box.set(
      range
        ? [
            {
              range,
              options: {
                className: 'tja-playhead',
                stickiness: monaco.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges,
                overviewRuler: { color: palette.accent, position: monaco.editor.OverviewRulerLane.Full },
              },
            },
          ]
        : [],
    )
    return moved
  }

  // ---- The caret and the view, after the playhead

  function caretTo(line: number, column: number): void {
    editor.setPosition(model.validatePosition({ lineNumber: line, column }), FOLLOW)
  }

  function show(line: number, column: number): void {
    const height = editor.getOption(monaco.editor.EditorOption.lineHeight)
    const layout = editor.getLayoutInfo()
    const top = editor.getTopForPosition(line, column)
    const view = { top: editor.getScrollTop(), height: layout.height }
    if (!follow.scroll(top >= view.top && top + height <= view.top + view.height, performance.now())) return
    const target = pageTo({ top, height }, view)
    if (target !== null) editor.setScrollTop(target, monaco.editor.ScrollType.Smooth)
    const left = editor.getOffsetForColumn(line, column)
    const width = layout.contentWidth - layout.verticalScrollbarWidth
    const from = editor.getScrollLeft()
    if (left < from || left + height > from + width) editor.setScrollLeft(Math.max(0, left - width / 3), monaco.editor.ScrollType.Smooth)
  }

  function followTo(span: SourceSpan): void {
    caretTo(span.line, span.column)
    show(span.line, span.column)
  }

  /** The caret stands on a route that is not shown any more. */
  function caretIsElsewhere({ analysis, route }: EditorState): boolean {
    const line = editor.getPosition()?.lineNumber ?? 0
    return analysis.measures.some((measure) => {
      const first = measure.slots[0]?.source ?? measure.comma
      const last = measure.comma ?? measure.slots.at(-1)?.source
      return first && last && first.line <= line && line <= last.line && !isPlayed(analysis.chart, measure, route)
    })
  }

  /** The first line after the chart's #START. */
  const afterStart = (analysis: ChartAnalysis) => Math.min(analysis.startLine + 1, model.getLineCount())

  /**
   * Another chart of the file chosen in the bar: the caret goes to the slot at the playhead in it
   * (to its first line when the playhead is before it), always at the top of the view.
   */
  function followIntoBlock({ analysis }: EditorState): void {
    if (boxed) caretTo(boxed.line, boxed.column)
    else if (analysis.startLine > 0) caretTo(afterStart(analysis), 1)
    else return
    editor.setScrollTop(editor.getTopForLineNumber(editor.getPosition()!.lineNumber))
  }

  function changed(state: EditorState, before: EditorState): void {
    follow.playing(state.playing)
    const played = state.playhead !== before.playhead
    const routed = state.route !== before.route
    const analysed = state.analysis !== before.analysis
    if (played && state.playheadBy === 'seek') follow.release()
    if (analysed) {
      drawProblems(state)
      if (state.analysis.text === before.analysis.text) hintsChanged.fire()
    }
    if (analysed || routed) drawOtherRoutes(state)
    // Between typing and the next reading the places are not the text's: the box keeps to its text.
    if (!chart.settled) {
      if (played) owed = state.playheadBy === 'seek'
      return
    }
    if (!(analysed || played || routed)) return
    const moved = drawBox(state)
    const put = owed || (played && state.playheadBy === 'seek')
    owed = false
    if (reporting || applying) return
    if (state.block !== before.block && state.playheadBy === 'seek') return followIntoBlock(state)
    if (!boxed || !follow.caret) return
    const { playing } = state
    // While playing only when the slot changes, so that the caret can be put elsewhere in between;
    // when stopped (a seek on the lane or the timeline) whenever it is not there already.
    if (put || (played && playing ? moved : routed && caretIsElsewhere(state))) {
      const caret = editor.getPosition()
      if (caret?.lineNumber !== boxed.line || caret.column !== boxed.column) followTo(boxed)
    }
  }

  // ---- The person, to the store

  function report(line: number, column: number, movePlayhead: boolean): void {
    const outer = reporting
    reporting = true
    try {
      store.do.caretMoved(line, column, movePlayhead)
    } finally {
      reporting = outer
    }
  }

  function moved(event: monaco.editor.ICursorPositionChangedEvent): void {
    const { lineNumber, column } = event.position
    const Reason = monaco.editor.CursorChangeReason
    // Not theirs: the caret after the playhead, or carried along by a change made elsewhere (one
    // taken back from the timeline too: then the code does not have the focus).
    const theirs =
      event.source !== FOLLOW &&
      !applying &&
      event.reason !== Reason.ContentFlush &&
      event.reason !== Reason.RecoverFromMarkers &&
      ((event.reason !== Reason.Undo && event.reason !== Reason.Redo) || editor.hasTextFocus())
    if (theirs) follow.touched()
    report(lineNumber, column, theirs)
  }

  /** A command, a header's value: what can be written there comes up as it is typed. */
  function suggest(typed: string): void {
    if (composing || !/^[#:\p{L}]$/u.test(typed)) return
    const at = editor.getPosition()
    if (!at || !editor.hasTextFocus()) return
    const { items } = chart.language.complete(chart.text(), at.lineNumber, at.column)
    if (items.length > 0 && items.length <= MOST_BY_ITSELF) editor.trigger('ourtaikoedit', 'editor.action.triggerSuggest', { auto: true })
  }

  const handle: CodeHandle = {
    apply(edits) {
      if (edits.length === 0 || editor.getOption(monaco.editor.EditorOption.readOnly)) return
      const text = chart.text()
      const ordered = onlyChanges(text, edits)
      if (ordered.length === 0) return
      const selections = (editor.getSelections() ?? []).map((selection) => {
        const anchor = mapPosition(text, ordered, selection.selectionStartLineNumber, selection.selectionStartColumn)
        const caret = mapPosition(text, ordered, selection.positionLineNumber, selection.positionColumn)
        return new monaco.Selection(anchor.line, anchor.column, caret.line, caret.column)
      })
      applying = true
      try {
        editor.pushUndoStop()
        editor.executeEdits(
          MARKERS,
          ordered.map((edit) => {
            const from = { lineNumber: edit.line, column: edit.column }
            return { range: monaco.Range.fromPositions(from, model.getPositionAt(model.getOffsetAt(from) + edit.length)), text: edit.newText }
          }),
          selections,
        )
        editor.pushUndoStop()
      } finally {
        applying = false
      }
    },
    reveal(line, column, focus = false) {
      const at = model.validatePosition({ lineNumber: line, column })
      editor.setPosition(at, 'ourtaikoedit.reveal')
      editor.revealPositionInCenterIfOutsideViewport(at)
      if (focus) editor.focus()
    },
    undo() {
      if (!editor.getOption(monaco.editor.EditorOption.readOnly)) void model.undo()
    },
    redo() {
      if (!editor.getOption(monaco.editor.EditorOption.readOnly)) void model.redo()
    },
    find() {
      editor.focus()
      void editor.getAction('actions.find')?.run()
    },
    focus: () => editor.focus(),
    setText(text) {
      // Another file's text, or the file read another way: nothing before it can be taken back to.
      if (text === chart.text()) return
      applying = true
      try {
        model.setValue(text)
      } finally {
        applying = false
      }
    },
  }

  // The names in the context menu are made once, so they are made again with the language.
  let actions: monaco.IDisposable[] = []
  function words(): void {
    for (const action of actions) action.dispose()
    const fixes = editor.addAction({
      id: 'ourtaikoedit.fixes',
      label: t('CodeActions'),
      keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyCode.Period],
      precondition: '!editorReadonly',
      contextMenuGroupId: '1_modification',
      contextMenuOrder: 1,
      run: () => editor.trigger('ourtaikoedit', 'editor.action.quickFix', null),
    })
    const format = editor.addAction({
      id: 'ourtaikoedit.format',
      label: t('FormatDocument'),
      keybindings: [monaco.KeyMod.Shift | monaco.KeyMod.Alt | monaco.KeyCode.KeyF],
      precondition: '!editorReadonly',
      contextMenuGroupId: '1_modification',
      contextMenuOrder: 2,
      run: () => store.do.format(),
    })
    actions = [fixes, format]
    editor.updateOptions({ ariaLabel: t('CodeLabel'), readOnlyMessage: { value: t('CodeReadOnly') } })
  }
  words()

  const wheel = () => follow.wheeled(performance.now())
  element.addEventListener('wheel', wheel, { capture: true, passive: true })
  const listeners = [
    model.onDidChangeContent((event) => {
      if (!applying) follow.touched()
      store.do.textChanged(chart.text())
      const typed = !applying && !event.isUndoing && !event.isRedoing && !event.isFlush && event.changes.length === 1 ? event.changes[0].text : ''
      // Once the caret is behind it.
      if (typed.length === 1) queueMicrotask(() => suggest(typed))
    }),
    editor.onDidChangeCursorPosition(moved),
    editor.onDidCompositionStart(() => {
      composing = true
      follow.touched()
    }),
    editor.onDidCompositionEnd(() => (composing = false)),
  ]
  const unsubscribe = store.subscribe(changed)
  store.do.attachCode(handle)

  // The first look: at the chosen block's chart, the playhead at its first slot.
  const now = store.getState()
  follow.playing(now.playing)
  drawProblems(now)
  drawOtherRoutes(now)
  if (now.caret.line > 1 || now.caret.column > 1) handle.reveal(now.caret.line, now.caret.column)
  else if (now.analysis.startLine > 0) {
    handle.reveal(afterStart(now.analysis), 1)
    editor.setScrollTop(editor.getTopForLineNumber(now.analysis.startLine))
  }
  if (chart.settled) drawBox(store.getState())

  return {
    look: (next) => editor.updateOptions(options(next)),
    words,
    dispose() {
      store.do.attachCode(null)
      unsubscribe()
      for (const listener of listeners) listener.dispose()
      element.removeEventListener('wheel', wheel, { capture: true })
      for (const action of actions) action.dispose()
      editor.dispose()
      chart.dispose()
    },
  }
}
