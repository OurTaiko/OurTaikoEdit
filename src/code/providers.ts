// What Monaco asks of the language `tja`, answered by the open chart's language and store.

import type { SourceSpan } from '@/model/types'
import { LANGUAGE, monaco } from './monaco'
import { chartBeingColoured, chartOf } from './open'
import { LineState } from './tokens'

type Range = monaco.IRange

/** A place of the analysis in the model; length 0 is the whole line (its text, not its indent). */
export function rangeOf(model: monaco.editor.ITextModel, span: SourceSpan): Range | null {
  if (span.line < 1 || span.line > model.getLineCount()) return null
  const end = model.getLineMaxColumn(span.line)
  if (span.length <= 0) {
    const first = model.getLineFirstNonWhitespaceColumn(span.line) || 1
    return { startLineNumber: span.line, startColumn: first, endLineNumber: span.line, endColumn: Math.max(end, first) }
  }
  const start = Math.min(Math.max(span.column, 1), end)
  // One at the line's end (something missing there) still has a character to be seen on.
  const from = start === end && end > 1 ? end - 1 : start
  return { startLineNumber: span.line, startColumn: from, endLineNumber: span.line, endColumn: Math.min(Math.max(start + span.length, from + 1), end) }
}

const RUN = 'ourtaikoedit.run'
/** More than a word's worth of choices: not worth putting up for a letter typed. */
export const MOST_BY_ITSELF = 40

/** The hints may have changed without the text changing (the messages' language). */
export const hintsChanged = new monaco.Emitter<void>()

monaco.editor.registerCommand(RUN, (_services: unknown, run: () => void) => run())

monaco.languages.setTokensProvider(LANGUAGE, {
  getInitialState() {
    const chart = chartBeingColoured()
    if (!chart) throw new Error('no chart is open')
    return LineState.first(chart.table)
  },
  tokenize: (line, state) => (state as LineState).tokenize(line),
})

monaco.languages.registerHoverProvider(LANGUAGE, {
  provideHover(model, at) {
    const chart = chartOf(model)
    const hover = chart?.language.hover(chart.text(), at.lineNumber, at.column)
    if (!hover) return null
    return { contents: [{ value: hover.markdown }], range: rangeOf(model, hover.span) ?? undefined }
  },
})

monaco.languages.registerCompletionItemProvider(LANGUAGE, {
  provideCompletionItems(model, at) {
    const chart = chartOf(model)
    if (!chart) return null
    const { replaceColumn, items } = chart.language.complete(chart.text(), at.lineNumber, at.column)
    const range = { startLineNumber: at.lineNumber, startColumn: Math.min(replaceColumn, at.column), endLineNumber: at.lineNumber, endColumn: at.column }
    return {
      suggestions: items.map((item, i) => {
        const [first, ...more] = item.detail.split('\n')
        return {
          label: { label: item.label, description: first },
          kind: monaco.languages.CompletionItemKind.Keyword,
          insertText: item.text,
          filterText: item.text,
          // In the language's order when they match alike.
          sortText: String(i).padStart(5, '0'),
          documentation: more.length > 0 ? { value: item.detail.replaceAll('\n', '\n\n') } : undefined,
          range,
          // After a header, what it can be is shown at once.
          command: item.text.endsWith(':') ? { id: 'editor.action.triggerSuggest', title: '' } : undefined,
        }
      }),
    }
  },
})

monaco.languages.registerSignatureHelpProvider(LANGUAGE, {
  signatureHelpTriggerCharacters: [' ', ','],
  provideSignatureHelp(model, at) {
    const chart = chartOf(model)
    const signature = chart?.language.signature(chart.text(), at.lineNumber, at.column)
    if (!signature) return null
    return {
      value: {
        activeSignature: 0,
        activeParameter: signature.active,
        signatures: [
          {
            label: signature.label,
            documentation: signature.summary ?? undefined,
            parameters: signature.parameters.map(([start, length]) => ({ label: [start, start + length] as [number, number] })),
          },
        ],
      },
      dispose() {},
    }
  },
})

monaco.languages.registerFoldingRangeProvider(LANGUAGE, {
  async provideFoldingRanges(model, _context, token) {
    const chart = chartOf(model)
    if (!chart || !(await chart.whenSettled(token))) return null
    return chart.language
      .folds(chart.text())
      .filter((fold) => fold.endLine > fold.startLine)
      .map((fold) => ({
        start: fold.startLine,
        end: fold.endLine,
        kind: /comment/i.test(fold.kind) ? monaco.languages.FoldingRangeKind.Comment : monaco.languages.FoldingRangeKind.Region,
      }))
  },
})

monaco.languages.registerInlayHintsProvider(LANGUAGE, {
  onDidChangeInlayHints: hintsChanged.event,
  async provideInlayHints(model, range, token) {
    const chart = chartOf(model)
    if (!chart || !(await chart.whenSettled(token))) return null
    // At the ends of the lines, one for each line, out of the way of the notes.
    const lines = new Map<number, string[]>()
    for (const hint of chart.language.hints(chart.text(), range.startLineNumber, range.endLineNumber)) {
      const labels = lines.get(hint.line)
      if (labels) labels.push(hint.label)
      else lines.set(hint.line, [hint.label])
    }
    const hints = [...lines].map(([line, labels]) => ({
      position: { lineNumber: line, column: model.getLineMaxColumn(line) },
      label: '\u2003' + labels.join('\u2002'),
    }))
    return { hints, dispose() {} }
  },
})

monaco.languages.registerCodeActionProvider(LANGUAGE, {
  async provideCodeActions(model, range, context, token) {
    const chart = chartOf(model)
    if (!chart) return null
    const byItself = context.trigger === monaco.languages.CodeActionTriggerType.Auto
    // Asked by the person, the store reads the text at once; asked at every stop of the caret, it can wait.
    if (byItself && !(await chart.whenSettled(token))) return null
    const at = chart.editor?.getSelection()?.equalsRange(range) ? chart.editor.getPosition() : null
    const actions = chart.store.do
      .actionsAt(at?.lineNumber ?? range.startLineNumber, at?.column ?? range.startColumn)
      // The light bulb is for something to mend, not for every line that could be split.
      .filter((action) => !byItself || action.isQuickFix)
    return {
      actions: actions.map((action) => ({
        title: action.title,
        kind: action.isQuickFix ? 'quickfix' : 'refactor',
        diagnostics: action.isQuickFix ? context.markers : undefined,
        // Through the store, as every change that is not typed: it says what was done.
        command: { id: RUN, title: action.title, arguments: [() => chart.store.do.run(action)] },
      })),
      dispose() {},
    }
  },
})
